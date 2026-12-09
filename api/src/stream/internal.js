import { request } from "undici";
import { Readable } from "node:stream";
import { closeRequest, getHeaders, pipe } from "./shared.js";
import { handleHlsPlaylist, isHlsResponse, probeInternalHLSTunnel } from "./internal-hls.js";

const CHUNK_SIZE = BigInt(8e6); // 8 MB
const min = (a, b) => a < b ? a : b;

const serviceNeedsChunks = new Set(["youtube", "vk", "bilibili"]);

function getTotalSize(headers) {
    const contentRange = typeof headers.get === 'function'
        ? headers.get('content-range')
        : headers['content-range'];

    if (contentRange) {
        const total = contentRange.split('/')?.[1];
        if (total && /^\d+$/.test(total)) {
            return total;
        }
    }

    return typeof headers.get === 'function'
        ? headers.get('content-length')
        : headers['content-length'];
}

async function* readChunks(streamInfo, size) {
    let read = 0n, chunksSinceTransplant = 0;
    while (read < size) {
        if (streamInfo.controller.signal.aborted) {
            throw new Error("controller aborted");
        }

        const rangeEnd = min(read + CHUNK_SIZE, size - 1n);
        const chunk = await request(streamInfo.url, {
            headers: {
                ...getHeaders(streamInfo.service),
                Range: `bytes=${read}-${rangeEnd}`
            },
            dispatcher: streamInfo.dispatcher,
            signal: streamInfo.controller.signal,
            maxRedirections: 4
        });

        if (chunk.statusCode === 403 && chunksSinceTransplant >= 3 && streamInfo.transplant) {
            await chunk.body.dump().catch(() => {});
            chunksSinceTransplant = 0;
            try {
                await streamInfo.transplant(streamInfo.dispatcher);
                continue;
            } catch {}
        }

        if (![200, 206].includes(chunk.statusCode)) {
            await chunk.body.dump().catch(() => {});
            closeRequest(streamInfo.controller);
            return;
        }

        chunksSinceTransplant++;

        const expected = min(CHUNK_SIZE, size - read);
        const received = BigInt(chunk.headers['content-length'] || 0);

        if (received < expected / 2n) {
            closeRequest(streamInfo.controller);
        }

        for await (const data of chunk.body) {
            yield data;
        }

        read += received;
    }
}

async function handleChunkedStream(streamInfo, res) {
    const { signal } = streamInfo.controller;
    const cleanup = () => (res.end(), closeRequest(streamInfo.controller));

    try {
        let req, attempts = 3;
        while (attempts--) {
            req = await fetch(streamInfo.url, {
                headers: {
                    ...getHeaders(streamInfo.service),
                    Range: 'bytes=0-0'
                },
                method: 'GET',
                dispatcher: streamInfo.dispatcher,
                signal
            });
            await req.body?.cancel().catch(() => {});

            streamInfo.url = req.url;
            if (req.status === 403 && streamInfo.transplant) {
                try {
                    await streamInfo.transplant(streamInfo.dispatcher);
                } catch {
                    break;
                }
            } else break;
        }

        const totalSize = getTotalSize(req.headers);
        const size = totalSize ? BigInt(totalSize) : 0n;

        if (![200, 206].includes(req.status) || !size) {
            globalThis.FORCE_RESET_INNERTUBE_PLAYER = true;
            res.status(req.status >= 400 ? req.status : 502);
            return cleanup();
        }

        const generator = readChunks(streamInfo, size);

        const abortGenerator = () => {
            generator.return();
            signal.removeEventListener('abort', abortGenerator);
        }

        signal.addEventListener('abort', abortGenerator);

        const stream = Readable.from(generator);

        const contentType = req.headers.get('content-type');
        if (contentType) res.setHeader('content-type', contentType);
        if (totalSize) res.setHeader('content-length', totalSize);

        pipe(stream, res, cleanup);
    } catch {
        cleanup();
    }
}

async function handleGenericStream(streamInfo, res) {
    const { signal } = streamInfo.controller;
    const cleanup = () => res.end();

    try {
        const fileResponse = await request(streamInfo.url, {
            headers: {
                ...getHeaders(streamInfo.service),
                ...Object.fromEntries(streamInfo.headers),
                host: undefined
            },
            dispatcher: streamInfo.dispatcher,
            signal,
            maxRedirections: 16
        });

        res.status(fileResponse.statusCode);
        fileResponse.body.on('error', () => {});

        const isHls = isHlsResponse(fileResponse, streamInfo);

        for (const [ name, value ] of Object.entries(fileResponse.headers)) {
            if (!isHls || name.toLowerCase() !== 'content-length') {
                res.setHeader(name, value);
            }
        }

        if (fileResponse.statusCode < 200 || fileResponse.statusCode > 299) {
            return cleanup();
        }

        if (isHls) {
            res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
            await handleHlsPlaylist(streamInfo, fileResponse, res);
        } else {
            pipe(fileResponse.body, res, cleanup);
        }
    } catch {
        closeRequest(streamInfo.controller);
        cleanup();
    }
}

export function internalStream(streamInfo, res) {
    if (streamInfo.headers) {
        streamInfo.headers.delete('icy-metadata');
    }

    if (serviceNeedsChunks.has(streamInfo.service) && !streamInfo.isHLS) {
        return handleChunkedStream(streamInfo, res);
    }

    return handleGenericStream(streamInfo, res);
}

export async function probeInternalTunnel(streamInfo) {
    try {
        const signal = AbortSignal.timeout(3000);
        const headers = {
            ...Object.fromEntries(streamInfo.headers || []),
            ...getHeaders(streamInfo.service),
            host: undefined,
            range: undefined
        };

        if (streamInfo.isHLS) {
            return await probeInternalHLSTunnel({
                ...streamInfo,
                signal,
                headers
            });
        }

        const useRangeProbe = serviceNeedsChunks.has(streamInfo.service);
        const response = await request(streamInfo.url, {
            method: useRangeProbe ? 'GET' : 'HEAD',
            headers: useRangeProbe
                ? { ...headers, Range: 'bytes=0-0' }
                : headers,
            dispatcher: streamInfo.dispatcher,
            signal,
            maxRedirections: 16
        });
        await response.body?.dump().catch(() => {});

        if (![200, 206].includes(response.statusCode))
            throw "status is not 200 OK or 206 Partial Content";

        const size = +getTotalSize(response.headers);
        if (isNaN(size))
            throw "content-length is not a number";

        return size;
    } catch {}
}
