<script lang="ts">
  import ConfirmModal from "../lib/ConfirmModal.svelte";
  import ProjectActions from "../lib/ProjectActions.svelte";
  import { ApiResponseError, fetchJson } from "../lib/api";
  import { folderUpload } from "../lib/folder-upload";
  import {
    installedProject,
    type ApiErrorResponse,
    type ProjectDocument,
    type ProjectSummary,
    type RuntimeStatus,
    type TemplateSummary,
  } from "../lib/contracts";

  let {
    projects,
    projectsLoaded = true,
    templates,
    runtimeStatus = null,
    onNavigate,
    onProjectsRefreshed,
  }: {
    projects: ProjectSummary[];
    /** False until the project list has been read once (#568). */
    projectsLoaded?: boolean;
    templates: TemplateSummary[];
    runtimeStatus?: RuntimeStatus | null;
    onNavigate: (path: string) => void;
    onProjectsRefreshed: () => Promise<void> | void;
  } = $props();

  // The installed project is this machine (#730): listed first, and the rest of
  // Home is setup, folded away when there is a machine to run.
  const installed = $derived(installedProject(projects));
  const listed = $derived(
    installed ? [installed, ...projects.filter((p) => p !== installed)] : projects,
  );

  // The machine's display name, from its profile; the project name until then.
  let installedDisplayName = $state<string | null>(null);
  $effect(() => {
    const name = installed?.name;
    installedDisplayName = null;
    if (!name) return;
    let current = true;
    fetchJson<ProjectDocument>(`/api/projects/${encodeURIComponent(name)}`)
      .then((doc) => {
        const display = doc.profile?.display_name;
        if (current && typeof display === "string" && display) installedDisplayName = display;
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  });

  /** An imported project is read-only, so it opens where it runs: Operate. */
  function openPath(project: ProjectSummary): string {
    const workspace = project.authored === false ? "operate" : "compose";
    return `/projects/${encodeURIComponent(project.name)}/${workspace}`;
  }

  let createName = $state<string>("");
  let createTemplate = $state<string>("");
  let createError = $state<string>("");
  let creating = $state<boolean>(false);

  // ── Import (machine-profile) state ────────────────────────────────────────
  let importPath = $state<string>("");
  let importName = $state<string>("");
  let importError = $state<string>("");
  let importErrors = $state<Array<{ path?: string; message?: string }>>([]);
  let importing = $state<boolean>(false);
  let folderInput = $state<HTMLInputElement | null>(null);

  // ── Update state ──────────────────────────────────────────────────────────
  // The workbench doesn't upgrade itself (#535): the check says what to run.
  interface UpgradeInstructions {
    install: string;
    command: string | null;
    restart: string | null;
    note: string;
  }
  interface UpdateCheckResult {
    current_version: string;
    latest_version: string | null;
    update_available: boolean;
    error: string | null;
    upgrade?: UpgradeInstructions;
  }
  let updateInfo = $state<UpdateCheckResult | null>(null);
  let updateChecking = $state<boolean>(false);
  let updateFeedback = $state<string>("");
  let updateIsError = $state<boolean>(false);

  // ── Rollback state ────────────────────────────────────────────────────────
  let rollbackRunning = $state<boolean>(false);
  let rollbackFeedback = $state<string>("");
  let rollbackIsError = $state<boolean>(false);
  let rollbackLines = $state<string[]>([]);
  let rollbackConfirmOpen = $state<boolean>(false);
  // Nothing says what <prefix>/.prev holds until install.sh --rollback runs, so
  // the target version cannot be named here (#338). /api/status does not say
  // whether a running runtime is the installed service or a dev launch, so
  // the message names the project without claiming where it came from.
  const rollbackMessage = $derived(
    "This restarts the installed runtime service, and anything it is driving stops. It " +
      "undoes the last install that changed something: the runtime and provider binaries, " +
      "the installed project and runtime.yaml go back. Edits made to the project or " +
      "runtime.yaml since then go out of use; copies are kept under the install prefix. If " +
      "the installed runtime is 0.18 or earlier, only the binaries go back. The version it " +
      "rolls back to is shown afterwards, if it was recorded." +
      (runtimeStatus?.running && runtimeStatus.active_project
        ? ` A runtime is running project "${runtimeStatus.active_project}" on this machine.`
        : ""),
  );

  $effect(() => {
    const usable = templates.find((t) => !t.error);
    if (usable && !createTemplate) {
      createTemplate = usable.id;
    }
  });

  function validProjectName(name: string): boolean {
    return /^[a-zA-Z0-9_-]{1,64}$/.test(name);
  }

  async function handleCreate() {
    createError = "";
    if (!validProjectName(createName)) {
      createError = "Project name must be 1-64 chars: letters, digits, hyphens, underscores.";
      return;
    }
    if (!createTemplate) {
      createError = "Template is required.";
      return;
    }
    creating = true;
    try {
      await fetchJson("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: createName, template: createTemplate }),
      });
      const name = createName;
      createName = "";
      await onProjectsRefreshed();
      onNavigate(`/projects/${encodeURIComponent(name)}/compose`);
    } catch (err) {
      createError = err instanceof Error ? err.message : "Failed to create project";
    } finally {
      creating = false;
    }
  }

  async function handleImport() {
    importError = "";
    importErrors = [];
    const path = importPath.trim();
    if (!path) {
      importError = "Path to the machine-profile project directory is required.";
      return;
    }
    const name = importName.trim();
    if (name && !validProjectName(name)) {
      importError = "Project name must be 1-64 chars: letters, digits, hyphens, underscores.";
      return;
    }
    await postImport("/api/projects/import", name ? { path, name } : { path });
  }

  /** "Choose folder…" (wb#749): the folder chosen in this browser, uploaded. */
  async function handleFolder(event: Event) {
    importError = "";
    importErrors = [];
    const input = event.currentTarget as HTMLInputElement;
    const name = importName.trim();
    if (name && !validProjectName(name)) {
      importError = "Project name must be 1-64 chars: letters, digits, hyphens, underscores.";
      return;
    }
    try {
      const upload = await folderUpload(input.files ?? []);
      await postImport("/api/projects/import-upload", name ? { ...upload, name } : upload);
    } catch (err) {
      importError = err instanceof Error ? err.message : "Failed to read the folder";
    } finally {
      // Choosing the same folder again must fire change again.
      input.value = "";
    }
  }

  /** POSTs an import, then opens the project, or shows why it was refused. */
  async function postImport(url: string, body: object) {
    importing = true;
    try {
      const result = await fetchJson<{ name: string; warnings?: string[] }>(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      importPath = "";
      importName = "";
      await onProjectsRefreshed();
      // Any import warnings are persisted in the sidecar and shown by the
      // profile view we navigate to.
      onNavigate(`/projects/${encodeURIComponent(result.name)}/compose`);
    } catch (err) {
      if (err instanceof ApiResponseError && err.payload && typeof err.payload === "object") {
        const payload = err.payload as ApiErrorResponse;
        importErrors = Array.isArray(payload.errors) ? payload.errors : [];
      }
      importError = err instanceof Error ? err.message : "Failed to import project";
    } finally {
      importing = false;
    }
  }

  // ── Update check ──────────────────────────────────────────────────────────
  async function checkForUpdate() {
    updateChecking = true;
    updateFeedback = "";
    updateIsError = false;
    try {
      updateInfo = await fetchJson<UpdateCheckResult>("/api/update-check");
      if (updateInfo.error) {
        updateFeedback = `Check failed: ${updateInfo.error}`;
        updateIsError = true;
      } else if (updateInfo.update_available) {
        updateFeedback = `Workbench update available: v${updateInfo.latest_version}`;
      } else {
        updateFeedback = `Workbench is up to date (v${updateInfo.current_version})`;
      }
    } catch (err) {
      updateFeedback = `Check failed: ${err instanceof Error ? err.message : String(err)}`;
      updateIsError = true;
    } finally {
      updateChecking = false;
    }
  }

  // ── Rollback ──────────────────────────────────────────────────────────────
  // install.sh marks a warning ⚠ and a failed check ✗, and still exits 0.
  const isWarning = (line: string) => /^[⚠✗]/.test(line);

  async function doRollback() {
    rollbackRunning = true;
    rollbackFeedback = "";
    rollbackIsError = false;
    rollbackLines = [];
    try {
      const res = await fetchJson<{
        success: boolean;
        output: string;
        error: string | null;
        warning?: string | null;
        lines?: string[];
      }>("/api/rollback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (res.success) {
        // Not "the previous install is back": it may be the binaries only,
        // and install.sh's lines say which (#1071).
        rollbackLines = res.lines ?? [];
        rollbackIsError = rollbackLines.some(isWarning);
        rollbackFeedback = rollbackIsError
          ? "Rollback complete, with warnings."
          : "Rollback complete.";
        if (res.warning) rollbackFeedback += ` ${res.warning}`;
      } else {
        rollbackFeedback = res.error ?? "Nothing to rollback";
        rollbackIsError = true;
      }
    } catch (err) {
      rollbackFeedback = `Rollback failed: ${err instanceof Error ? err.message : String(err)}`;
      rollbackIsError = true;
    } finally {
      rollbackRunning = false;
    }
  }
</script>

<section id="workspace-home" class="workspace visible">
  <div class="workspace-header">
    {#if installed}
      {@const machine = installed}
      <h1>
        {installedDisplayName ?? machine.name}
        <span class="badge" title="The project installed on this machine">this machine</span>
      </h1>
      <button
        type="button"
        class="btn-primary btn-sm"
        onclick={() => onNavigate(`/projects/${encodeURIComponent(machine.name)}/operate`)}
      >
        Go to Operate
      </button>
    {:else}
      <h1>Projects</h1>
      <p>Choose a project to start or create a new one from a template.</p>
    {/if}
  </div>

  <div class="home-grid">
    <div class="home-card">
      <h2>Existing Projects</h2>
      {#if !projectsLoaded}
        <ul class="home-project-list">
          <li class="placeholder">Loading projects…</li>
        </ul>
      {:else if projects.length === 0}
        <ul class="home-project-list">
          <li class="placeholder">No projects yet.</li>
        </ul>
      {:else}
        <ul class="home-project-list">
          {#each listed as project (project.name)}
            <li class="home-project-item">
              <span>
                {project.name}{#if project === installed}
                  <span class="badge" title="The project installed on this machine">
                    this machine
                  </span>{:else if project.authored === false}
                  <span class="badge" title="Imported machine profile, carried verbatim">
                    imported
                  </span>{/if}
              </span>
              <ProjectActions
                {project}
                installed={project === installed}
                running={Boolean(runtimeStatus?.running) &&
                  !runtimeStatus?.external &&
                  runtimeStatus?.active_project === project.name}
                {onNavigate}
                {onProjectsRefreshed}
              />
              <button
                type="button"
                class="btn-secondary btn-sm"
                onclick={() => onNavigate(openPath(project))}
              >
                Open
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  </div>

  <details class="home-setup" data-testid="home-setup" open={!installed}>
    <summary>Setup</summary>
    <div class="home-grid">
      <div class="home-card">
        <h2>Create Project</h2>
        <div class="form-group">
          <label for="create-project-name">Project name</label>
          <input
            id="create-project-name"
            type="text"
            maxlength="64"
            placeholder="my-system"
            autocomplete="off"
            spellcheck="false"
            bind:value={createName}
          />
        </div>
        <div class="form-group">
          <label for="create-project-template">Template</label>
          <select
            id="create-project-template"
            bind:value={createTemplate}
            disabled={templates.length === 0}
          >
            {#if templates.length === 0}
              <option value="">No templates available</option>
            {:else}
              {#each templates as t (t.id)}
                {#if t.error}
                  <option value={t.id} disabled title={t.error}>
                    {t.meta?.name ?? t.id} (unavailable: {t.error})
                  </option>
                {:else}
                  <option value={t.id}>{t.meta?.name ?? t.id}</option>
                {/if}
              {/each}
            {/if}
          </select>
        </div>
        <button
          id="btn-create-project"
          type="button"
          class="btn-primary"
          disabled={creating}
          onclick={handleCreate}
        >
          {creating ? "Creating…" : "Create Project"}
        </button>
        {#if createError}
          <p class="field-error">{createError}</p>
        {/if}
      </div>

      <div class="home-card">
        <h2>Import Machine Profile</h2>
        <p class="field-note">
          Imports a canonical machine-profile project directory verbatim (read-only;
          deploy-focused).
        </p>
        <div class="form-group">
          <label for="import-project-path">Profile directory</label>
          <input
            id="import-project-path"
            type="text"
            spellcheck="false"
            style="font-family:monospace"
            placeholder="/path/to/projects/my-machine"
            bind:value={importPath}
          />
        </div>
        <div class="form-group">
          <label for="import-project-name">Project name (optional)</label>
          <input
            id="import-project-name"
            type="text"
            maxlength="64"
            placeholder="defaults to the directory name"
            autocomplete="off"
            spellcheck="false"
            bind:value={importName}
          />
        </div>
        <button
          id="btn-import-project"
          type="button"
          class="btn-primary"
          disabled={importing}
          onclick={handleImport}
        >
          {importing ? "Importing…" : "Import Project"}
        </button>
        <p class="field-note">
          The directory is on the machine running the workbench. From another computer, upload the
          folder instead.
        </p>
        <input
          bind:this={folderInput}
          type="file"
          multiple
          hidden
          data-testid="import-folder-input"
          {...{ webkitdirectory: true }}
          onchange={handleFolder}
        />
        <button
          type="button"
          class="btn-secondary"
          disabled={importing}
          onclick={() => folderInput?.click()}
        >
          Choose folder…
        </button>
        {#if importError}
          <p class="field-error">{importError}</p>
          {#if importErrors.length > 0}
            <ul class="field-error">
              {#each importErrors as e, i (i)}
                <li>{e.message ?? "Validation error"}</li>
              {/each}
            </ul>
          {/if}
        {/if}
      </div>

      <!-- System Updates -->
      <div class="home-card">
        <h2>System</h2>
        <div class="system-update-row">
          <button
            type="button"
            class="btn-secondary btn-sm"
            disabled={updateChecking}
            onclick={checkForUpdate}
          >
            {updateChecking ? "Checking…" : "Check for Updates"}
          </button>
          <button
            type="button"
            class="btn-secondary btn-sm"
            disabled={rollbackRunning}
            onclick={() => (rollbackConfirmOpen = true)}
          >
            {rollbackRunning ? "Rolling back…" : "Rollback"}
          </button>
        </div>
        {#if updateFeedback}
          <p
            class="system-feedback"
            style="color: {updateIsError ? 'var(--feedback-error)' : 'var(--feedback-ok)'}"
          >
            {updateFeedback}
          </p>
        {/if}
        {#if updateInfo?.update_available && updateInfo.upgrade}
          <div class="system-feedback" data-testid="upgrade-instructions">
            {#if updateInfo.upgrade.command}
              <pre><code
                  >{updateInfo.upgrade.command}{updateInfo.upgrade.restart
                    ? `\n${updateInfo.upgrade.restart}`
                    : ""}</code
                ></pre>
            {/if}
            <p>{updateInfo.upgrade.note}</p>
          </div>
        {/if}
        {#if rollbackFeedback}
          <p
            class="system-feedback"
            style="color: {rollbackIsError ? 'var(--feedback-error)' : 'var(--feedback-ok)'}"
          >
            {rollbackFeedback}
          </p>
          {#if rollbackLines.length > 0}
            <ul class="system-feedback" data-testid="rollback-lines">
              {#each rollbackLines as line, i (i)}
                <li style={isWarning(line) ? "color: var(--feedback-error)" : undefined}>
                  {line.trim()}
                </li>
              {/each}
            </ul>
          {/if}
        {/if}
        <div class="system-update-row" style="margin-top: 0.5rem">
          <button type="button" class="btn-secondary btn-sm" onclick={() => onNavigate("/fleet")}>
            Fleet Dashboard
          </button>
        </div>
      </div>
    </div>
  </details>
</section>

<ConfirmModal
  open={rollbackConfirmOpen}
  title="Roll back to the previous install?"
  message={rollbackMessage}
  confirmLabel="Roll back and restart"
  onConfirm={() => {
    rollbackConfirmOpen = false;
    void doRollback();
  }}
  onCancel={() => (rollbackConfirmOpen = false)}
/>
