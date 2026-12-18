<script lang="ts">
    import { onDestroy } from "svelte";

    import { device } from "$lib/device";
    import { t } from "$lib/i18n/translations";
    import { createDialog } from "$lib/state/dialogs";
    import { downloadPickerAll } from "$lib/picker-batch";

    import type { Optional } from "$lib/types/generic";
    import type { CobaltSaveRequestBody } from "$lib/types/api";
    import type { DialogButton } from "$lib/types/dialog";
    import type { DialogPickerItem } from "$lib/types/dialog";

    import DialogContainer from "$components/dialog/DialogContainer.svelte";

    import PickerItem from "$components/dialog/PickerItem.svelte";
    import DialogButtons from "$components/dialog/DialogButtons.svelte";

    import { IconBoxMultiple } from "@tabler/icons-svelte";

    export let id: string;
    export let items: Optional<DialogPickerItem[]> = undefined;
    export let audioFilename: Optional<string> = undefined;
    export let request: Optional<CobaltSaveRequestBody> = undefined;
    export let buttons: Optional<DialogButton[]> = undefined;
    export let dismissable = true;

    let dialogDescription = "dialog.picker.description.";

    if (device.is.iOS) {
        dialogDescription += "ios";
    } else if (device.is.mobile) {
        dialogDescription += "phone";
    } else {
        dialogDescription += "desktop";
    }

    let close: () => void;

    let selected = new Set<number>();
    let batchBusy = false;
    let batchDone = 0;
    let batchTotal = 0;
    let batchController: AbortController | null = null;

    $: canBatch = Boolean(request && items && items.length > 1);

    const toggleSelect = (index: number) => {
        if (batchBusy) return;
        const next = new Set(selected);
        if (next.has(index)) {
            next.delete(index);
        } else {
            next.add(index);
        }
        selected = next;
    };

    const clearSelection = () => {
        if (batchBusy || !selected.size) return;
        selected = new Set();
    };

    onDestroy(() => batchController?.abort());

    const downloadAll = async () => {
        if (!items || !request || batchBusy) return;
        batchBusy = true;
        batchController = new AbortController();
        const { signal } = batchController;
        const indices = selected.size > 0 ? [...selected] : undefined;

        try {
            await downloadPickerAll(items, request, (done, total) => {
                batchDone = done;
                batchTotal = total;
            }, signal, audioFilename, indices);
        } catch (e) {
            if (signal.aborted || (e instanceof DOMException && e.name === "AbortError")) return;
            createDialog({
                id: "picker-batch-error",
                type: "small",
                meowbalt: "error",
                bodyText: $t("error.picker.batch"),
                buttons: [
                    {
                        text: $t("button.gotit"),
                        main: true,
                        action: () => {},
                    },
                ],
            });
        } finally {
            batchBusy = false;
            batchDone = 0;
            batchTotal = 0;
            batchController = null;
        }
    }
</script>

<DialogContainer {id} {dismissable} bind:close>
    <div
        class="dialog-body picker-dialog"
        class:three-columns={items && items.length <= 3}
    >
        <div class="popup-header">
            <div class="popup-title-container">
                <IconBoxMultiple />
                <h2 class="popup-title" tabindex="-1">
                    {$t("dialog.picker.title")}
                </h2>
            </div>
            <div class="subtext popup-description">
                {$t(dialogDescription)}
            </div>
        </div>
        <div class="picker-body">
            {#if items}
                {#each items as item, i}
                    {#if item?.url}
                        <PickerItem
                            {item}
                            number={i + 1}
                            selectable={canBatch}
                            selected={selected.has(i)}
                            selectionActive={selected.size > 0}
                            disabled={batchBusy}
                            ontoggle={() => toggleSelect(i)}
                        />
                    {/if}
                {/each}
            {/if}
        </div>
        {#if canBatch || buttons}
            <div class="picker-actions">
                {#if canBatch}
                    <div class="batch-row">
                        <button
                            type="button"
                            class="button elevated download-all"
                            disabled={batchBusy}
                            on:click={downloadAll}
                        >
                            {#if selected.size > 0}
                                {$t("button.download.selected")}{batchBusy && batchTotal ? ` (${batchDone}/${batchTotal})` : ` (${selected.size})`}
                            {:else}
                                {$t("button.download.all")}{batchBusy && batchTotal ? ` (${batchDone}/${batchTotal})` : ""}
                            {/if}
                        </button>
                        {#if selected.size > 0}
                            <button
                                type="button"
                                class="button elevated batch-clear"
                                disabled={batchBusy}
                                on:click={clearSelection}
                            >
                                {$t("button.clear")}
                            </button>
                        {/if}
                    </div>
                {/if}
                {#if buttons}
                    <DialogButtons {buttons} closeFunc={close} />
                {/if}
            </div>
        {/if}
    </div>
</DialogContainer>

<style>
    .picker-actions {
        width: 100%;
        display: flex;
        flex-direction: column;
        gap: calc(var(--padding) / 2);
    }

    .batch-row {
        width: 100%;
        display: flex;
        flex-direction: row;
        flex-wrap: wrap;
        gap: calc(var(--padding) / 2);
    }

    .download-all {
        flex: 1;
        min-width: 0;
        min-height: 40px;
        transition: 0.2s opacity;
    }

    .batch-clear {
        min-height: 40px;
        flex-shrink: 0;
        transition: 0.2s opacity;
    }

    .download-all[disabled],
    .batch-clear[disabled] {
        opacity: 0.6;
        cursor: not-allowed;
    }

    .picker-dialog {
        --picker-item-size: 120px;
        --picker-item-gap: 4px;
        --picker-item-area: calc(var(--picker-item-size) + var(--picker-item-gap));

        gap: var(--padding);
        max-height: calc(
            90% - env(safe-area-inset-bottom) - env(safe-area-inset-top)
        );
        width: auto;
    }

    .popup-header {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 3px;
        max-width: calc(var(--picker-item-area) * 4);
    }

    .popup-title-container {
        display: flex;
        flex-direction: row;
        align-items: center;
        gap: calc(var(--padding) / 2);
        color: var(--secondary);
    }

    .popup-title-container :global(svg) {
        height: 21px;
        width: 21px;
    }

    .popup-title {
        font-size: 18px;
        line-height: 1.1;
    }

    .popup-description {
        font-size: 13px;
        padding: 0;
    }

    .picker-body {
        overflow-y: scroll;
        overscroll-behavior: contain;
        display: grid;
        justify-items: center;
        grid-template-columns: 1fr 1fr 1fr 1fr;
        gap: var(--picker-item-gap);
    }

    .three-columns .picker-body {
        grid-template-columns: 1fr 1fr 1fr;
    }

    .three-columns .popup-header {
        max-width: calc(var(--picker-item-area) * 3);
    }

    :global(.picker-item),
    :global(.picker-item-wrap) {
        width: var(--picker-item-size);
        height: var(--picker-item-size);
    }

    @media screen and (max-width: 535px) {
        .picker-body {
            grid-template-columns: 1fr 1fr 1fr;
        }

        .popup-header {
            max-width: calc(var(--picker-item-area) * 3);
        }
    }

    @media screen and (max-width: 410px) {
        .picker-dialog {
            --picker-item-size: 118px;
        }
    }

    @media screen and (max-width: 405px) {
        .picker-dialog {
            --picker-item-size: 116px;
        }
    }

    @media screen and (max-width: 398px) {
        .picker-dialog {
            --picker-item-size: 115px;
        }
    }

    @media screen and (max-width: 388px) {
        .picker-dialog {
            --picker-item-size: 110px;
        }
    }

    @media screen and (max-width: 378px) {
        .picker-dialog {
            --picker-item-size: 105px;
        }
    }

    @media screen and (max-width: 365px) {
        .picker-dialog {
            --picker-item-size: 100px;
        }
    }

    @media screen and (max-width: 352px) {
        .picker-dialog {
            --picker-item-size: 95px;
        }
    }

    @media screen and (max-width: 334px) {
        .picker-dialog {
            --picker-item-size: 130px;
        }

        .picker-body,
        .three-columns .picker-body {
            grid-template-columns: 1fr 1fr;
        }
    }

    @media screen and (max-width: 300px) {
        .picker-dialog {
            --picker-item-size: 120px;
        }
    }

    @media screen and (max-width: 280px) {
        .picker-dialog {
            --picker-item-size: 110px;
        }
    }

    @media screen and (max-width: 255px) {
        .picker-dialog {
            --picker-item-size: 140px;
        }

        .picker-body,
        .three-columns .picker-body {
            grid-template-columns: 1fr;
        }
    }
</style>
