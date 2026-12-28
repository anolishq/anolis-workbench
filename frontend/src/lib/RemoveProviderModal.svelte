<script lang="ts">
  import ConfirmModal from "./ConfirmModal.svelte";

  /** Asks before a removal that leaves entries naming a provider the project no longer has. */
  let {
    entries,
    title,
    lead,
    confirmLabel,
    onConfirm,
    onCancel,
  }: {
    /** From `entriesNaming`; null keeps the dialog closed. */
    entries: string[] | null;
    title: string;
    lead: string;
    confirmLabel: string;
    onConfirm: () => void;
    onCancel: () => void;
  } = $props();
</script>

<ConfirmModal open={entries !== null} {title} {confirmLabel} {onConfirm} {onCancel}>
  <p>{lead}</p>
  <ul>
    {#each entries ?? [] as entry (entry)}<li>{entry}</li>{/each}
  </ul>
  <p>
    They stay in the project, because deleting one, such as a safe-state call, can change what a
    stop does. The runtime can refuse to start while they name a missing provider.
  </p>
  <p>
    To fix them, add a provider and give it the ID they name. Or edit them in the project's config
    files: save here first, which needs at least one provider in every variant, and afterwards go to
    Home and open the project again. Saving from a page left open replaces your edits.
  </p>
</ConfirmModal>
