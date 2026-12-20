<script lang="ts">
  import type { Snippet } from "svelte";

  let {
    open = false,
    title = "Confirm",
    message = "",
    confirmLabel = "Continue",
    cancelLabel = "Cancel",
    confirmDisabled = false,
    children,
    onConfirm,
    onCancel,
  }: {
    open?: boolean;
    title?: string;
    message?: string;
    confirmLabel?: string;
    cancelLabel?: string;
    confirmDisabled?: boolean;
    /** Content in place of `message`. */
    children?: Snippet;
    onConfirm: () => void;
    onCancel: () => void;
  } = $props();

  function handleBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) onCancel();
  }

  // On the window, since focus leaves the dialog when its button is disabled.
  function handleKeydown(event: KeyboardEvent): void {
    if (open && event.key === "Escape") onCancel();
  }
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
  <div
    class="confirm-modal-backdrop"
    role="presentation"
    tabindex="-1"
    onclick={handleBackdropClick}
  >
    <div class="confirm-modal-card" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
      <h2 id="confirm-title">{title}</h2>
      {#if children}{@render children()}{:else}<p>{message}</p>{/if}
      <div class="confirm-modal-actions">
        <button type="button" class="btn-secondary" onclick={onCancel}>{cancelLabel}</button>
        <button type="button" class="btn-primary" disabled={confirmDisabled} onclick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .confirm-modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 1000;
    display: grid;
    place-items: center;
    padding: 16px;
    background: rgb(15 23 42 / 55%);
  }

  .confirm-modal-card {
    width: min(460px, 100%);
    /* Clear of the page header, which stays above the backdrop. */
    max-height: calc(100vh - 136px);
    overflow-y: auto;
    color: var(--text-primary);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg-surface);
    box-shadow: 0 18px 35px rgb(15 23 42 / 24%);
    padding: 16px;
  }

  .confirm-modal-card h2 {
    margin: 0 0 8px;
    font-size: 16px;
  }

  .confirm-modal-card :global(p) {
    margin: 0 0 8px;
    line-height: 1.45;
  }

  .confirm-modal-actions {
    margin-top: 14px;
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
