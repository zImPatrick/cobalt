import { zipSync, type Zippable } from "fflate";

import API from "$lib/api/api";
import { downloadFile } from "$lib/download";

import type { CobaltSaveRequestBody } from "$lib/types/api";
import type { DialogPickerItem } from "$lib/types/dialog";

const CONCURRENCY = 3;
const fallbackExt = { photo: "jpg", video: "mp4", gif: "gif" } as const;
const fallbackMime = { photo: "image/jpeg", video: "video/mp4", gif: "image/gif" } as const;

const isTunnel = (url: string) => {
    try {
        return new URL(url).pathname === "/tunnel";
    } catch {
        return false;
    }
};

export const sanitizeName = (name: string) => {
    const base = name.split(/[/\\]/).pop() ?? "";
    return base.replace(/^\.+/, "").trim() || "file";
};

// makes "a.jpg", "a (2).jpg" so two entries never share a name
export const uniqueName = (rawName: string, used: Set<string>) => {
    const name = sanitizeName(rawName);
    const dot = name.lastIndexOf(".");
    const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];

    let candidate = name;
    for (let i = 2; used.has(candidate); i++) candidate = `${base} (${i})${ext}`;

    used.add(candidate);
    return candidate;
};

// strips extension and per-item suffix (_1, _photo_1, _1700000000) or _audio(_original)
export const deriveZipStem = (names: (string | undefined)[], audioFilename?: string) => {
    const headerName = names.find((n): n is string => Boolean(n?.trim()));
    if (headerName) {
        const stem = sanitizeName(headerName)
            .replace(/\.[a-z0-9]{1,5}$/i, "")
            .replace(/(?:_photo)?_\d+$/, "")
            .trim();
        if (stem) return stem;
    }

    if (audioFilename?.trim()) {
        const stem = sanitizeName(audioFilename)
            .replace(/\.[a-z0-9]{1,5}$/i, "")
            .replace(/_audio(?:_original)?$/, "")
            .trim();
        if (stem) return stem;
    }

    return undefined;
};

// reuse existing /tunnel urls (and full-res tunneled photo thumbs) before hitting the api again
export const resolveInitialUrl = (item: DialogPickerItem) => {
    if (isTunnel(item.url)) return item.url;
    if ((item.type ?? "photo") === "photo" && item.thumb && isTunnel(item.thumb)) {
        return item.thumb;
    }
    return item.url;
};

const getHeaderFilename = (response: Response) => {
    const header = response.headers.get("Content-Disposition") ?? "";

    const encoded = header.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
    if (encoded) {
        try {
            return decodeURIComponent(encoded);
        } catch { /* use the next option */ }
    }

    const plain = header.match(/filename="?([^";]+)"?/i)?.[1];
    return plain || undefined;
};

const isAbortError = (err: unknown, signal?: AbortSignal) =>
    Boolean(signal?.aborted) || (err instanceof DOMException && err.name === "AbortError");

export const downloadPickerAll = async (
    items: DialogPickerItem[],
    request: CobaltSaveRequestBody,
    onProgress: (done: number, total: number) => void,
    signal?: AbortSignal,
    audioFilename?: string,
    selectedIndices?: number[],
) => {
    const targetIndices = selectedIndices?.length
        ? [...new Set(selectedIndices)]
            .filter(i => Number.isInteger(i) && i >= 0 && i < items.length)
            .sort((a, b) => a - b)
        : items.map((_, i) => i);

    if (!targetIndices.length) return;

    let proxyPromise: Promise<DialogPickerItem[]> | null = null;
    const getProxiedItems = () => {
        if (!proxyPromise) {
            proxyPromise = API.request({ ...request, alwaysProxy: true }).then((response) => {
                if (signal?.aborted) throw new DOMException("aborted", "AbortError");
                if (
                    response?.status !== "picker"
                    || response.picker.length === 0
                    || !response.picker.every(item => isTunnel(item.url))
                ) {
                    throw new Error("couldn't get tunneled items");
                }
                return response.picker;
            });
        }
        return proxyPromise;
    };

    const fetchItem = async (origIndex: number) => {
        const item = items[origIndex];
        const type = item.type ?? "photo";
        const initialUrl = resolveInitialUrl(item);

        const tryFetch = async (url: string) => {
            const response = await fetch(url, { signal });
            if (!response.ok) throw new Error(`item ${origIndex + 1} failed: ${response.status}`);
            return {
                origIndex,
                headerName: getHeaderFilename(response),
                ext: fallbackExt[type],
                mimeType: response.headers.get("Content-Type")?.split(";")[0]?.trim() || fallbackMime[type],
                data: new Uint8Array(await response.arrayBuffer()),
            };
        };

        if (isTunnel(initialUrl)) {
            return tryFetch(initialUrl);
        }

        // try direct fetch first so cdn urls that allow cors cost zero extra api requests;
        // if cors or cdn blocks it, ask for alwaysProxy: true at most once for the whole batch
        try {
            return await tryFetch(initialUrl);
        } catch (err) {
            if (isAbortError(err, signal)) throw err;

            const proxied = await getProxiedItems();
            if (signal?.aborted) throw new DOMException("aborted", "AbortError");

            const proxiedUrl = proxied[origIndex]?.url;
            if (!proxiedUrl || !isTunnel(proxiedUrl)) {
                throw new Error(`couldn't get tunneled item ${origIndex + 1}`);
            }
            return tryFetch(proxiedUrl);
        }
    };

    type FetchedItem = Awaited<ReturnType<typeof fetchItem>>;
    const results: FetchedItem[] = new Array(targetIndices.length);

    let next = 0;
    let done = 0;
    onProgress(done, targetIndices.length);

    const worker = async () => {
        while (next < targetIndices.length) {
            const pos = next++;
            results[pos] = await fetchItem(targetIndices[pos]);
            onProgress(++done, targetIndices.length);
        }
    };

    const workerCount = Math.min(CONCURRENCY, targetIndices.length);
    await Promise.all(Array.from({ length: workerCount }, worker));

    const stem = deriveZipStem(results.map(r => r.headerName), audioFilename);

    if (results.length === 1) {
        const r = results[0];
        const singleName = sanitizeName(r.headerName ?? `${stem ?? "item"}_${r.origIndex + 1}.${r.ext}`);
        const file = new File([r.data.slice()], singleName, { type: r.mimeType });
        return downloadFile({ file });
    }

    const used = new Set<string>();
    const files: Zippable = {};

    for (const r of results) {
        const name = uniqueName(r.headerName ?? `${stem ?? "item"}_${r.origIndex + 1}.${r.ext}`, used);
        files[name] = r.data;
    }

    // media files are already compressed, so store them without wasting cpu
    const zipped = zipSync(files, { level: 0 });
    const file = new File([zipped.slice()], `${stem ?? "cobalt_batch"}.zip`, { type: "application/zip" });
    return downloadFile({ file });
};
