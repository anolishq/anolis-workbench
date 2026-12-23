<script lang="ts">
  import ConfirmModal from "./ConfirmModal.svelte";
  import { ApiResponseError, fetchJson } from "./api";
  import type { ApiErrorResponse, ProjectDocument, ProjectSummary } from "./contracts";

  /**
   * ProjectActions.svelte: rename, copy and delete for one project in Home's
   * list (#579). The server refuses each of these on its own terms; what is
   * hidden or disabled here only saves the user the round trip.
   */
  let {
    project,
    installed = false,
    running = false,
    onNavigate,
    onProjectsRefreshed,
  }: {
    project: ProjectSummary;
    /** The project installed on this machine: the workbench imports it again at
     * every start, so renaming or deleting it would not last (#722). */
    installed?: boolean;
    /** This workbench launched it and it still runs. */
    running?: boolean;
    onNavigate: (path: string) => void;
    onProjectsRefreshed: () => Promise<void> | void;
  } = $props();

  type Action = "rename" | "copy" | "delete";

  const imported = $derived(project.authored === false);
  const importedFrom = $derived(
    typeof project.meta?.imported_from === "string" ? project.meta.imported_from : null,
  );
  const stopFirst = $derived(running ? "Stop it first: this project is running." : undefined);

  let action = $state<Action | null>(null);
  let text = $state<string>("");
  let busy = $state<boolean>(false);
  let error = $state<string>("");
  let reasons = $state<string[]>([]);
  /** A copy that was made but can't be saved until these are fixed. */
  let blocked = $state<{ name: string; reasons: string[] } | null>(null);

  const titles: Record<Action, string> = $derived({
    rename: `Rename ${project.name}`,
    copy: imported ? `Edit a copy of ${project.name}` : `Duplicate ${project.name}`,
    delete: `Delete ${project.name}?`,
  });
  const confirmLabels: Record<Action, string> = $derived({
    rename: "Rename",
    copy: imported ? "Make the copy" : "Duplicate",
    delete: "Delete",
  });

  const validName = $derived(/^[a-zA-Z0-9_-]{1,64}$/.test(text));
  const ready = $derived(
    action === "delete" ? imported || text === project.name : validName && text !== project.name,
  );

  function start(next: Action): void {
    action = next;
    text =
      next === "rename" ? project.name : next === "copy" ? `${project.name}-copy`.slice(0, 64) : "";
    error = "";
    reasons = [];
  }

  function close(): void {
    if (!busy) action = null;
  }

  function post(path: string, body: object): Promise<unknown> {
    return fetchJson(`/api/projects/${encodeURIComponent(project.name)}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  function openCopy(name: string): void {
    onNavigate(`/projects/${encodeURIComponent(name)}/compose`);
  }

  async function confirm(): Promise<void> {
    if (!action || !ready || busy) return;
    busy = true;
    error = "";
    reasons = [];
    try {
      if (action === "rename") {
        await post("/rename", { new_name: text });
      } else if (action === "delete") {
        await fetchJson(`/api/projects/${encodeURIComponent(project.name)}`, { method: "DELETE" });
      } else {
        const name = text;
        const body = imported ? { new_name: name, editable: true } : { new_name: name };
        const copy = (await post("/duplicate", body)) as ProjectDocument;
        const blockers = Array.isArray(copy.save_blockers) ? copy.save_blockers : [];
        await onProjectsRefreshed();
        action = null;
        if (blockers.length > 0) {
          blocked = {
            name,
            reasons: blockers.map((b) => String((b as { message?: unknown }).message ?? b)),
          };
        } else {
          openCopy(name);
        }
        return;
      }
      action = null;
      await onProjectsRefreshed();
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      const payload = err instanceof ApiResponseError ? (err.payload as ApiErrorResponse) : null;
      reasons = (Array.isArray(payload?.errors) ? payload.errors : [])
        .map((e) => e?.message ?? "")
        .filter(Boolean);
    } finally {
      busy = false;
    }
  }

  function focusOnOpen(node: HTMLInputElement): void {
    node.focus();
    node.select();
  }
</script>

<span class="project-actions">
  {#if !installed}
    <button
      type="button"
      class="btn-secondary btn-sm"
      aria-label={`Rename ${project.name}`}
      disabled={running}
      title={stopFirst}
      onclick={() => start("rename")}
    >
      Rename
    </button>
  {/if}
  <button
    type="button"
    class="btn-secondary btn-sm"
    aria-label={imported ? `Edit a copy of ${project.name}` : `Duplicate ${project.name}`}
    onclick={() => start("copy")}
  >
    {imported ? "Edit a copy" : "Duplicate"}
  </button>
  {#if !installed}
    <button
      type="button"
      class="btn-secondary btn-sm"
      aria-label={`Delete ${project.name}`}
      disabled={running}
      title={stopFirst}
      onclick={() => start("delete")}
    >
      Delete
    </button>
  {/if}
</span>

<ConfirmModal
  open={action !== null}
  title={action ? titles[action] : ""}
  confirmLabel={action ? (busy ? "Working…" : confirmLabels[action]) : ""}
  confirmDisabled={!ready || busy}
  onConfirm={() => void confirm()}
  onCancel={close}
>
  {#if action === "delete"}
    <p>This removes the project's files from the workbench. It cannot be undone.</p>
    {#if imported}
      {#if importedFrom}
        <p>It was imported from <code>{importedFrom}</code>, which is not touched.</p>
      {/if}
    {:else}
      <p>It was made in the workbench, so there may be no other copy of it.</p>
    {/if}
    <p>A machine it was deployed to keeps running what is installed there.</p>
  {:else if action === "rename"}
    <p>
      Only the name in the workbench changes. The machine ID stays the same, so the project still
      deploys to the same place.
    </p>
  {:else if action === "copy"}
    <p>
      The copy gets its own machine ID and deploys to its own directory. It keeps every setting,
      <code>runtime.name</code> included, so telemetry from both is recorded under one name until you
      change it.
    </p>
    {#if imported}
      <p>
        <strong>Comments in the config files are lost in the copy.</strong> The workbench writes
        these files without them. {project.name} keeps its own.
      </p>
    {/if}
  {/if}

  {#if action && !(action === "delete" && imported)}
    <div class="form-group">
      <label for="project-action-text">
        {#if action === "delete"}Type <code>{project.name}</code> to delete it{:else}New name{/if}
      </label>
      <input
        id="project-action-text"
        type="text"
        maxlength="64"
        autocomplete="off"
        spellcheck="false"
        bind:value={text}
        use:focusOnOpen
        onkeydown={(e: KeyboardEvent) => {
          if (e.key === "Enter") void confirm();
        }}
      />
      {#if action !== "delete" && text !== "" && !validName}
        <span class="field-error">1-64 letters, digits, hyphens or underscores.</span>
      {/if}
    </div>
  {/if}

  {#if error}
    <p class="field-error" role="alert">{error}</p>
    {#if reasons.length > 0}
      <ul class="field-error">
        {#each reasons as reason, index (index)}<li>{reason}</li>{/each}
      </ul>
    {/if}
  {/if}
</ConfirmModal>

<ConfirmModal
  open={blocked !== null}
  title={`${blocked?.name ?? ""} can't be saved yet`}
  confirmLabel="Open the copy"
  cancelLabel="Close"
  onConfirm={() => {
    const name = blocked?.name;
    blocked = null;
    if (name) openCopy(name);
  }}
  onCancel={() => (blocked = null)}
>
  <p>The copy was made, but the workbench needs this before it can save changes to it:</p>
  <ul>
    {#each blocked?.reasons ?? [] as reason, index (index)}<li>{reason}</li>{/each}
  </ul>
</ConfirmModal>

<style>
  .project-actions {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-left: auto;
  }
</style>
