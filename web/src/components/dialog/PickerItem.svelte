<script lang="ts">
    import { t } from "$lib/i18n/translations";

    import { downloadFile } from "$lib/download";
    import type { DialogPickerItem } from "$lib/types/dialog";

    import Skeleton from "$components/misc/Skeleton.svelte";

    import { IconCheck } from "@tabler/icons-svelte";
    import { IconMovie } from "@tabler/icons-svelte";
    import { IconPhoto } from "@tabler/icons-svelte";
    import { IconGif } from "@tabler/icons-svelte";

    type Props = {
        item: DialogPickerItem;
        number: number;
        selectable?: boolean;
        selected?: boolean;
        selectionActive?: boolean;
        disabled?: boolean;
        ontoggle?: () => void;
    };

    const {
        item,
        number,
        selectable = false,
        selected = false,
        selectionActive = false,
        disabled = false,
        ontoggle,
    }: Props = $props();

    const itemType = $derived(item.type ?? "photo");

    let imageLoaded = $state(false);
    let hideSkeleton = $state(false);

    const validUrl = $derived.by(() => {
        try {
            new URL(item.url);
            return true;
        } catch {
            return false;
        }
    });

    const isTunnel = $derived(validUrl && new URL(item.url).pathname === "/tunnel");

    const loaded = () => {
        imageLoaded = true;

        // remove the skeleton after the image is done fading in
        setTimeout(() => {
            hideSkeleton = true;
        }, 200)
    }
</script>

<div class="picker-item-wrap" class:selected>
    <button
        type="button"
        class="picker-item"
        {disabled}
        onclick={() => {
            if (selectionActive) {
                ontoggle?.();
            } else if (validUrl) {
                downloadFile({
                    url: item.url,
                    urlType: isTunnel ? "tunnel" : "redirect",
                });
            }
        }}
    >
        <div class="picker-type">
            {#if itemType === "video"}
                <IconMovie />
            {:else if itemType === "gif"}
                <IconGif />
            {:else}
                <IconPhoto />
            {/if}
        </div>

        <img
            class="picker-image"
            src={item.thumb ?? item.url}
            class:loading={!imageLoaded}
            class:video-thumbnail={["video", "gif"].includes(itemType)}
            onload={loaded}
            alt="{$t(`a11y.dialog.picker.item.${itemType}`)} {number}"
        />
        <Skeleton class="picker-image elevated" hidden={hideSkeleton} />
    </button>

    {#if selectable}
        <button
            type="button"
            class="picker-select"
            class:selected
            role="checkbox"
            aria-checked={selected}
            aria-label="{$t('a11y.dialog.picker.select')} {number}"
            {disabled}
            onclick={() => ontoggle?.()}
        >
            {#if selected}
                <IconCheck size={16} stroke={2.5} aria-hidden="true" />
            {/if}
        </button>
    {/if}
</div>

<style>
    .picker-item-wrap {
        position: relative;
        width: var(--picker-item-size);
        height: var(--picker-item-size);
        border-radius: calc(var(--border-radius) / 2 + 2px);
    }

    .picker-item-wrap.selected::after {
        content: "";
        position: absolute;
        inset: 0;
        border-radius: inherit;
        box-shadow: 0 0 0 2px var(--secondary) inset, 0 0 0 3px rgba(0, 0, 0, 0.35) inset;
        pointer-events: none;
        z-index: 3;
    }

    .picker-item {
        position: relative;
        width: 100%;
        height: 100%;
        background: none;
        padding: 0;
        box-shadow: none;
        border-radius: inherit;
    }

    .picker-item:focus-visible::after {
        content: "";
        width: 100%;
        height: 100%;
        position: absolute;
        outline: var(--focus-ring);
        outline-offset: var(--focus-ring-offset);
        border-radius: inherit;
    }

    :global(.picker-image) {
        width: 100%;
        height: 100%;

        aspect-ratio: 1/1;
        pointer-events: all;

        object-fit: cover;
        border-radius: inherit;

        position: absolute;
        z-index: 2;

        opacity: 1;
        transition: opacity 0.2s;
    }

    :global(.skeleton.picker-image) {
        z-index: 1;
        position: relative;
    }

    .picker-image.loading {
        opacity: 0;
    }

    .picker-image.video-thumbnail {
        pointer-events: none;
    }

    :global(.picker-item:active .picker-image) {
        opacity: 0.75;
    }

    @media (hover: hover) {
        :global(.picker-item:hover:not(:active) .picker-image) {
            opacity: 0.8;
        }
    }

    .picker-type {
        position: absolute;
        color: var(--white);
        background: rgba(0, 0, 0, 0.5);
        width: 24px;
        height: 24px;
        z-index: 3;

        display: flex;
        flex-direction: row;
        align-items: center;
        justify-content: center;

        top: 6px;
        left: 6px;

        border-radius: 6px;

        pointer-events: none;
    }

    .picker-type :global(svg) {
        width: 22px;
        height: 22px;
    }

    .picker-select {
        position: absolute;
        top: 6px;
        right: 6px;
        width: 24px;
        height: 24px;
        z-index: 4;
        padding: 0;
        border-radius: 6px;
        box-shadow: none;

        background: rgba(0, 0, 0, 0.5);
        border: 1.5px solid rgba(255, 255, 255, 0.8);
        color: var(--white);
    }

    /* extend tap area without colliding with the left type icon */
    .picker-select::before {
        content: "";
        position: absolute;
        inset: -6px;
    }

    .picker-select.selected {
        background: var(--secondary);
        border-color: var(--secondary);
        color: var(--primary);
    }

    .picker-select:focus-visible {
        outline: var(--focus-ring);
        outline-offset: 2px;
    }

    .picker-item:disabled,
    .picker-select:disabled {
        cursor: not-allowed;
    }

    .picker-select:disabled {
        opacity: 0.6;
    }

    @media (hover: hover) {
        .picker-select:not(:disabled):hover {
            background: rgba(0, 0, 0, 0.7);
            border-color: var(--white);
        }

        .picker-select.selected:not(:disabled):hover {
            background: var(--button-active-hover);
            border-color: var(--button-active-hover);
        }
    }
</style>
