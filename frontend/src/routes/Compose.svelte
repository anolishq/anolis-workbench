<script lang="ts">
  import { setContext } from "svelte";
  import { ApiResponseError, fetchJson } from "../lib/api";
  import { SAVE_ATTEMPT_CONTEXT } from "../lib/schema-form/schema";
  import {
    activeVariant,
    AUTOMATION_VARIANT,
    MANUAL_VARIANT,
    projectPathToken,
    variantRelpath,
  } from "../lib/canonical";
  import {
    installedFrom,
    isImportedDoc,
    type ApiErrorResponse,
    type ProjectDocument,
    type ProviderSchemasResponse,
    type RuntimeStatus,
  } from "../lib/contracts";
  import ProfileForm from "../lib/ProfileForm.svelte";
  import ProfileView from "../lib/ProfileView.svelte";
  import RuntimeForm from "../lib/RuntimeForm.svelte";
  import { dropProvider, entriesNaming } from "../lib/provider-handles";
  import ProviderList from "../lib/ProviderList.svelte";
  import ProviderSchemaImport from "../lib/ProviderSchemaImport.svelte";
  import RemoveProviderModal from "../lib/RemoveProviderModal.svelte";

  let {
    projectName,
    system,
    providerSchemas,
    runtimeStatus,
    editingVariant = $bindable(""),
    onDirty,
    onSaved,
  }: {
    projectName: string | null;
    system: ProjectDocument | null;
    providerSchemas: ProviderSchemasResponse | null;
    runtimeStatus: RuntimeStatus | null;
    /** The variant being edited. Choosing it never touches launch.variant (#339). */
    editingVariant?: string;
    onDirty: () => void;
    /** Called with the body the save sent, so an edit made meanwhile stays unsaved. */
    onSaved: (body: string) => void;
  } = $props();

  const imported = $derived(isImportedDoc(system));
  const editable = $derived(system !== null && !imported ? system : null);

  const variants = $derived(Object.keys(system?.variants ?? {}).sort());
  const variant = $derived(
    editingVariant && system?.variants?.[editingVariant] ? editingVariant : activeVariant(system),
  );

  const running = $derived(Boolean(runtimeStatus?.running));
  const runningProject = $derived(
    typeof runtimeStatus?.active_project === "string" ? runtimeStatus.active_project : null,
  );
  const showAdvisory = $derived(running && runningProject === projectName);
  // A systemd install runs its own copy, not this workspace's (#730).
  const installedPrefix = $derived(installedFrom(system?.meta));

  // Persisted notes: import checks, and the migrator's record of what it could
  // NOT carry over (a dropped provider, an automation variant left behind).
  // These describe data the user lost, so they are shown for every project, not
  // just imported ones.
  const warnings = $derived(
    Array.isArray(system?.warnings) ? system.warnings.filter((w) => typeof w === "string") : [],
  );

  // Forms and client-side checks follow the envelope a save validates against:
  // the server resolves each pin, imports included (#784), and Compose asks
  // again whenever a pin changes. Until it answers, or if it can't, the
  // app-wide schemas stand in, with no skew verdicts.
  const pinsKey = $derived(
    JSON.stringify(
      Object.entries(editable?.profile?.components?.providers ?? {})
        .map(([kind, pin]) => [kind, typeof pin?.version === "string" ? pin.version.trim() : ""])
        .filter(([, version]) => version)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
  );
  let resolvedSchemas = $state<ProviderSchemasResponse | null>(null);
  let resolveSeq = 0;
  // Bumped by an import (#787): the kinds on offer, and the forms, change
  // without a pin changing.
  let importsVersion = $state(0);
  $effect(() => {
    void importsVersion;
    const pins = Object.fromEntries(JSON.parse(pinsKey) as [string, string][]);
    const seq = ++resolveSeq;
    if (editable === null) {
      resolvedSchemas = null;
      return;
    }
    fetchJson<ProviderSchemasResponse>("/api/provider-schemas/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pins }),
    })
      .then((reply) => {
        // Only a schemas reply: anything else keeps the app-wide schemas.
        const ok = reply && typeof reply.providers === "object" && reply.providers !== null;
        if (seq === resolveSeq) resolvedSchemas = ok ? reply : null;
      })
      .catch(() => {
        if (seq === resolveSeq) resolvedSchemas = null;
      });
  });
  const schemas = $derived(resolvedSchemas ?? providerSchemas);

  let saving = $state<boolean>(false);
  // Once a save fails, provider forms show every empty required field (#578).
  const saveAttempt = $state({ failed: false });
  setContext(SAVE_ATTEMPT_CONTEXT, saveAttempt);
  let saveError = $state<string>("");
  let saveErrors = $state<Array<{ path?: string; message?: string }>>([]);

  function markDirty() {
    onDirty();
  }

  /**
   * Add the separate `automation` variant.
   *
   * install.sh refuses a `manual` variant that boots into automation, so an
   * automated machine needs a second runtime config. Before #255 the composer
   * wrote automation into its ONLY config and every such deploy was rejected
   * at the target.
   *
   * The behaviour tree itself is authored outside the workbench, so this asks
   * for its path. If the file is not in the project the SAVE is rejected with
   * a message naming it, better than a profile that quietly references a
   * missing file, which blocks every deploy of the project, manual included.
   */
  let behaviorPath = $state<string>("behaviors/main.xml");
  let showAutomationForm = $state<boolean>(false);

  function addAutomationVariant(): void {
    const doc = editable;
    const rel = behaviorPath.trim();
    if (!doc || doc.variants[AUTOMATION_VARIANT] || rel === "") return;
    const base = doc.variants[MANUAL_VARIANT] ?? doc.variants[variant] ?? {};
    doc.variants[AUTOMATION_VARIANT] = {
      ...structuredClone($state.snapshot(base)),
      automation: {
        enabled: true,
        behavior_tree: projectPathToken(doc.profile.machine_id, rel),
      },
    };
    doc.profile.runtime_profiles = {
      ...doc.profile.runtime_profiles,
      [AUTOMATION_VARIANT]: variantRelpath(AUTOMATION_VARIANT),
    };
    doc.profile.behaviors = Array.from(new Set([...(doc.profile.behaviors ?? []), rel]));
    editingVariant = AUTOMATION_VARIANT;
    showAutomationForm = false;
    markDirty();
  }

  /** The variant removal waiting on an answer: the providers that go with it, and what names them. */
  let removingVariant = $state<{ ids: string[]; entries: string[] } | null>(null);

  /** The other variants. An entry in the automation variant goes with it. */
  function otherVariants(doc: ProjectDocument): ProjectDocument["variants"] {
    return Object.fromEntries(
      Object.entries(doc.variants).filter(([name]) => name !== AUTOMATION_VARIANT),
    );
  }

  /** Providers only the automation variant runs. They go with it. */
  function automationOnlyProviders(doc: ProjectDocument): string[] {
    const stillRun = new Set(
      Object.values(otherVariants(doc)).flatMap((c) => (c.providers ?? []).map((p) => p.id)),
    );
    const ids = new Set((doc.variants[AUTOMATION_VARIANT]?.providers ?? []).map((p) => p.id));
    return [...ids].filter((id) => !stillRun.has(id));
  }

  function askRemoveAutomationVariant(): void {
    const doc = editable;
    if (!doc) return;
    const ids = automationOnlyProviders(doc);
    const rest = { ...doc, variants: otherVariants(doc) };
    const entries = ids.flatMap((id) => entriesNaming(rest, id));
    if (entries.length > 0) removingVariant = { ids, entries };
    else removeAutomationVariant();
  }

  /** Remove it again: without this an automation variant is a one-way door. */
  function removeAutomationVariant(): void {
    const doc = editable;
    if (!doc || !doc.variants[AUTOMATION_VARIANT]) return;
    const behaviorRef = doc.variants[AUTOMATION_VARIANT]?.automation?.behavior_tree;
    // A provider only this variant ran would stay declared with no variant
    // showing it, and the save would fail on fields no form offers (wb#554).
    for (const id of automationOnlyProviders(doc)) dropProvider(doc, id);
    delete doc.variants[AUTOMATION_VARIANT];
    // A launch.variant naming the removed variant would come back to life when
    // the variant is re-added, launching something nobody chose in
    // Commission. Unset it, which reads as manual. This is removal, not the
    // variant selector, which still never writes launch.variant (#339).
    if (doc.launch?.variant === AUTOMATION_VARIANT) delete doc.launch.variant;
    const rest = { ...doc.profile.runtime_profiles };
    delete rest[AUTOMATION_VARIANT];
    doc.profile.runtime_profiles = rest;
    if (typeof behaviorRef === "string") {
      // Strip the token prefix rather than counting segments: a relpath is not
      // always two deep, and getting it wrong leaves the behaviour declared in
      // the profile with no variant using it, which blocks the save AND every
      // deploy of the project, with no UI able to clear it.
      const prefix = projectPathToken(doc.profile.machine_id, "");
      const rel = behaviorRef.startsWith(prefix) ? behaviorRef.slice(prefix.length) : behaviorRef;
      doc.profile.behaviors = (doc.profile.behaviors ?? []).filter((b) => b !== rel);
      if (doc.profile.behaviors.length === 0) delete doc.profile.behaviors;
    }
    editingVariant = MANUAL_VARIANT;
    markDirty();
  }

  async function handleSave() {
    if (!projectName || !system) return;
    saving = true;
    saveError = "";
    saveErrors = [];
    try {
      const body = JSON.stringify(system);
      await fetchJson(`/api/projects/${encodeURIComponent(projectName)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body,
      });
      saveAttempt.failed = false;
      onSaved(body);
    } catch (err) {
      saveAttempt.failed = true;
      if (err instanceof ApiResponseError && err.payload && typeof err.payload === "object") {
        const payload = err.payload as ApiErrorResponse;
        saveErrors = Array.isArray(payload.errors) ? payload.errors : [];
      }
      saveError = err instanceof Error ? err.message : "Save failed";
    } finally {
      saving = false;
    }
  }
</script>

<section id="workspace-compose" class="workspace visible">
  <div class="workspace-header">
    <h2>Compose</h2>
    <p>
      Author the machine profile and its runtime configs. These are the files that get deployed;
      nothing is generated at deploy time.
    </p>
  </div>

  {#if showAdvisory}
    <div class="workspace-advisory" data-testid="compose-runtime-advisory">
      {#if installedPrefix}
        The runtime runs the installed copy of this project, in <code>{installedPrefix}</code>.
      {:else if imported}
        Runtime is currently running from this project.
      {:else}
        Runtime is currently running from this project. Save edits now; changes take effect only
        after relaunch from Commission.
      {/if}
    </div>
  {/if}

  {#if warnings.length > 0}
    <div class="workspace-advisory" data-testid="project-warnings">
      <p>Notes about this project</p>
      <ul>
        {#each warnings as warning, i (i)}
          <li>{warning}</li>
        {/each}
      </ul>
    </div>
  {/if}

  {#if saveError}
    <div class="error-banner">
      <p>{saveError}</p>
      {#if saveErrors.length > 0}
        <ul>
          {#each saveErrors as e, i (i)}
            <li><code>{e.path ?? "$"}</code>: {e.message ?? "Validation error"}</li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}

  <div id="compose-form-area">
    {#if system && imported}
      <ProfileView doc={system} />
    {:else if editable}
      <ProfileForm doc={editable} providerSchemas={schemas} onChanged={markDirty} />

      <div class="variant-bar">
        <label for="variant-select">Runtime variant</label>
        <select
          id="variant-select"
          value={variant}
          onchange={(e: Event) => (editingVariant = (e.currentTarget as HTMLSelectElement).value)}
        >
          {#each variants as name (name)}
            <option value={name}>{name}</option>
          {/each}
        </select>
        {#if editable.variants[AUTOMATION_VARIANT]}
          <button type="button" class="btn-remove-provider" onclick={askRemoveAutomationVariant}>
            ✕ Remove automation variant
          </button>
        {:else if showAutomationForm}
          <label class="inline-label">
            behavior tree
            <input
              type="text"
              spellcheck="false"
              style="font-family:monospace"
              placeholder="behaviors/main.xml"
              bind:value={behaviorPath}
            />
          </label>
          <button type="button" class="btn-add-provider" onclick={addAutomationVariant}>Add</button>
        {:else}
          <button
            type="button"
            class="btn-add-provider"
            onclick={() => (showAutomationForm = true)}
          >
            + Automation variant
          </button>
        {/if}
      </div>
      {#if showAutomationForm && !editable.variants[AUTOMATION_VARIANT]}
        <p class="field-note">
          The behaviour tree is authored outside the workbench. Put the XML in the project directory
          first, then give its path here. Saving is refused while the file is missing.
        </p>
      {/if}

      <RuntimeForm doc={editable} {variant} onChanged={markDirty} />
      <ProviderList doc={editable} {variant} providerSchemas={schemas} onChanged={markDirty} />
      <ProviderSchemaImport onImported={() => importsVersion++} />
    {:else}
      <p class="placeholder">Loading…</p>
    {/if}
  </div>

  {#if editable}
    <div class="compose-actions">
      <button
        id="btn-save"
        type="button"
        class="btn-primary"
        disabled={saving}
        onclick={handleSave}
      >
        {saving ? "Saving…" : "Save"}
      </button>
    </div>
  {/if}
</section>

<RemoveProviderModal
  entries={removingVariant?.entries ?? null}
  title="Remove the automation variant?"
  lead={`This also removes ${removingVariant?.ids.join(", ") ?? ""}, which only this variant runs. These entries would still name what it removes:`}
  confirmLabel="Remove variant"
  onConfirm={() => {
    removingVariant = null;
    removeAutomationVariant();
  }}
  onCancel={() => (removingVariant = null)}
/>

<style>
  .variant-bar {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    margin: 0.5rem 0 1rem;
    flex-wrap: wrap;
  }
</style>
