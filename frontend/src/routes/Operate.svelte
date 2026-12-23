<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { ApiResponseError, fetchJson } from "../lib/api";
  import ConnectionSection from "../lib/ConnectionSection.svelte";
  import InfoToggle from "../lib/InfoToggle.svelte";
  import {
    pushSample,
    readingSamples,
    type Sample,
    sparklineMinSpan,
    sparklinePath,
    sparklineRange,
  } from "../lib/sparkline";
  import type {
    AutomationCallFailure,
    AutomationStatus,
    Device,
    DeviceCapabilities,
    DeviceStateValue,
    EstopStatus,
    FunctionArgSpec,
    FunctionSpec,
    OperatorAction,
    ParameterDefinition,
    ProjectDoc,
    ProviderHealth,
    RuntimeApiStatus,
    RuntimeStatus,
    StartupSafeStateStatus,
    StopChainStatus,
    TypedValue,
    UnknownRecord,
    WorkbenchConfig,
  } from "../lib/contracts";
  import { isImportedDoc } from "../lib/contracts";
  import type { MachineLineTarget } from "../lib/operate-contracts";
  import {
    activeVariant,
    launchVariantMismatch,
    variantRelpath,
    type SavedLaunch,
  } from "../lib/canonical";
  import {
    applyCallFailedEvent,
    argAllowedValues,
    callErrorText,
    callFailureLines,
    checkAllowedValue,
    coerceParameterValue,
    deriveOperateAvailability,
    DISPATCHABLE_COVERAGE_SINCE,
    extractAutomationStatus,
    extractAutomationTree,
    extractCapabilities,
    extractDeviceStateValues,
    extractDevices,
    extractEstopStatus,
    extractMode,
    extractParameters,
    extractProvidersHealth,
    extractRuntimeStatus,
    extractStartupSafeState,
    extractStopChain,
    CONNECTING_LINE,
    machineLine,
    modeTargets,
    normalizeParameterType,
    normalizeProviderHealthQuality,
    operatorReadings,
    operatorRun,
    operatorSettingsLines,
    signalDevice,
    applicableRequirements,
    nothingSwitchedOn,
    unmetStartRequirements,
    renderBtOutline,
    runStartRefusal,
    summarizeEstopResponse,
    summarizeRuntimeHealth,
    summarizeStartupSafeState,
    summarizeStream,
    versionBelow,
    watchdogTrippedDevices,
    watchdogTripStaleNotes,
    startupFailuresUntripped,
    startupFailedOnConfig,
  } from "../lib/operate-contracts";
  import {
    appendEventTrace,
    buildTraceEvent,
    createOperateEventStreamManager,
    formatValue,
    removeDevice,
  } from "../lib/operate-events";
  import {
    describeWorkbenchChange,
    noteWorkbenchInstance,
    type WorkbenchChange,
  } from "../lib/workbench-instance";

  let {
    projectName,
    system = null,
    runtimeStatus,
    editingVariant = "",
    saved = null,
    onNavigate = undefined,
  }: {
    projectName: string | null;
    system?: ProjectDoc | null;
    runtimeStatus: RuntimeStatus | null;
    /** The variant open in Compose, for the mismatch banner. */
    editingVariant?: string;
    /** Opens a workbench route, e.g. the running project's Operate view. */
    onNavigate?: (path: string) => void;
    /** The saved project's launch state, shared with Commission. */
    saved?: SavedLaunch | null;
  } = $props();

  function inputTarget(event: Event): HTMLInputElement {
    return event.currentTarget as HTMLInputElement;
  }

  function selectTarget(event: Event): HTMLSelectElement {
    return event.currentTarget as HTMLSelectElement;
  }

  const running = $derived(Boolean(runtimeStatus?.running));
  const runningProject = $derived(
    typeof runtimeStatus?.active_project === "string" ? runtimeStatus.active_project : null,
  );
  const available = $derived(running && runningProject === projectName);
  // Where an operator declares the safe state (#346): the dev-launch copy is
  // the project's own variant file; an installed target keeps its own config,
  // which a redeploy does not overwrite.
  // The file of the variant Launch runs, from the saved project (#339).
  // The project's own variant mapping names the file; an imported project's
  // need not follow the authored naming (wb#564).
  const safeStateFile = $derived.by(() => {
    const variant = saved?.launch ?? activeVariant(system);
    return system?.profile?.runtime_profiles?.[variant] ?? variantRelpath(variant);
  });
  // Against the SAVED launch variant, as Commission does: Launch reads disk.
  const variantMismatch = $derived(
    launchVariantMismatch(system, editingVariant, saved?.launch ?? activeVariant(system)),
  );

  // ── Operate state ─────────────────────────────────────────────────────────
  let mode = $state<string>("--");
  let modeBadgeClass = $state<string>("unknown");
  let modeSelectorValue = $state<string>("");
  let modeSelectorDirty = $state<boolean>(false);
  let modeFeedback = $state<string>("");
  let modeFeedbackClass = $state<string>("field-note");
  let setModeRunning = $state<boolean>(false);
  // The runtime's reason when it has no mode to set: GET /v0/mode answers
  // UNAVAILABLE without the automation layer, while /v0/runtime/status still
  // reports the mode (wb#582).
  let modeFixedReason = $state<string>("");

  // ── E-stop state (wb#236) ───────────────────────────────────────────────────
  let estop = $state<EstopStatus | null>(null);
  // Bumped when a stop or clear reply sets the latch. A status reply whose
  // request left before then describes the runtime before that POST, so it
  // never overwrites what the reply reported (wb#614).
  let estopEpoch = 0;
  // Bumped by each mode_change event, and by a mode this page set. A /v0/mode
  // reply whose request left before then reports the mode before that change,
  // so it never overwrites what the event or the set said (wb#818).
  let modeEpoch = 0;
  // Whether a status poll has settled yet: until it has, the stop card says it is
  // loading rather than that the runtime has not reported its safe state.
  let statusSettled = $state<boolean>(false);
  // Why the runtime refused the status poll, when it did: the proxy names the
  // command that gives the workbench a token (#722).
  let statusRefusal = $state<string>("");
  // Whether /v0/devices has answered once: until then the list is loading,
  // not empty (#568).
  let devicesSettled = $state<boolean>(false);
  let startupSafeState = $state<StartupSafeStateStatus | null>(null);
  // The observed emergency stop; null when the project configures none (wb#631).
  let stopChain = $state<StopChainStatus | null>(null);
  let estopRunning = $state<boolean>(false);
  let clearRunning = $state<boolean>(false);
  let clearArmed = $state<boolean>(false);
  let estopFeedback = $state<string>("");
  let estopFeedbackClass = $state<string>("field-note");
  // The running project a stop's result belongs to, so the advisory never
  // shows one project's result under another's name (#264).
  let estopFeedbackFor = $state<string | null>(null);
  // Whether this page's clear released the latch, and no latch has engaged
  // since. The note it gives is read from the mode as it is now, not as it was
  // at the clear (#725). Per the runtime's CallRouter, MANUAL and FAULT take
  // manual calls and AUTO runs the automation; IDLE blocks control calls, and
  // while the mode is unknown ("--", UNKNOWN) the note says nothing about them.
  // FAULT keeps the automation stopped, and AUTO is reachable from it only
  // through MANUAL.
  let latchClearedHere = $state<boolean>(false);
  const clearNote = $derived(
    !latchClearedHere
      ? ""
      : mode === "FAULT"
        ? "Latch cleared. Manual calls are accepted. The runtime is in FAULT, so the automation stays stopped: AUTO is reachable only through MANUAL."
        : mode === "MANUAL" || mode === "AUTO"
          ? "Latch cleared. Actuation re-enabled."
          : "Latch cleared.",
  );

  let providerHealth = $state<ProviderHealth[]>([]);
  // Devices whose command watchdog tripped, and the one being cleared (wb#572).
  // Each step of the clear is the operator's click; nothing runs on its own.
  const trippedKeys = $derived(watchdogTrippedDevices(providerHealth));
  // A trip from an old cached reading still counts, labelled with its age (wb#809).
  const tripStaleNotes = $derived(watchdogTripStaleNotes(providerHealth));
  let tripKey = $state<string>("");
  let tripCleared = $state<boolean>(false);
  // Each profile step after the clear, by index: done or skipped (wb#750).
  let tripSteps = $state<Record<number, "done" | "skipped">>({});
  // The release and the brakes take two clicks, as the stop card's clear does.
  // "release", or the index of a confirm step waiting for its second click.
  let tripArmed = $state<"" | "release" | number>("");
  let tripRunning = $state<boolean>(false);
  let tripError = $state<{ step: number; text: string } | null>(null);
  let devices = $state<Device[]>([]);
  let selectedKey = $state<string>("");
  let deviceStates = $state<Record<string, DeviceStateValue[]>>({});
  let capabilities = $state<Record<string, DeviceCapabilities>>({});
  // device_removed events seen per key, so a reply in flight across one is
  // dropped (wb#516). Not rendered, so not state.
  const deviceRemovals: Record<string, number> = {};
  let runtimeStatusData = $state<RuntimeApiStatus | null>(null);
  // The operator panel's line on what the machine is doing (wb#727).
  // Until the first status settles, it is connecting, not down (wb#754).
  const machine = $derived(
    statusSettled
      ? machineLine(runtimeStatusData, estop, stopChain, trippedKeys, providerHealth)
      : CONNECTING_LINE,
  );
  // Where each machine-line link scrolls to; none is in a collapsed section.
  const MACHINE_LINE_SECTIONS: Record<MachineLineTarget, string> = {
    mode: "mode-section",
    "watchdog-trips": "watchdog-trips",
    "provider-health": "provider-health",
    "runtime-status": "runtime-status",
  };

  function goToSection(target: MachineLineTarget) {
    const section = document.querySelector<HTMLElement>(
      `[data-testid="${MACHINE_LINE_SECTIONS[target]}"]`,
    );
    if (!section) return;
    // Land below the sticky stop row, measured now: it wraps and grows when
    // latched (wb#745).
    const stop = document.querySelector(".operate-estop-section");
    section.style.scrollMarginTop = `${(stop?.getBoundingClientRect().height ?? 0) + 8}px`;
    section.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  // The profile's operator block (wb#728): absent, the panel shows neither part.
  const operator = $derived(system?.profile?.operator);
  const readings = $derived(operatorReadings(operator, deviceStates, !statusSettled));
  // Each declared reading's last ten minutes, by signal (wb#747): a point
  // when the reading's own timestamp moves, null while it is not OK. Empty
  // on load, with no backfill.
  let readingHistory = $state<Record<string, Sample[]>>({});
  let readingStamps: Record<string, string> = {};
  $effect(() => {
    const samples = readingSamples(operator, deviceStates);
    untrack(() => {
      const next = { ...readingHistory };
      let moved = false;
      for (const s of samples) {
        if (readingStamps[s.signal] === s.stamp) continue;
        readingStamps[s.signal] = s.stamp;
        next[s.signal] = pushSample(next[s.signal] ?? [], { t: Date.now(), v: s.value });
        moved = true;
      }
      if (moved) readingHistory = next;
    });
  });
  // operator.run, or its deprecated alias operator.experiment (anolis#696).
  const run = $derived(operatorRun(operator));
  // What `uncovered_actuating_functions` means depends on the runtime
  // version; see DISPATCHABLE_COVERAGE_SINCE. Only a version that parses and is
  // older takes the older meaning: one that cannot be read keeps the warning
  // (wb#831). A runtime that reports mixed, or a kind this build does not know,
  // is newer than that whatever its version string reads as (wb#816).
  const dispatchableCoverage = $derived(
    !versionBelow(runtimeStatusData?.version, DISPATCHABLE_COVERAGE_SINCE) ||
      estop?.software_safe_state === "mixed" ||
      estop?.software_safe_state === "unknown",
  );
  const faultUncovered = $derived(runtimeStatusData?.fault_uncovered_functions ?? []);
  let parameters = $state<ParameterDefinition[]>([]);
  let automationStatus = $state<AutomationStatus | null>(null);
  // Transient automation fault surfaced from an SSE event (a fault is an event,
  // not an execution_status; the next status poll reflects the engine's truth).
  let automationFault = $state<{ message: string; timestamp_ms: number } | null>(null);
  // From status on each poll, and from automation_call_failed between polls.
  let callFailures = $state<AutomationCallFailure[]>([]);
  const failingCalls = $derived(callFailureLines(callFailures));
  let behaviorTree = $state<string>("");
  // `seq` keys the trace's rows: timestamp_ms comes from the runtime, and
  // events from one poll share it.
  let eventTrace = $state<
    Array<{ type: string; timestamp_ms: number; details: string; seq: number }>
  >([]);
  let traceSeq = 0;

  let streamStatus = $state<{
    state: string;
    attempts: number;
    delay_ms?: number;
    idle_ms?: number;
  }>({
    state: "disconnected",
    attempts: 0,
  });
  let streamManager: ReturnType<typeof createOperateEventStreamManager> | null = null;

  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let workbenchConfig = $state<WorkbenchConfig | null>(null);

  const telemetryUrl = $derived(() => {
    const fromConfig = workbenchConfig?.telemetry_url;
    if (typeof fromConfig === "string" && fromConfig.trim())
      return fromConfig.trim().replace(/\/$/, "");
    const fromGlobal = window.__ANOLIS_COMPOSER__?.telemetryUrl;
    if (typeof fromGlobal === "string" && fromGlobal.trim())
      return fromGlobal.trim().replace(/\/$/, "");
    return "";
  });
  const EVENT_TRACE_LIMIT = 100;

  // ── Availability: react to prop changes ───────────────────────────────────
  $effect(() => {
    if (available) {
      startOperate();
    } else {
      stopOperate();
    }
  });

  // The advisory's stop label depends on whether /v0 goes to an override.
  void loadWorkbenchConfig();

  // On another project's page the Operate poll is off, so read the running
  // runtime's latch on the same 5 s cadence while the page shows it (wb#553).
  // A reply that lands after the page moved on writes nothing, as in #551.
  let otherLatchTimer: ReturnType<typeof setInterval> | null = null;
  $effect(() => {
    if (available || !running || !runningProject) return;
    const target = runningProject;
    estop = null;
    const read = (): void => {
      const epoch = estopEpoch;
      void fetchJson<UnknownRecord>("/v0/runtime/status")
        .then((p) => {
          if (otherLatchTimer === timer && runningProject === target && epoch === estopEpoch)
            estop = extractEstopStatus(p);
        })
        .catch(() => {});
    };
    const timer = setInterval(read, 5000);
    otherLatchTimer = timer;
    read();
    return () => {
      clearInterval(timer);
      if (otherLatchTimer === timer) otherLatchTimer = null;
    };
  });

  // The "confirm clear" arm is scoped to a single latched episode: any time the
  // latch is not engaged (cleared here, by another client, or before a fresh
  // e-stop), disarm so a new latch can never reappear already in the confirm
  // state and be released by a single click (wb#236 two-step safety).
  $effect(() => {
    if (!estop?.latched) clearArmed = false;
  });

  // A latch engaged after this page's clear, by a stop from anywhere, ends
  // that clear's note for good (#725).
  $effect(() => {
    if (estop?.latched) latchClearedHere = false;
  });

  onDestroy(() => stopOperate());

  // ── Core activate/deactivate ──────────────────────────────────────────────
  function startOperate(): void {
    if (pollTimer !== null) return; // already running
    void loadWorkbenchConfig();
    void refreshOperate();
    pollTimer = setInterval(() => void refreshOperate(), 5000);
    ensureEventStream();
  }

  function stopOperate(): void {
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    closeEventStream();
    clearOperateData();
  }

  function clearOperateData(): void {
    statusSettled = false;
    devicesSettled = false;
    devices = [];
    selectedKey = "";
    deviceStates = {};
    capabilities = {};
    parameters = [];
    runtimeStatusData = null;
    automationStatus = null;
    automationFault = null;
    callFailures = [];
    behaviorTree = "";
    modeSelectorDirty = false;
    modeFixedReason = "";
    streamStatus = { state: "disconnected", attempts: 0 };
    mode = "--";
    modeBadgeClass = "unknown";
    estop = null;
    startupSafeState = null;
    stopChain = null;
    estopFeedback = "";
    estopFeedbackClass = "field-note";
    latchClearedHere = false;
    clearArmed = false;
    providerHealth = [];
    eventTrace = [];
    readingHistory = {};
    readingStamps = {};
  }

  async function loadWorkbenchConfig(): Promise<void> {
    try {
      const config = await fetchJson<WorkbenchConfig>("/api/config");
      workbenchConfig = config;
      const next = { ...(window.__ANOLIS_COMPOSER__ ?? {}) };
      if (typeof config.telemetry_url === "string" && config.telemetry_url.trim()) {
        next.telemetryUrl = config.telemetry_url.trim().replace(/\/$/, "");
      }
      window.__ANOLIS_COMPOSER__ = next;
    } catch {
      // non-fatal; leave telemetry panel in unavailable state when not configured
    }
  }

  // ── Poll ──────────────────────────────────────────────────────────────────
  async function refreshOperate(): Promise<void> {
    if (!projectName) return;
    let status: RuntimeStatus;
    try {
      status = await fetchJson<RuntimeStatus>("/api/status");
    } catch {
      mode = "--";
      modeBadgeClass = "unknown";
      return;
    }
    const newer = noteWorkbenchInstance(status);
    if (newer !== null) staleWorkbench = newer;
    // Operate stopped (or unmounted) while this poll was in flight: opening the
    // event stream now would leave one that nothing closes (wb#551).
    if (pollTimer === null) return;
    const avail = deriveOperateAvailability(status, projectName);
    if (!avail.available) {
      mode = "--";
      modeBadgeClass = "unknown";
      clearOperateData();
      return;
    }

    ensureEventStream();

    const epoch = estopEpoch;
    const modeAt = modeEpoch;
    const paramsSeq = ++paramsReadSeq;
    const [modeRes, phRes, devRes, rtRes, parRes, asRes, atRes] = await Promise.allSettled([
      fetchJson<UnknownRecord>("/v0/mode"),
      fetchJson<UnknownRecord>("/v0/providers/health"),
      fetchJson<UnknownRecord>("/v0/devices"),
      fetchJson<UnknownRecord>("/v0/runtime/status"),
      fetchJson<UnknownRecord>("/v0/parameters"),
      fetchJson<UnknownRecord>("/v0/automation/status"),
      fetchJson<UnknownRecord>("/v0/automation/tree"),
    ]);

    if (modeAt !== modeEpoch) {
      // A mode_change landed while this poll was in flight; it is newer.
    } else if (modeRes.status === "fulfilled") applyMode(modeRes.value);
    else
      applyModeFailure(
        modeRes.reason,
        rtRes.status === "fulfilled" ? extractRuntimeStatus(rtRes.value).mode : null,
      );

    providerHealth = phRes.status === "fulfilled" ? extractProvidersHealth(phRes.value) : [];

    devicesSettled = true;
    if (devRes.status === "fulfilled") {
      devices = extractDevices(devRes.value);
      if (devices.length && !selectedKey) {
        selectedKey = `${devices[0].provider_id}/${devices[0].device_id}`;
      }
      await ensureSelectedDeviceLoaded();
    } else {
      devices = [];
    }
    await loadReadingDevices();

    runtimeStatusData = rtRes.status === "fulfilled" ? extractRuntimeStatus(rtRes.value) : null;
    noteRestart(runtimeStatusData);
    statusRefusal =
      rtRes.status === "rejected" &&
      rtRes.reason instanceof ApiResponseError &&
      rtRes.reason.status === 401
        ? rtRes.reason.message
        : "";
    // Keep the last-known estop state on a transient status-poll failure so the
    // safety control never disappears mid-session (wb#236), and the state a
    // stop or clear reply reported since this poll left (wb#614).
    if (rtRes.status === "fulfilled" && epoch === estopEpoch)
      estop = extractEstopStatus(rtRes.value);
    statusSettled = true;
    startupSafeState =
      rtRes.status === "fulfilled" ? extractStartupSafeState(rtRes.value) : startupSafeState;
    stopChain = rtRes.status === "fulfilled" ? extractStopChain(rtRes.value) : stopChain;
    applyParameters(
      paramsSeq,
      parRes.status === "fulfilled" ? extractParameters(parRes.value) : [],
    );
    automationStatus = asRes.status === "fulfilled" ? extractAutomationStatus(asRes.value) : null;
    callFailures = automationStatus?.call_failures ?? [];
    behaviorTree = atRes.status === "fulfilled" ? extractAutomationTree(atRes.value) : "";
  }

  // A poll reads the parameters, then waits on other requests before showing
  // them; a Save in between refreshes with newer values. Each read is numbered
  // when it starts, and a reply older than the one shown is dropped (wb#767).
  let paramsReadSeq = 0;
  let paramsShownSeq = 0;
  function applyParameters(seq: number, value: ParameterDefinition[]): void {
    if (seq < paramsShownSeq) return;
    paramsShownSeq = seq;
    parameters = value;
  }

  async function refreshParametersOnly(): Promise<void> {
    const seq = ++paramsReadSeq;
    try {
      const p = await fetchJson<UnknownRecord>("/v0/parameters");
      applyParameters(seq, extractParameters(p));
    } catch {
      /* best-effort */
    }
  }

  async function refreshModeOnly(): Promise<void> {
    const modeAt = modeEpoch;
    try {
      const payload = await fetchJson<UnknownRecord>("/v0/mode");
      if (modeAt === modeEpoch) applyMode(payload);
    } catch (err) {
      if (modeAt === modeEpoch) applyModeFailure(err, runtimeStatusData?.mode ?? null);
    }
  }

  function applyMode(payload: UnknownRecord): void {
    const m = extractMode(payload) ?? "UNKNOWN";
    mode = m;
    modeBadgeClass = "ok";
    modeFixedReason = "";
    if (!modeSelectorDirty) modeSelectorValue = m;
  }

  function applyModeFailure(err: unknown, statusMode: string | null): void {
    const code =
      err instanceof ApiResponseError
        ? (err.payload as { status?: { code?: unknown } } | null)?.status?.code
        : undefined;
    modeFixedReason = code === "UNAVAILABLE" && err instanceof Error ? err.message : "";
    if (statusMode && statusMode !== "UNKNOWN") {
      mode = statusMode;
      modeBadgeClass = "ok";
    } else {
      mode = "UNKNOWN";
      modeBadgeClass = "unavailable";
    }
  }

  // ── Device detail ─────────────────────────────────────────────────────────
  async function ensureSelectedDeviceLoaded(): Promise<void> {
    if (!selectedKey || !devices.length) return;
    const dev = getSelectedDevice();
    if (!dev) return;
    // File each reply under the device it was requested for: the selection can
    // change while these requests are in flight (wb#552).
    const key = selectedKey;
    // A reply whose request left before a device_removed for this key is about
    // the removed device: filing it would undo the removal (wb#516).
    const removal = deviceRemovals[key] ?? 0;
    const stale = () => (deviceRemovals[key] ?? 0) !== removal;
    let values: DeviceStateValue[];
    try {
      const vp = await fetchJson<UnknownRecord>(
        `/v0/state/${encodeURIComponent(dev.provider_id)}/${encodeURIComponent(dev.device_id)}`,
      );
      values = extractDeviceStateValues(vp);
    } catch {
      values = [];
    }
    if (stale()) return;
    deviceStates = { ...deviceStates, [key]: values };
    if (!capabilities[key]) {
      let caps: DeviceCapabilities;
      try {
        const cp = await fetchJson<UnknownRecord>(
          `/v0/devices/${encodeURIComponent(dev.provider_id)}/${encodeURIComponent(dev.device_id)}/capabilities`,
        );
        caps = extractCapabilities(cp);
      } catch {
        caps = { functions: [], signals: [] };
      }
      if (stale()) return;
      capabilities = { ...capabilities, [key]: caps };
    }
  }

  // The devices the operator panel's readings name (wb#728), other than the
  // selected one, which ensureSelectedDeviceLoaded has just read.
  async function loadReadingDevices(): Promise<void> {
    await loadDeviceStates(
      (operator?.readings ?? [])
        .map((r) => signalDevice(r.signal))
        .filter((k) => k !== selectedKey),
    );
  }

  /** Reads each device's state into deviceStates; a failed read files none. */
  async function loadDeviceStates(deviceKeys: string[]): Promise<void> {
    const keys = deviceKeys.filter((key, i, all) => all.indexOf(key) === i);
    await Promise.all(
      keys.map(async (key) => {
        const removal = deviceRemovals[key] ?? 0;
        const [providerId, deviceId] = key.split("/");
        let values: DeviceStateValue[] | null;
        try {
          values = extractDeviceStateValues(
            await fetchJson<UnknownRecord>(
              `/v0/state/${encodeURIComponent(providerId)}/${encodeURIComponent(deviceId)}`,
            ),
          );
        } catch {
          values = null;
        }
        if ((deviceRemovals[key] ?? 0) !== removal) return;
        const next = { ...deviceStates };
        if (values) next[key] = values;
        else delete next[key];
        deviceStates = next;
      }),
    );
  }

  function getSelectedDevice(): Device | null {
    if (!selectedKey) return null;
    return devices.find((d) => `${d.provider_id}/${d.device_id}` === selectedKey) ?? null;
  }

  async function selectDevice(key: string): Promise<void> {
    selectedKey = key;
    await ensureSelectedDeviceLoaded();
  }

  // ── Mode set ──────────────────────────────────────────────────────────────
  async function setMode(): Promise<void> {
    if (!modeSelectorValue) return;
    setModeRunning = true;
    modeFeedback = "";
    modeFeedbackClass = "field-note";
    try {
      await fetchJson<UnknownRecord>("/v0/mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: modeSelectorValue }),
      });
      modeSelectorDirty = false;
      modeFeedback = "";
      // A poll that left before this set reports the mode before it, and
      // must not write it back while the event stream is down.
      modeEpoch += 1;
      await refreshModeOnly();
    } catch (err) {
      modeFeedback = `Failed to set mode: ${err instanceof Error ? err.message : String(err)}`;
      modeFeedbackClass = "field-error";
    } finally {
      setModeRunning = false;
    }
  }

  // ── Software e-stop (wb#236): thin trigger over POST /v0/estop ──────────────
  async function refreshEstopOnly(): Promise<void> {
    const epoch = estopEpoch;
    try {
      const p = await fetchJson<UnknownRecord>("/v0/runtime/status");
      if (epoch === estopEpoch) estop = extractEstopStatus(p);
      // No stop or clear reply reports the stop chain, so no epoch applies.
      stopChain = extractStopChain(p);
    } catch {
      // Best-effort; the 5s status poll corrects the display shortly.
    }
  }

  async function triggerEstop(): Promise<void> {
    estopRunning = true;
    // The runtime latches before it answers, so a clear's note must not stand
    // beside a stop in flight (#725).
    latchClearedHere = false;
    estopFeedback = "";
    estopFeedbackClass = "field-note";
    estopFeedbackFor = runningProject;
    try {
      const res = await fetchJson<UnknownRecord>("/v0/estop", { method: "POST" });
      const summary = summarizeEstopResponse(res);
      estopFeedback = summary.text;
      estopFeedbackClass = summary.ok ? "field-note" : "field-error";
      // Show the latch the reply reports now; the status read after it only
      // fills in the latch time (wb#553).
      if (res.latched === true) {
        estopEpoch += 1;
        estop = estop
          ? { ...estop, latched: true }
          : extractEstopStatus({
              estop: {
                latched: true,
                software_safe_state: res.software_safe_state,
                latched_at_epoch_ms: null,
              },
            });
      }
      estopRunning = false;
      void refreshEstopOnly();
    } catch (err) {
      estopFeedback = `Failed to engage software stop: ${err instanceof Error ? err.message : String(err)}. If the machine is not safe, use the hardware e-stop now.`;
      estopFeedbackClass = "field-error";
    } finally {
      estopRunning = false;
    }
  }

  async function clearEstop(): Promise<void> {
    // First click arms; second click actually clears (re-enables actuation).
    if (!clearArmed) {
      clearArmed = true;
      return;
    }
    clearRunning = true;
    estopFeedback = "";
    estopFeedbackClass = "field-note";
    try {
      const res = await fetchJson<UnknownRecord>("/v0/estop/clear", { method: "POST" });
      // Only claim success if the response confirms the latch actually released.
      if (res && (res as UnknownRecord).latched === true) {
        estopFeedback = "Clear requested, but the runtime still reports the latch engaged.";
        estopFeedbackClass = "field-error";
      } else {
        latchClearedHere = true;
        estopEpoch += 1;
        if (estop) estop = { ...estop, latched: false, latched_at_epoch_ms: null };
      }
      clearRunning = false;
      clearArmed = false;
      void refreshEstopOnly();
    } catch (err) {
      estopFeedback = `Failed to clear latch: ${err instanceof Error ? err.message : String(err)}`;
      estopFeedbackClass = "field-error";
    } finally {
      clearRunning = false;
      clearArmed = false;
    }
  }

  // ── Guided watchdog-trip clear (wb#572) ─────────────────────────────────────
  const tripCaps = $derived(tripKey ? capabilities[tripKey] : undefined);
  const tripClearFn = $derived(
    tripCaps?.functions.find((f) => f.name === "clear_watchdog_trip") ?? null,
  );
  // What follows the clear is the machine profile's (wb#750), not hard-coded.
  const tripRecoverySteps = $derived(
    operator?.trip_recovery?.find((r) => r.device === tripKey)?.after_clear ?? [],
  );
  const tripStepsSettled = $derived(tripRecoverySteps.every((_, i) => tripSteps[i] !== undefined));
  const tripReleased = $derived(estop !== null && !estop.latched);
  const tripManual = $derived(modeFixedReason !== "" || mode === "MANUAL");

  async function openTripClear(key: string): Promise<void> {
    tripKey = key;
    tripCleared = false;
    tripSteps = {};
    tripArmed = "";
    tripError = null;
    if (capabilities[key]) return;
    const [providerId, deviceId] = key.split("/");
    let caps: DeviceCapabilities;
    try {
      caps = extractCapabilities(
        await fetchJson<UnknownRecord>(
          `/v0/devices/${encodeURIComponent(providerId)}/${encodeURIComponent(deviceId)}/capabilities`,
        ),
      );
    } catch {
      caps = { functions: [], signals: [] };
    }
    if (tripKey === key) capabilities = { ...capabilities, [key]: caps };
  }

  function closeTripClear(): void {
    tripKey = "";
    tripArmed = "";
    tripError = null;
  }

  async function releaseForTrip(): Promise<void> {
    if (tripArmed !== "release") {
      tripArmed = "release";
      return;
    }
    tripArmed = "";
    // The stop card's own clear, armed: it checks the reply and reports in the row.
    clearArmed = true;
    await clearEstop();
  }

  async function manualForTrip(): Promise<void> {
    modeSelectorValue = "MANUAL";
    modeSelectorDirty = true;
    await setMode();
  }

  /**
   * POSTs one call for the device being cleared, with the step's arguments
   * typed from the function's spec; false, with the error shown, if refused.
   */
  /**
   * A machine profile may give a bool argument as true, "true" or 1 (the
   * schema allows a boolean, number or string). buildArgsPayload counts only a
   * real true, so convert here; anything else is refused rather than sent as
   * false.
   */
  function profileBool(funcName: string, argName: string, v: boolean | number | string): boolean {
    const text = typeof v === "string" ? v.trim().toLowerCase() : v;
    if (text === true || text === 1 || text === "true") return true;
    if (text === false || text === 0 || text === "false") return false;
    throw new Error(`${funcName}: ${argName} must be true or false, not ${JSON.stringify(v)}`);
  }

  async function callForTrip(
    stepNumber: number,
    func: FunctionSpec,
    named: Record<string, boolean | number | string> = {},
  ): Promise<boolean> {
    const [providerId, deviceId] = tripKey.split("/");
    tripError = null;
    tripRunning = true;
    try {
      const specArgs = func.args ?? [];
      const unknown = Object.keys(named).filter((n) => !specArgs.some((a) => a.name === n));
      if (unknown.length) {
        throw new Error(`${func.name} takes no argument ${unknown.join(", ")}`);
      }
      // buildArgsPayload reads a form's strings; the profile holds typed values.
      const form: Record<string, unknown> = {};
      specArgs.forEach((a, i) => {
        // Own keys only: an unsupplied name such as constructor must not read
        // Object.prototype's (#838).
        const v = Object.hasOwn(named, a.name) ? named[a.name] : undefined;
        if (v === undefined) return;
        form[funcFormField(specArgs, i)] =
          a.type === "bool" ? profileBool(func.name, a.name, v) : String(v);
      });
      await fetchJson<UnknownRecord>("/v0/call", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider_id: providerId,
          device_id: deviceId,
          function_id: func.function_id,
          args: buildArgsPayload(func, form, true),
        }),
      });
      return true;
    } catch (err) {
      tripError = {
        step: stepNumber,
        text: callErrorText(err),
      };
      return false;
    } finally {
      tripRunning = false;
    }
  }

  async function clearTrip(): Promise<void> {
    if (!tripClearFn) return;
    if (await callForTrip(3, tripClearFn)) {
      tripCleared = true;
      void refreshOperate();
    }
  }

  async function runTripStep(index: number): Promise<void> {
    const step = tripRecoverySteps[index];
    const func = tripCaps?.functions.find((f) => f.name === step?.function);
    if (!step || !func) return;
    if (step.confirm && tripArmed !== index) {
      tripArmed = index;
      return;
    }
    tripArmed = "";
    if (await callForTrip(4 + index, func, step.args ?? {})) {
      tripSteps = { ...tripSteps, [index]: "done" };
    }
  }

  // ── Function call ──────────────────────────────────────────────────────────
  let functionFeedback = $state<Record<string, { text: string; cls: string }>>({});

  async function callFunction(
    deviceKey: string,
    func: FunctionSpec,
    formData: Record<string, unknown>,
  ): Promise<void> {
    const fbKey = getFuncFormKey(deviceKey, func);
    const [providerId, deviceId] = deviceKey.split("/");
    functionFeedback = { ...functionFeedback, [fbKey]: { text: "Executing...", cls: "" } };
    try {
      const argsPayload = buildArgsPayload(func, formData);
      await fetchJson<UnknownRecord>("/v0/call", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider_id: providerId,
          device_id: deviceId,
          function_id: func.function_id,
          args: argsPayload,
        }),
      });
      // The result stays beside its form until the next call (#580).
      functionFeedback = {
        ...functionFeedback,
        [fbKey]: { text: `Accepted at ${new Date().toLocaleTimeString()}`, cls: "success" },
      };
    } catch (err) {
      functionFeedback = {
        ...functionFeedback,
        [fbKey]: {
          text: callErrorText(err),
          cls: "error",
        },
      };
    }
  }

  /**
   * What a select or text field shows: a value kept from another type, such as
   * a bool from when this argument was one, is unset, as buildArgsPayload
   * treats it, so a field never shows a value the call will not send.
   */
  function textFieldValue(v: unknown): string {
    return typeof v === "string" ? v : "";
  }

  /**
   * `fromProfile`: the values are a profile step's, not a form's. A bool the
   * step leaves out is then missing, as any other argument is, rather than the
   * unticked checkbox's false (wb#937).
   */
  function buildArgsPayload(
    func: FunctionSpec,
    formData: Record<string, unknown>,
    fromProfile = false,
  ): Record<string, TypedValue> {
    const INT64_MIN = -9223372036854775808n;
    const INT64_MAX = 9223372036854775807n;
    const JS_SAFE_MAX = BigInt(Number.MAX_SAFE_INTEGER);
    // No prototype, so an argument named __proto__ is an own key like any other
    // and reaches the call body (#838).
    const args: Record<string, TypedValue> = Object.create(null);
    const specArgs = func.args ?? [];
    for (const [i, argDef] of specArgs.entries()) {
      const argType = argDef.type || "string";
      const raw = formData[funcFormField(specArgs, i)];
      if (argType === "bool") {
        if (fromProfile && typeof raw !== "boolean") {
          if (argDef.required !== false)
            throw new Error(`Missing required argument: ${argDef.name}`);
          continue;
        }
        // Only a real boolean counts: a value kept from another type, such as
        // the text "false" from when this arg was a string, is unset (#840).
        args[argDef.name] = { type: "bool", bool: raw === true };
        continue;
      }
      const value = typeof raw === "string" ? raw.trim() : "";
      if (value === "") {
        if (argDef.required !== false) throw new Error(`Missing required argument: ${argDef.name}`);
        continue;
      }
      if (argType === "double") {
        const n = Number(value);
        if (isNaN(n)) throw new Error(`Invalid double: ${argDef.name}`);
        args[argDef.name] = { type: "double", double: n };
        continue;
      }
      if (argType === "int64") {
        let n: bigint;
        try {
          n = BigInt(value);
        } catch {
          throw new Error(`Invalid int64: ${argDef.name}`);
        }
        if (n < INT64_MIN || n > INT64_MAX) throw new Error(`Out-of-range int64: ${argDef.name}`);
        if (n > JS_SAFE_MAX || n < -JS_SAFE_MAX) {
          throw new Error(`int64 out of browser-safe range: ${argDef.name}`);
        }
        args[argDef.name] = { type: "int64", int64: Number(n) };
        continue;
      }
      if (argType === "uint64") {
        const UINT64_MAX = 18446744073709551615n;
        let n: bigint;
        try {
          n = BigInt(value);
        } catch {
          throw new Error(`Invalid uint64: ${argDef.name}`);
        }
        if (n < 0n || n > UINT64_MAX) throw new Error(`Out-of-range uint64: ${argDef.name}`);
        if (n > JS_SAFE_MAX) throw new Error(`uint64 out of browser-safe range: ${argDef.name}`);
        args[argDef.name] = { type: "uint64", uint64: Number(n) };
        continue;
      }
      if (argType === "bytes") {
        args[argDef.name] = { type: "bytes", base64: value };
        continue;
      }
      checkAllowedValue(argDef, value);
      args[argDef.name] = { type: "string", string: value };
    }
    return args;
  }

  // ── Parameter update ──────────────────────────────────────────────────────
  let paramFeedback = $state<Record<string, { text: string; cls: string }>>({});

  async function updateParameter(param: ParameterDefinition, rawValue: unknown): Promise<void> {
    const type = normalizeParameterType(param.type);
    paramFeedback = { ...paramFeedback, [param.name]: { text: "", cls: "" } };
    try {
      const value = coerceParameterValue({
        type,
        rawValue,
        min: param.min,
        max: param.max,
        allowedValues: param.allowed_values,
      });
      await fetchJson<UnknownRecord>("/v0/parameters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: param.name, value }),
      });
      paramFeedback = { ...paramFeedback, [param.name]: { text: "Updated", cls: "success" } };
      setTimeout(() => {
        paramFeedback = { ...paramFeedback, [param.name]: { text: "", cls: "" } };
      }, 2000);
      await refreshParametersOnly();
    } catch (err) {
      paramFeedback = {
        ...paramFeedback,
        [param.name]: {
          text: callErrorText(err),
          cls: "error",
        },
      };
    }
  }

  // ── Operator settings and Start/Stop run (wb#729, anolis#696) ─────────────
  // What the operator has typed per parameter, until the group is saved.
  let settingsDraft = $state<Record<string, string>>({});
  let settingsErrors = $state<Record<string, string>>({});
  let settingsFeedback = $state<Record<string, { text: string; cls: string; title?: string }>>({});
  // Settings reset to the project's defaults on every runtime restart
  // (anolis#681): a falling uptime is a restart, said once until dismissed.
  // Kept across Operate stopping, so a restart from Commission counts too.
  let restartNote = $state<boolean>(false);
  // The workbench restarted or was upgraded after this page loaded (#777);
  // null while it's the one the page loaded from.
  let staleWorkbench = $state<WorkbenchChange | null>(null);
  const STALE_REFUSAL =
    "Refused: the workbench was updated or restarted after this page loaded. Reload this page first.";
  let lastUptime: number | null = null;
  let runBusy = $state<boolean>(false);
  let runFeedback = $state<{ text: string; cls: string } | null>(null);
  let actionBusy = $state<boolean>(false);
  let actionFeedback = $state<{ text: string; cls: string } | null>(null);

  /**
   * An operator.actions button (anolis#697): its counter parameter, read
   * fresh, plus one. A tree reads the increase, for example in
   * RequestedPulseWindow, and only while the automation runs, so a press
   * outside AUTO is refused rather than counted toward a later start.
   */
  async function pressAction(action: OperatorAction): Promise<void> {
    actionFeedback = null;
    if (staleWorkbench !== null) {
      actionFeedback = { text: STALE_REFUSAL, cls: "field-error" };
      return;
    }
    if (mode !== "AUTO") {
      actionFeedback = {
        text: `Refused: ${action.label} runs only in AUTO. Start the run first.`,
        cls: "field-error",
      };
      return;
    }
    actionBusy = true;
    try {
      await refreshParametersOnly();
      // Checked as Start checks its own (anolis#707), after the refresh a
      // `when` reads.
      const require = applicableRequirements(action, parameters);
      if (require.length) {
        await loadDeviceStates(require.map((r) => signalDevice(r.signal)));
        const unmet = unmetStartRequirements(require, deviceStates);
        if (unmet.length) {
          actionFeedback = { text: `Refused: ${unmet.join("; ")}.`, cls: "field-error" };
          return;
        }
      }
      const param = parameters.find((p) => p.name === action.parameter);
      if (!param) {
        actionFeedback = {
          text: `Refused: the runtime does not report ${action.parameter}.`,
          cls: "field-error",
        };
        return;
      }
      if (param.type !== "int64") {
        actionFeedback = {
          text: `Refused: ${action.parameter} is not an int64 counter.`,
          cls: "field-error",
        };
        return;
      }
      await fetchJson<UnknownRecord>("/v0/parameters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: param.name, value: Number(param.value) + 1 }),
      });
      actionFeedback = { text: `${action.label}: requested.`, cls: "field-note" };
      await refreshParametersOnly();
    } catch (err) {
      actionFeedback = { text: `${action.label}: ${callErrorText(err)}`, cls: "field-error" };
    } finally {
      actionBusy = false;
    }
  }

  function noteRestart(status: RuntimeApiStatus | null): void {
    if (!status) return;
    if (lastUptime !== null && status.uptime_seconds < lastUptime) {
      // A new runtime process: a clear made against the last one is not news
      // about this one (#725).
      latchClearedHere = false;
      if (operator?.settings?.length) restartNote = true;
    }
    lastUptime = status.uptime_seconds;
  }

  function settingInput(param: ParameterDefinition): string {
    return settingsDraft[param.name] ?? String(param.value ?? "");
  }

  /** Saves a group's changed values, or none of them if one is out of range. */
  async function saveSettingsGroup(group: { group: string; items: { parameter: string }[] }) {
    const errors: Record<string, string> = {};
    const changes: { name: string; value: number | boolean | string }[] = [];
    for (const item of group.items) {
      const param = parameters.find((p) => p.name === item.parameter);
      const raw = settingsDraft[item.parameter];
      if (!param || raw === undefined) continue;
      try {
        const value = coerceParameterValue({
          type: param.type,
          rawValue: raw,
          min: param.min,
          max: param.max,
          allowedValues: param.allowed_values,
        });
        if (value !== param.value) changes.push({ name: param.name, value });
      } catch (err) {
        errors[param.name] = err instanceof Error ? err.message : String(err);
      }
    }
    const cleared = { ...settingsErrors };
    for (const item of group.items) delete cleared[item.parameter];
    settingsErrors = { ...cleared, ...errors };
    if (Object.keys(errors).length) {
      settingsFeedback = {
        ...settingsFeedback,
        [group.group]: { text: "Not saved: fix the values marked.", cls: "field-error" },
      };
      return;
    }
    for (const change of changes) {
      try {
        await fetchJson<UnknownRecord>("/v0/parameters", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(change),
        });
      } catch (err) {
        settingsFeedback = {
          ...settingsFeedback,
          [group.group]: { text: `${change.name}: ${callErrorText(err)}`, cls: "field-error" },
        };
        await refreshParametersOnly();
        return;
      }
    }
    // Refresh before dropping the drafts, or a ticked box shows the old
    // value until the refresh lands (wb#745).
    await refreshParametersOnly();
    const drafts = { ...settingsDraft };
    for (const item of group.items) delete drafts[item.parameter];
    settingsDraft = drafts;
    settingsFeedback = {
      ...settingsFeedback,
      [group.group]:
        mode === "AUTO"
          ? {
              text: "Applied",
              cls: "field-note",
              title: "The automation is running and uses the new values now.",
            }
          : {
              text: "Saved",
              cls: "field-note",
              title:
                "Saved in the runtime. The settings take effect when the automation runs (AUTO).",
            },
    };
  }

  async function postMode(target: string): Promise<void> {
    await fetchJson<UnknownRecord>("/v0/mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: target }),
    });
  }

  /**
   * The open run in the runtime's journal (anolis#696): its id, null with
   * none open, or undefined when the runtime has no journal (503: no
   * runtime.data_dir). Only the newest run can be open.
   */
  async function openRunId(): Promise<string | null | undefined> {
    try {
      const body = await fetchJson<UnknownRecord>("/v0/runs?limit=1");
      const newest = (Array.isArray(body.runs) ? body.runs : [])[0] as UnknownRecord | undefined;
      return newest?.state === "open" && typeof newest.run_id === "string" ? newest.run_id : null;
    } catch (err) {
      if (err instanceof ApiResponseError && err.status === 503) return undefined;
      throw err;
    }
  }

  /**
   * Runs run.start or run.stop: the parameters, then the mode, by way of
   * MANUAL where the runtime does not allow the move directly. Start opens a
   * run in the journal first, so the run records the settings it started
   * with and every change after; Stop closes the open run last.
   */
  async function runStartStop(kind: "start" | "stop"): Promise<void> {
    const start = run?.start;
    const stop = run?.stop;
    const step = kind === "start" ? start : stop;
    if (!step) return;
    runFeedback = null;
    // Stopping always works from any page; starting needs the current code.
    if (kind === "start" && staleWorkbench !== null) {
      runFeedback = { text: STALE_REFUSAL, cls: "field-error" };
      return;
    }
    if (kind === "start" && !statusSettled) {
      // Not "not answering": the first status has not arrived yet (wb#754).
      runFeedback = {
        text: "Refused: still connecting to the runtime. Start again in a moment.",
        cls: "field-error",
      };
      return;
    }
    if (kind === "start") {
      const refusal = runStartRefusal(
        runtimeStatusData,
        estop,
        stopChain,
        trippedKeys,
        providerHealth,
        automationFault?.message ?? "",
      );
      if (refusal) {
        runFeedback = { text: refusal, cls: "field-error" };
        return;
      }
      // Start runs the groups the operator switched on, and leaves the
      // switches as they are (anolis#701).
      if (nothingSwitchedOn(start, parameters)) {
        runFeedback = {
          text: "Refused: nothing is switched on. Tick On for at least one group.",
          cls: "field-error",
        };
        return;
      }
      // The profile's own conditions (anolis#686), on signals read now, not
      // up to a poll old.
      const require = applicableRequirements(start, parameters);
      if (require.length) {
        await loadDeviceStates(require.map((r) => signalDevice(r.signal)));
        const unmet = unmetStartRequirements(require, deviceStates);
        if (unmet.length) {
          runFeedback = { text: `Refused: ${unmet.join("; ")}.`, cls: "field-error" };
          return;
        }
      }
    }
    // Stop switches its groups off; Start leaves the switches alone.
    const names = kind === "stop" ? (stop?.disable ?? []) : [];
    const verb = kind === "start" ? "Start" : "Stop";
    runBusy = true;
    let at = "reading the run journal";
    let recorded = "";
    try {
      const openId = await openRunId();
      if (kind === "start" && openId) {
        runFeedback = {
          text: `Refused: run ${openId} is already open. Stop run closes it.`,
          cls: "field-error",
        };
        return;
      }
      if (kind === "start" && openId === null) {
        at = "opening the run";
        const params: Record<string, unknown> = {};
        for (const item of (operator?.settings ?? []).flatMap((g) => g.items)) {
          const param = parameters.find((p) => p.name === item.parameter);
          if (param) params[param.name] = param.value;
        }
        // Every provider, nothing narrower: a scope turns on telemetry-export's
        // seeding, and it also filters the export (wb#771).
        const providerIds = [
          ...new Set((runtimeStatusData?.providers ?? []).map((p) => p.provider_id)),
        ].sort();
        const tagScope = providerIds.length
          ? { tag_scope: { provider_ids: providerIds, device_ids: [], signal_ids: [] } }
          : {};
        const opened = await fetchJson<UnknownRecord>("/v0/runs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ params, ...tagScope }),
        });
        const id = (opened.run as UnknownRecord | undefined)?.run_id;
        recorded = typeof id === "string" ? ` Recorded as run ${id}.` : "";
      }
      for (const name of names) {
        at = `setting ${name}`;
        await fetchJson<UnknownRecord>("/v0/parameters", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, value: kind === "start" }),
        });
      }
      if (mode !== step.mode) {
        if (!(modeTargets(mode) as string[]).includes(step.mode)) {
          at = "setting MANUAL";
          await postMode("MANUAL");
        }
        at = `setting ${step.mode}`;
        await postMode(step.mode);
      }
      if (kind === "stop" && openId) {
        at = `closing run ${openId}`;
        await fetchJson<UnknownRecord>(`/v0/runs/${encodeURIComponent(openId)}/close`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ close_reason: "operator_stop" }),
        });
        recorded = ` Run ${openId} closed.`;
      }
      if (openId === undefined) {
        recorded = " Not recorded: the runtime has no run journal (runtime.data_dir is not set).";
      }
      runFeedback = {
        text: `Run ${kind === "start" ? "started" : "stopped"}: ${step.mode}.${recorded}`,
        cls: "field-note",
      };
    } catch (err) {
      runFeedback = {
        text: `${verb} stopped at ${at}: ${err instanceof Error ? err.message : String(err)}`,
        cls: "field-error",
      };
    } finally {
      runBusy = false;
      void refreshParametersOnly();
      void refreshModeOnly();
    }
  }

  // ── SSE Event stream ──────────────────────────────────────────────────────
  function ensureEventStream(): void {
    if (streamManager) return;
    streamManager = createOperateEventStreamManager({
      url: "/v0/events",
      onEvent: handleSseEvent,
      onConnectionStatus: (s) => {
        const prev = streamStatus.state;
        streamStatus = s;
        if (s.state !== prev) {
          const details =
            s.state === "reconnecting"
              ? `Reconnecting in ${Math.max(1, Math.ceil((s.delay_ms || 0) / 1000))}s`
              : s.state === "stale"
                ? `Stale for ${Math.floor((s.idle_ms || 0) / 1000)}s`
                : s.state === "connected"
                  ? "Connected"
                  : "Disconnected";
          addTraceEvent("stream_status", { timestamp_ms: Date.now() }, details);
        }
      },
      onParseError: (err, et) =>
        addTraceEvent(
          "stream_error",
          { timestamp_ms: Date.now() },
          `${et}: ${err instanceof Error ? err.message : String(err)}`,
        ),
    });
    streamManager.connect();
  }

  function closeEventStream(): void {
    if (streamManager) {
      streamManager.disconnect();
      streamManager = null;
    }
    streamStatus = { state: "disconnected", attempts: 0 };
  }

  function handleSseEvent(eventType: string, payload: UnknownRecord): void {
    if (eventType === "state_update") consumeStateEvent(payload);
    else if (eventType === "quality_change") consumeQualityEvent(payload);
    else if (eventType === "mode_change") consumeModeChangeEvent(payload);
    else if (eventType === "parameter_change") void refreshParametersOnly();
    else if (eventType === "automation_fault") consumeAutomationFaultEvent(payload);
    else if (eventType === "automation_call_failed")
      callFailures = applyCallFailedEvent(callFailures, payload);
    else if (eventType === "device_removed") consumeDeviceRemovedEvent(payload);
    else if (eventType === "stop_chain_change" || eventType === "stop_chain_mismatch")
      void refreshEstopOnly();
    addTraceEvent(eventType, payload);
  }

  function addTraceEvent(
    type: string,
    payload: UnknownRecord,
    detailsOverride: string | null = null,
  ): void {
    const ev = { ...buildTraceEvent(type, payload, Date.now()), seq: ++traceSeq };
    if (detailsOverride) ev.details = detailsOverride;
    const buf = [...eventTrace];
    appendEventTrace(buf, ev, EVENT_TRACE_LIMIT);
    eventTrace = buf;
  }

  function consumeDeviceRemovedEvent(payload: UnknownRecord): void {
    const key = `${payload.provider_id}/${payload.device_id}`;
    deviceRemovals[key] = (deviceRemovals[key] ?? 0) + 1;
    const next = removeDevice({ devices, deviceStates, capabilities, selectedKey }, payload);
    devices = next.devices;
    deviceStates = next.deviceStates;
    capabilities = next.capabilities;
    selectedKey = next.selectedKey;
  }

  function consumeStateEvent(payload: UnknownRecord): void {
    const providerId = typeof payload.provider_id === "string" ? payload.provider_id : "";
    const deviceId = typeof payload.device_id === "string" ? payload.device_id : "";
    const signalId = typeof payload.signal_id === "string" ? payload.signal_id : "";
    if (!providerId || !deviceId || !signalId) return;
    const key = `${providerId}/${deviceId}`;
    const values = [...(deviceStates[key] ?? [])];
    const idx = values.findIndex((e) => e.signal_id === signalId);
    const normalized = {
      ...payload,
      signal_id: signalId,
      timestamp_ms: Number(payload.timestamp_ms) || Number(payload.timestamp_epoch_ms) || 0,
    } as DeviceStateValue;
    if (idx >= 0) values[idx] = normalized;
    else values.push(normalized);
    deviceStates = { ...deviceStates, [key]: values };
  }

  function consumeQualityEvent(payload: UnknownRecord): void {
    const providerId = typeof payload.provider_id === "string" ? payload.provider_id : "";
    const deviceId = typeof payload.device_id === "string" ? payload.device_id : "";
    const signalId = typeof payload.signal_id === "string" ? payload.signal_id : "";
    if (!providerId || !deviceId || !signalId) return;
    const key = `${providerId}/${deviceId}`;
    const values = deviceStates[key];
    if (!values) return;
    const updated = values.map((e) =>
      e.signal_id === signalId ? { ...e, quality: payload.new_quality as string } : e,
    );
    deviceStates = { ...deviceStates, [key]: updated };
  }

  function consumeModeChangeEvent(payload: UnknownRecord): void {
    const m = typeof payload.new_mode === "string" ? payload.new_mode : "UNKNOWN";
    modeEpoch += 1;
    mode = m;
    modeBadgeClass = "ok";
    if (!modeSelectorDirty) modeSelectorValue = m;
  }

  function consumeAutomationFaultEvent(payload: UnknownRecord): void {
    // A fault is an event, not a status. Record it for display but never
    // fabricate an execution_status: the polled /v0/automation/status is the
    // single source of truth for the engine's state.
    const errorText =
      typeof payload.error === "string" && payload.error.trim() !== ""
        ? payload.error
        : "Unknown automation fault";
    automationFault = {
      message: errorText,
      timestamp_ms: Number(payload.timestamp_ms) || Date.now(),
    };
  }

  // ── Formatters ────────────────────────────────────────────────────────────
  function formatAutomationVersion(version: AutomationStatus["automation_version"]): string {
    if (!version || !version.engine_kind) return "none loaded";
    const digest = version.digest ? ` ${version.digest.slice(0, 12)}` : "";
    return `${version.engine_kind}${digest}`;
  }

  /** What a stop-chain `expect` says the device does while the stop is in force. */
  function stopExpectText(expect: string): string {
    if (expect === "power_loss") return "lose power";
    if (expect === "reports_estop") return "report its estop signal true";
    return `behave as declared (${expect || "no expectation sent"})`;
  }

  function formatEpochMs(ms: number | null): string {
    if (ms === null || !Number.isFinite(ms) || ms <= 0) return "--";
    return new Date(ms).toLocaleTimeString();
  }

  function formatBtOutline(tree: string): string {
    if (!tree || !tree.trim()) return "No behavior tree loaded.";
    try {
      const parser = new DOMParser();
      const xmlDoc = parser.parseFromString(tree, "text/xml");
      if (xmlDoc.querySelector("parsererror")) return tree;
      return renderBtOutline(xmlDoc);
    } catch {
      return tree;
    }
  }

  // Function form state keyed by deviceKey:functionId
  let funcFormData = $state<Record<string, Record<string, unknown>>>({});

  // When the software stop latches, clear the forms of actuating functions,
  // so one Execute after the clear cannot resend the last values (#580). The
  // runtime's `actuating` flag decides: it is true unless the category is
  // READ, so CONFIG counts too, which it must, since bread's setpoints are
  // CONFIG. Only a form marked actuating: false keeps its values; a missing
  // flag counts as actuating.
  let wasLatched = false;
  $effect(() => {
    const latched = estop?.latched === true;
    if (latched && !wasLatched) {
      const next = { ...funcFormData };
      for (const [deviceKey, caps] of Object.entries(capabilities)) {
        for (const func of caps.functions ?? []) {
          if (func.actuating !== false) delete next[getFuncFormKey(deviceKey, func)];
        }
      }
      funcFormData = next;
    }
    wasLatched = latched;
  });
  function getFuncFormKey(deviceKey: string, func: FunctionSpec): string {
    // The name as well as the id: a provider rebuild can give an id to a
    // different function, which must not inherit the old one's values (#839).
    return `${deviceKey}:${func.function_id}:${func.name}`;
  }
  function getFuncFormData(deviceKey: string, func: FunctionSpec): Record<string, unknown> {
    return funcFormData[getFuncFormKey(deviceKey, func)] ?? {};
  }
  /**
   * A form holds each value under its arg's name, so a capability reload that
   * reorders, adds or removes args cannot move it to a different arg (#807).
   * Names can collide once trimmed, so the count of earlier rows with the same
   * name gives each row its own value. The prefix keeps a name like
   * `constructor` off Object.prototype.
   */
  function funcFormField(args: FunctionArgSpec[], index: number): string {
    const name = args[index].name;
    const earlier = args.slice(0, index).filter((a) => a.name === name).length;
    return `arg${earlier}_${name}`;
  }
  function setFuncArg(deviceKey: string, func: FunctionSpec, field: string, value: unknown): void {
    const k = getFuncFormKey(deviceKey, func);
    funcFormData = {
      ...funcFormData,
      [k]: { ...(funcFormData[k] ?? {}), [field]: value },
    };
  }

  // Parameter input state
  let paramInputs = $state<Record<string, string>>({});
  function getParamInput(name: string): string {
    return paramInputs[name] ?? "";
  }
  function setParamInput(name: string, value: string): void {
    paramInputs = { ...paramInputs, [name]: value };
  }
</script>

{#snippet safeStateFix()}
  <span class="field-note" data-testid="safe-state-fix">
    {#if isImportedDoc(system) || runtimeStatus?.external}
      <!-- No dev-launch here, and which variant the target installed is not
           known (wb#692). -->
      Declared under <code>safety.safe_state</code> in
      <code>/opt/anolis/config/runtime.yaml</code> on the installed target, which survives redeploys.
    {:else}
      Declared under <code>safety.safe_state</code> in the project's
      <code>{safeStateFile}</code> for dev-launch, or in
      <code>/opt/anolis/config/runtime.yaml</code> on an installed target, which survives redeploys.
    {/if}
  </span>
{/snippet}

<section id="workspace-operate" class="workspace visible">
  <div class="workspace-header">
    <h2>Operate</h2>
  </div>

  {#if variantMismatch}
    <div class="workspace-advisory" data-testid="launch-variant-mismatch">{variantMismatch}</div>
  {/if}

  {#if !available}
    <div class="workspace-advisory">
      {#if running}
        {#if runningProject}
          Runtime is running for "{runningProject}", not this project.
        {:else}
          <!-- Running, but more than one project claims its port and none is
               the installed one, so it is tied to no project (#559). -->
          <span data-testid="untied-runtime">
            A runtime is running on this machine, but more than one project uses its port, so the
            workbench cannot tell which project it runs. Its software stop is below; to operate it,
            give each project its own port.
          </span>
        {/if}
        <!-- The /v0 proxy targets the running project's runtime, so its stop
             stays reachable here (#264). Clearing the latch belongs to that
             project's own Operate view. -->
        <!-- The stop stays offered whatever the latch reads: stopping a latched
             runtime is harmless, and a stale read must never hide it (wb#553). -->
        {#if estop?.latched && runningProject}
          <div class="estop-latched-banner" data-testid="other-project-latch">
            <span class="estop-latched-title">SAFE-STATE ENGAGED: actuation latched</span>
            <span class="estop-latched-meta">
              Latched at {formatEpochMs(estop.latched_at_epoch_ms)} on the runtime running "{runningProject}".
              Clear it from
              <a
                href={`/projects/${encodeURIComponent(runningProject)}/operate`}
                onclick={(e: MouseEvent) => {
                  if (!onNavigate) return;
                  e.preventDefault();
                  onNavigate(`/projects/${encodeURIComponent(runningProject)}/operate`);
                }}
              >
                {runningProject}'s Operate view
              </a>.
            </span>
          </div>
        {/if}
        <div class="estop-row">
          <button type="button" class="btn-estop" disabled={estopRunning} onclick={triggerEstop}>
            {estopRunning
              ? "ENGAGING…"
              : workbenchConfig?.runtime_url_override
                ? "Software stop: configured runtime URL"
                : runningProject
                  ? `Software stop: ${runningProject}`
                  : "Software stop: the running runtime"}
          </button>
        </div>
        <div class="estop-disclaimer">
          Not an emergency stop. For any physical hazard use the hardware emergency stop.
        </div>
        {#if estopFeedback && estopFeedbackFor === runningProject}
          <div class={estopFeedbackClass}>{estopFeedback}</div>
        {/if}
      {:else}
        Runtime is not running for this project.
        <!-- Until Operate can pick a deployed runtime itself (#510), name the
             two ways to reach one on another machine. -->
        <div class="field-note" data-testid="operate-remote-routes">
          To operate a runtime deployed to another machine, either:
          <ul>
            <li>
              run the workbench on that machine and reach it over an ssh tunnel:
              <code>ssh -L 3010:127.0.0.1:3010 &lt;user&gt;@&lt;device&gt;</code>; or
            </li>
            <li>
              tunnel the runtime's port (<code>
                ssh -L 8080:127.0.0.1:8080 &lt;user&gt;@&lt;device&gt;
              </code>) and start this workbench with
              <code>ANOLIS_WORKBENCH_RUNTIME_URL=http://127.0.0.1:8080</code>. The workbench
              operates it as the one project here whose runtime uses that local port, so pick a port
              no other project uses. A runtime with
              <code>auth_enabled: true</code> also needs
              <code>ANOLIS_WORKBENCH_RUNTIME_TOKEN</code>, the <code>ANOLIS_API_TOKEN</code> in
              <code>/etc/anolis/runtime.env</code> on an installed device.
            </li>
          </ul>
        </div>
      {/if}
    </div>
  {:else}
    <!-- Software stop (wb#236): thin trigger over POST /v0/estop. NOT an
         emergency stop: it commands devices that stay powered. One row at
         button height (wb#613): the detail sits behind click-open notes, and
         what needs attention stays in the row. -->
    <div class="operate-section operate-estop-section">
      <div class="estop-row" class:estop-row-latched={estop?.latched === true}>
        <!-- The stop stays offered whatever the latch reads: stopping a latched
             runtime is harmless, and a stale read must never hide it (wb#553).
             POST /v0/estop needs no prior status. -->
        <button type="button" class="btn-estop" disabled={estopRunning} onclick={triggerEstop}>
          {estopRunning
            ? "ENGAGING…"
            : estop?.software_safe_state === "none" && !estop.latched
              ? "SOFTWARE STOP (latch only)"
              : "SOFTWARE STOP"}
        </button>
        {#if !estop}
          <span class="estop-chip" data-testid="estop-state">
            {statusSettled ? "Safe state not observed" : "Loading safe state…"}
          </span>
          <InfoToggle label="About the software stop">
            {statusSettled
              ? "Software safe-state: not observed. The runtime has not reported it."
              : "Software safe-state: loading the runtime's status…"}
            {@render safeStateFix()}
          </InfoToggle>
        {:else if estop.latched}
          <span class="estop-latched-title" data-testid="estop-state">
            SAFE-STATE ENGAGED at {formatEpochMs(estop.latched_at_epoch_ms)}
          </span>
          <InfoToggle label="About the latch">
            Actuation is latched: actuating commands are refused until cleared.
          </InfoToggle>
          {#if clearArmed}
            <button
              type="button"
              class="btn-secondary btn-sm"
              disabled={clearRunning}
              onclick={clearEstop}
            >
              {clearRunning ? "Clearing…" : "Confirm clear: re-enables actuation"}
            </button>
            <button
              type="button"
              class="btn-secondary btn-sm"
              disabled={clearRunning}
              onclick={() => (clearArmed = false)}
            >
              Cancel
            </button>
          {:else}
            <button type="button" class="btn-secondary btn-sm" onclick={clearEstop}>
              Clear latch…
            </button>
          {/if}
        {:else}
          {#if estop.software_safe_state === "none"}
            <span class="estop-chip field-error" data-testid="estop-state">
              No safe state declared: latch only
            </span>
          {:else if estop.software_safe_state === "unknown"}
            <span class="estop-chip field-error" data-testid="estop-state">
              ⚠ Safe-state kind not recognised
            </span>
          {:else}
            <!-- About the stop only (wb#748): the machine line says whether the
                 machine is ready, and why not. The stop is armed either way. -->
            <span class="estop-chip" data-testid="estop-state">Stop ready</span>
          {/if}
          <InfoToggle label="About the software stop">
            {#if estop.software_safe_state === "hooks"}
              Latches actuation, then runs the declared safe-state hooks.
            {:else if estop.software_safe_state === "setpoints"}
              Latches actuation, then tries to drive the declared safe setpoints. An output it does
              not drive is left as it was. The stop's reply lists those the runtime reports as not
              driven.
            {:else if estop.software_safe_state === "zero"}
              The project declares zero_is_safe: latches actuation, then tries to drive every
              actuating function to zero.
            {:else if estop.software_safe_state === "mixed"}
              Latches actuation, then tries to drive each actuating function to its declared safe
              setpoint, or to zero where none applies (zero_is_safe). An output it does not drive is
              left as it was. The stop's reply lists those the runtime reports as not driven.
            {:else if estop.software_safe_state === "unknown"}
              This runtime reports a software safe state this version of the workbench does not
              recognise (<code>{estop.software_safe_state_reported}</code>). The stop latches
              actuation and runs the runtime's declared safe state, but this workbench cannot say
              what that drives. Check any functions shown as not covered, and update the workbench.
            {:else}
              No software safe-state is declared for this machine, so the software stop drives no
              safe state of its own: it latches actuation (blocks new commands). On a machine with
              automation, pressing it enters FAULT, and any matching <code>-&gt; FAULT</code> mode-transition
              hooks still run and can move the outputs they drive; the runtime does not count them as
              a safe state. Use the hardware emergency stop to make the machine safe.
            {/if}
            {@render safeStateFix()}
          </InfoToggle>
          {#if dispatchableCoverage}
            <!-- The functions the active rung will not drive. Under none it
                 drives no safe state, which the state chip already says. -->
            {#if estop.software_safe_state !== "none" && estop.uncovered_actuating_functions > 0}
              <span class="estop-chip field-error" data-testid="estop-coverage">
                ⚠ {estop.uncovered_actuating_functions} not covered
              </span>
              <InfoToggle label="About uncovered functions">
                {estop.uncovered_actuating_functions} actuating function(s) the software stop will not
                drive: a software stop leaves those outputs as they were.
                {#if estop.uncovered_functions.length}
                  <span data-testid="estop-uncovered-names">
                    Not driven by the stop: {estop.uncovered_functions.join(", ")}.
                  </span>
                {/if}
              </InfoToggle>
            {/if}
          {:else if estop.software_safe_state === "none" && estop.uncovered_actuating_functions > 0}
            <!-- An older runtime counts functions with no matching setpoint,
                 which is only meaningful as the reason setpoints were not chosen. -->
            <span class="estop-chip field-error" data-testid="estop-coverage">
              ⚠ {estop.uncovered_actuating_functions} without a safe setpoint
            </span>
            <InfoToggle label="About uncovered functions">
              {estop.uncovered_actuating_functions} actuating function(s) have no declared safe setpoint,
              which is why setpoints are not used.
            </InfoToggle>
          {/if}
        {/if}
        {#if faultUncovered.length}
          <!-- What a fault in AUTO leaves (anolis 0.9.0), whatever the stop covers. -->
          <span class="estop-chip field-error" data-testid="fault-coverage">
            ⚠ {faultUncovered.length} not covered by FAULT
          </span>
          <InfoToggle label="About functions a fault leaves">
            {faultUncovered.length} actuating function(s) no AUTO → FAULT hook drives: a fault in AUTO
            leaves those outputs as they were.
            <span data-testid="fault-uncovered-names">
              Not driven by a fault in AUTO: {faultUncovered.join(", ")}.
            </span>
          </InfoToggle>
        {/if}
        {#if stopChain}
          <!-- The observed emergency stop (wb#631): the runtime reads it from a
               signal and never commands it. Absent without safety.stop_chain.
               The reset is the clear above, which the runtime refuses, with its
               reason, until it reads the stop released. -->
          {#if stopChain.state === "in_force"}
            <span class="estop-chip field-error" data-testid="stop-chain-state">
              Emergency stop in force
            </span>
          {:else if stopChain.state === "unknown"}
            <span class="estop-chip field-error" data-testid="stop-chain-state">
              ⚠ Emergency stop status unknown
            </span>
          {:else if estop?.latched}
            <span class="estop-chip" data-testid="stop-chain-state">
              Emergency stop released: clear the latch to reset
            </span>
          {:else}
            <span class="estop-chip" data-testid="stop-chain-state">Emergency stop clear</span>
          {/if}
          <InfoToggle label="About the emergency stop">
            The runtime observes the emergency stop through <code>{stopChain.signal}</code> and
            never commands it.
            {#if stopChain.reason}Reading: {stopChain.reason}.{/if}
            {#if stopChain.since_epoch_ms !== null}Since {formatEpochMs(
                stopChain.since_epoch_ms,
              )}.{/if}
            {#if stopChain.state === "in_force"}
              Release it at the machine, then clear the latch here. The clear is refused until the
              runtime reads the stop released.
            {:else if stopChain.state === "unknown"}
              An unreadable status may be an emergency stop or a power fault, so the latch is held
              and the clear is refused until the status reads released.
            {:else if estop?.latched}
              Releasing the stop never clears the latch: clearing it re-enables actuation.
            {/if}
          </InfoToggle>
          {#each stopChain.mismatches as mismatch (mismatch.device)}
            <!-- A declared expect contradicted while in force (anolis 0.1.55). The
                 hold is the same either way; this is the alarm. -->
            <span class="estop-chip field-error" data-testid="stop-chain-mismatch">
              ⚠ Stop not reaching {mismatch.device}
            </span>
            <InfoToggle label={`About stop not reaching ${mismatch.device}`}>
              {mismatch.device} should {stopExpectText(mismatch.expect)} while the stop is in force{#if mismatch.reason},
                but {mismatch.reason}{/if}. The stop may not be reaching it: check its power and
              stop wiring before releasing the stop. The latch is held either way.
            </InfoToggle>
          {/each}
        {/if}
        {#if startupSafeState}
          <!-- What safety.on_startup did when this runtime started (#483). The
               verdict is the runtime's; Runtime Status always carries it, and
               the row only when it was not achieved. -->
          {@const startup = summarizeStartupSafeState(startupSafeState)}
          {#if !startup.ok}
            <!-- It describes the last start, not now (wb#769). -->
            {@const untripped = startupFailuresUntripped(startupSafeState, providerHealth)}
            <span class="estop-chip field-error" data-testid="estop-startup">
              ⚠ At startup, safe state not achieved{#if untripped}&nbsp;· no trip reported now{/if}
            </span>
            <InfoToggle label="About the startup safe state">
              {#if startupFailedOnConfig(startupSafeState)}
                {startup.text} This is from the runtime's last start. It was planned from the config,
                so a restart fails the same way until <code>safety.safe_state</code> is fixed.
                {@render safeStateFix()}
              {:else}
                {startup.text} This is from the runtime's last start and stays until it restarts; a restart
                re-applies the safe state.
              {/if}{#if untripped}&nbsp;None of the devices whose calls failed reports a watchdog
                trip now.{/if}
            </InfoToggle>
          {/if}
        {/if}
        {#if estopFeedback}
          <span class={estopFeedbackClass} data-testid="estop-feedback">{estopFeedback}</span>
        {:else if clearNote}
          <span class="field-note" data-testid="estop-feedback">{clearNote}</span>
        {/if}
        <span class="estop-disclaimer">
          Not an emergency stop: use the hardware E-stop
          <InfoToggle label="Why this is not an emergency stop">
            Not an emergency stop: it commands devices that stay powered, and needs the runtime,
            providers and bus all working. For any physical hazard use the hardware emergency stop.
            If in doubt, isolate power to the machine.
          </InfoToggle>
        </span>
      </div>
    </div>

    <!-- Operator panel (wb#727): what the machine is doing and what to do next. -->
    <div class="operate-section operator-panel">
      {#if staleWorkbench !== null}
        <div class="workspace-advisory" data-testid="workbench-stale">
          The workbench was {describeWorkbenchChange(staleWorkbench)} after this page loaded, so the page
          may be running older code or an older project. Reload it before starting a run or pressing an
          action; Stop run, the mode and the software stop still work.
          <button type="button" class="btn-secondary" onclick={() => location.reload()}>
            Reload
          </button>
        </div>
      {/if}
      <div class="machine-line machine-line-{machine.state}" data-testid="machine-line">
        <span>{machine.text}</span>
        {#if machine.target}
          {@const target = machine.target}
          <button type="button" class="btn-secondary btn-sm" onclick={() => goToSection(target)}>
            {machine.linkLabel}
          </button>
        {/if}
      </div>
    </div>

    {#if trippedKeys.length || tripKey}
      <!-- Devices whose command watchdog tripped refuse every SET until cleared
           (wb#572). The clear is a sequence the operator confirms step by step. -->
      <div class="operate-section" data-testid="watchdog-trips">
        <h3>Watchdog trips</h3>
        {#if trippedKeys.length}
          <p class="field-note">
            These devices report a command watchdog trip, and a tripped device refuses every command
            until cleared. A trip from a reading that is not current shows how old it is, or that
            its age is unreadable.
          </p>
          <ul class="operate-trip-list">
            {#each trippedKeys as key (key)}
              <li>
                <span>{key}</span>
                {#if tripStaleNotes[key]}
                  <span class="field-note" data-testid={`trip-stale-${key}`}>
                    ({tripStaleNotes[key]})
                  </span>
                {/if}
                <button
                  type="button"
                  class="btn-secondary btn-sm"
                  aria-label={`Clear the watchdog trip on ${key}…`}
                  disabled={tripKey === key}
                  onclick={() => openTripClear(key)}
                >
                  Clear trip…
                </button>
              </li>
            {/each}
          </ul>
        {/if}
        {#if tripKey}
          <div data-testid="trip-clear">
            <h4>Clearing the watchdog trip on {tripKey}</h4>
            <ol>
              <li data-testid="trip-step-1">
                Release the software stop.
                {#if tripReleased}
                  <span class="field-note">Done: the software stop is released.</span>
                {:else if tripArmed === "release"}
                  <button
                    type="button"
                    class="btn-secondary btn-sm"
                    disabled={clearRunning}
                    onclick={releaseForTrip}
                  >
                    Confirm release: re-enables actuation
                  </button>
                  <button
                    type="button"
                    class="btn-secondary btn-sm"
                    onclick={() => (tripArmed = "")}
                  >
                    Cancel
                  </button>
                {:else}
                  <button
                    type="button"
                    class="btn-secondary btn-sm"
                    disabled={!estop || clearRunning}
                    onclick={releaseForTrip}
                  >
                    Release the software stop…
                  </button>
                {/if}
              </li>
              <li data-testid="trip-step-2">
                Put the runtime in MANUAL.
                {#if modeFixedReason}
                  <span class="field-note">
                    Skipped: the runtime has no mode to set ({modeFixedReason}).
                  </span>
                {:else if mode === "MANUAL"}
                  <span class="field-note">Done: the runtime is in MANUAL.</span>
                {:else}
                  <button
                    type="button"
                    class="btn-secondary btn-sm"
                    disabled={!tripReleased || setModeRunning}
                    onclick={manualForTrip}
                  >
                    Set MANUAL
                  </button>
                  {#if modeFeedback && modeFeedbackClass === "field-error"}
                    <span class="field-error">{modeFeedback}</span>
                  {/if}
                {/if}
              </li>
              <li data-testid="trip-step-3">
                Clear the trip with <code>clear_watchdog_trip</code>.
                {#if !tripCaps}
                  <span class="field-note">Loading the device's functions…</span>
                {:else if !tripClearFn}
                  <span class="field-error">
                    This device offers no clear_watchdog_trip function.
                  </span>
                {:else if tripCleared}
                  <span class="field-note">Done: the trip is cleared.</span>
                {:else}
                  <button
                    type="button"
                    class="btn-secondary btn-sm"
                    disabled={!tripReleased || !tripManual || tripRunning}
                    onclick={clearTrip}
                  >
                    Clear the trip
                  </button>
                {/if}
                {#if tripError?.step === 3}<span class="field-error">{tripError.text}</span>{/if}
              </li>
              {#each tripRecoverySteps as tstep, i (i)}
                {@const tfunc = tripCaps?.functions.find((f) => f.name === tstep.function)}
                {@const ready =
                  tripCleared && tripRecoverySteps.slice(0, i).every((_, j) => tripSteps[j])}
                <li data-testid={`trip-step-${4 + i}`}>
                  {tstep.label} (<code>{tstep.function}</code>).
                  {#if !tripCaps}
                    <span class="field-note">Loading the device's functions…</span>
                  {:else if !tfunc}
                    <span class="field-error">
                      This device offers no {tstep.function} function.
                    </span>
                  {:else if tripSteps[i] === "done"}
                    <span class="field-note">Done.</span>
                  {:else if tripSteps[i] === "skipped"}
                    <span class="field-note">Skipped.</span>
                  {:else if tripArmed === i}
                    <button
                      type="button"
                      class="btn-secondary btn-sm"
                      disabled={tripRunning}
                      onclick={() => runTripStep(i)}
                    >
                      Confirm: {tstep.label}
                    </button>
                    <button
                      type="button"
                      class="btn-secondary btn-sm"
                      onclick={() => (tripArmed = "")}
                    >
                      Cancel
                    </button>
                  {:else}
                    <button
                      type="button"
                      class="btn-secondary btn-sm"
                      disabled={!ready || tripRunning}
                      onclick={() => runTripStep(i)}
                    >
                      {tstep.label}{tstep.confirm ? "…" : ""}
                    </button>
                    <button
                      type="button"
                      class="btn-secondary btn-sm"
                      disabled={!ready || tripRunning}
                      onclick={() => (tripSteps = { ...tripSteps, [i]: "skipped" })}
                    >
                      Skip
                    </button>
                  {/if}
                  {#if tripError?.step === 4 + i}<span class="field-error">
                      {tripError.text}
                    </span>{/if}
                </li>
              {/each}
            </ol>
            {#if tripCleared && tripStepsSettled}
              <p class="field-note">
                {tripKey}: the clear resumes nothing. Commands sent while it was tripped were
                ignored, so command it again.
              </p>
            {/if}
            <button type="button" class="btn-secondary btn-sm" onclick={closeTripClear}>
              Close
            </button>
          </div>
        {/if}
      </div>
    {/if}

    {#if readings.length}
      <!-- The profile's declared readings (wb#728). -->
      <div class="operate-section" data-testid="operator-readings">
        <h3>Readings</h3>
        <ul class="operator-readings">
          {#each readings as r, i (i)}
            {@const declared = operator?.readings?.[i]}
            {@const signal = declared?.signal ?? ""}
            {@const history = readingHistory[signal] ?? []}
            {@const range = history.length > 1 ? sparklineRange(history) : null}
            <li class="operator-reading" data-testid="operator-reading">
              <span class="operator-reading-label">{r.label}</span>
              <span class="operator-reading-value">{r.text}</span>
              <span class="operator-sparkline-row">
                <svg
                  class="operator-sparkline"
                  data-testid="sparkline"
                  viewBox="0 0 120 24"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <path d={sparklinePath(history, 120, 24, sparklineMinSpan(declared?.decimals))} />
                </svg>
                {#if range}
                  <!-- The window's high over its low (wb#747). -->
                  <span class="operator-sparkline-range" data-testid="sparkline-range">
                    <span>{range.hi.toFixed(declared?.decimals ?? 2)}</span>
                    <span>{range.lo.toFixed(declared?.decimals ?? 2)}</span>
                  </span>
                {/if}
              </span>
              {#if r.note}<span
                  class="{r.note === 'loading'
                    ? 'field-note'
                    : 'field-error'} operator-reading-note"
                >
                  {r.note}
                </span>{/if}
            </li>
          {/each}
        </ul>
      </div>
    {/if}

    {#if operator?.settings?.length || (operator && failingCalls.length)}
      <!-- What is set now, per settings group (wb#728): on is scheduled, not
           running. Nothing here says whether an actuator is moving. Below
           them, each automation call failing now (anolis#678). -->
      <div class="operate-section" data-testid="operator-now">
        <h3>Now</h3>
        <ul class="operator-now">
          {#if !statusSettled}
            <li class="field-note">Loading…</li>
          {:else}
            {#each operatorSettingsLines(operator, parameters) as line, i (i)}
              <li>{line}</li>
            {/each}
          {/if}
          <!-- Keyed by the line: with an index key the text stayed stale
               when a second event changed it in place. Lines are unique, as
               the runtime keeps one entry per device and function. -->
          {#each failingCalls as line (line)}
            <li class="field-error" data-testid="call-failure">{line}</li>
          {/each}
        </ul>
      </div>
    {/if}

    {#if run?.start || run?.stop || operator?.actions?.length || operator?.settings?.length}
      <!-- The profile's run, actions and settings, one section (wb#729,
           anolis#696, anolis#697): Start run and Stop run, the action
           buttons, then the declared settings, one Save per group. Headed by
           run.label, "Run" by default. -->
      <div class="operate-section" data-testid="operator-run">
        <h3>{run?.label ?? "Run"}</h3>
        {#if run?.start || run?.stop}
          <div class="mode-row">
            {#if run.start}
              <button
                type="button"
                class="btn-primary"
                disabled={runBusy}
                onclick={() => runStartStop("start")}
              >
                Start run
              </button>
            {/if}
            {#if run.stop}
              <button
                type="button"
                class="btn-secondary"
                disabled={runBusy}
                onclick={() => runStartStop("stop")}
              >
                Stop run
              </button>
            {/if}
            {#if runFeedback}
              <span class={runFeedback.cls} data-testid="run-feedback">{runFeedback.text}</span>
            {/if}
          </div>
          <p class="field-note">
            Stop run ends the run; the software stop above stays the emergency control.
          </p>
        {/if}
        {#if operator?.actions?.length}
          <div class="mode-row" data-testid="operator-actions">
            {#each operator.actions as action, i (i)}
              <button
                type="button"
                class="btn-secondary"
                disabled={actionBusy}
                onclick={() => pressAction(action)}
              >
                {action.label}
              </button>
            {/each}
            {#if actionFeedback}
              <span class={actionFeedback.cls} data-testid="action-feedback">
                {actionFeedback.text}
              </span>
            {/if}
          </div>
        {/if}
        {#if operator?.settings?.length}
          <div data-testid="operator-settings">
            <p class="field-note">Settings apply while the automation runs (AUTO).</p>
            {#if restartNote}
              <div class="workspace-advisory" data-testid="settings-restarted">
                The runtime restarted, so the settings are back at their defaults.
                <button
                  type="button"
                  class="btn-secondary btn-sm"
                  onclick={() => (restartNote = false)}
                >
                  OK
                </button>
              </div>
            {/if}
            {#each operator.settings as group (group.group)}
              <form
                class="settings-group"
                data-testid="settings-group"
                onsubmit={(e: Event) => {
                  e.preventDefault();
                  void saveSettingsGroup(group);
                }}
              >
                <h4>{group.group}</h4>
                {#each group.items as item (item.parameter)}
                  {@const param = parameters.find((p) => p.name === item.parameter)}
                  {@const id = `setting-${item.parameter}`}
                  <div class="setting-row" data-testid="setting">
                    <label for={id}>{item.label}</label>
                    {#if !param}
                      <span class="field-note">
                        {statusSettled ? "not reported by the runtime" : "loading…"}
                      </span>
                    {:else if param.type === "bool"}
                      <input
                        {id}
                        type="checkbox"
                        checked={settingInput(param) === "true"}
                        onchange={(e: Event) =>
                          (settingsDraft = {
                            ...settingsDraft,
                            [param.name]: String(inputTarget(e).checked),
                          })}
                      />
                    {:else}
                      <input
                        {id}
                        type="text"
                        inputmode="decimal"
                        value={settingInput(param)}
                        oninput={(e: Event) =>
                          (settingsDraft = {
                            ...settingsDraft,
                            [param.name]: inputTarget(e).value,
                          })}
                      />
                    {/if}
                    {#if item.unit}<span>{item.unit}</span>{/if}
                    {#if param?.source === "operator"}
                      <span class="badge ok">changed</span>
                    {:else if param?.source === "default"}
                      <span class="badge unknown">default</span>
                    {/if}
                    {#if settingsErrors[item.parameter]}
                      <span class="field-error">{settingsErrors[item.parameter]}</span>
                    {/if}
                  </div>
                {/each}
                <button type="submit" class="btn-secondary btn-sm">Save</button>
                {#if settingsFeedback[group.group]}
                  <span
                    class={settingsFeedback[group.group].cls}
                    title={settingsFeedback[group.group].title}
                  >
                    {settingsFeedback[group.group].text}
                  </span>
                {/if}
              </form>
            {/each}
          </div>
        {/if}
      </div>
    {/if}

    <!-- Mode control -->
    <div class="operate-section operate-mode-section" data-testid="mode-section">
      <h3>Mode</h3>
      <div class="mode-row">
        <span>
          Current: <span class="badge {modeBadgeClass}" data-testid="mode-badge">{mode}</span>
        </span>
        {#if modeFixedReason}
          <span class="field-note" data-testid="mode-fixed">
            Mode can't be set: {modeFixedReason}.
          </span>
        {:else}
          <select
            value={modeSelectorValue}
            onchange={(e: Event) => {
              modeSelectorValue = selectTarget(e).value;
              modeSelectorDirty = true;
            }}
          >
            {#each modeTargets(mode) as runtimeMode (runtimeMode)}
              <option value={runtimeMode}>{runtimeMode}</option>
            {/each}
          </select>
          <button
            type="button"
            class="btn-secondary btn-sm"
            disabled={setModeRunning}
            onclick={setMode}
          >
            {setModeRunning ? "Setting…" : "Set Mode"}
          </button>
          {#if modeFeedback}
            <span class={modeFeedbackClass}>{modeFeedback}</span>
          {/if}
        {/if}
      </div>
    </div>

    <!-- The runtime's status and the event stream, one section (wb#748). -->
    <ConnectionSection
      status={runtimeStatusData}
      settled={statusSettled}
      refusal={statusRefusal}
      health={summarizeRuntimeHealth(runtimeStatusData, estop, startupSafeState, stopChain)}
      startup={startupSafeState ? summarizeStartupSafeState(startupSafeState) : null}
      stream={summarizeStream(streamStatus)}
    />

    <!-- Provider health -->
    <div class="operate-section" data-testid="provider-health">
      <h3>Provider Health</h3>
      <ul class="operate-provider-health">
        {#if providerHealth.length === 0}
          <li class="placeholder">No provider health available.</li>
        {:else}
          {#each providerHealth as entry (entry.provider_id)}
            {@const pid = typeof entry?.provider_id === "string" ? entry.provider_id : "unknown"}
            {@const q = normalizeProviderHealthQuality(entry?.state || "UNKNOWN")}
            {@const lc = typeof entry?.lifecycle_state === "string" ? entry.lifecycle_state : "--"}
            {@const dc = Number.isFinite(Number(entry?.device_count))
              ? Number(entry.device_count)
              : 0}
            <li>
              {pid} <span class="badge {q.toLowerCase()}">{q}</span>
              <div class="provider-row-meta">{lc} | {dc} device(s)</div>
            </li>
          {/each}
        {/if}
      </ul>
    </div>

    <!-- Devices -->
    <details class="operate-section operate-collapsible" data-testid="devices-section">
      <summary>Devices</summary>
      <div class="operate-devices-layout">
        <div class="operate-device-list-col">
          <ul class="operate-list">
            {#if !devicesSettled}
              <li class="placeholder">Loading devices…</li>
            {:else if devices.length === 0}
              <li class="placeholder">No devices found.</li>
            {:else}
              {#each devices as device (`${device.provider_id}/${device.device_id}`)}
                {@const key = `${device.provider_id}/${device.device_id}`}
                <li class:selected={key === selectedKey}>
                  <button
                    type="button"
                    class="operate-device-select"
                    onclick={() => selectDevice(key)}
                  >
                    {device.display_name || device.device_id || key} ({key})
                  </button>
                  {#if stopChain?.mismatches.some((m) => m.device === key)}
                    <!-- In scope, but not behaving as the stop should make it (wb#631). -->
                    <span class="badge fault" data-testid="device-stop-mismatch">
                      STOP NOT REACHING
                    </span>
                  {:else if stopChain?.state === "in_force" && stopChain.devices.includes(key)}
                    <!-- Powered off by the emergency stop: stopped, not faulted (wb#631). -->
                    <span class="badge unavailable" data-testid="device-stopped">STOPPED</span>
                  {/if}
                  {#if trippedKeys.includes(key)}
                    <!-- Refuses every command until cleared (wb#572). -->
                    <span class="badge fault" data-testid="device-watchdog-tripped">
                      WATCHDOG TRIPPED
                    </span>
                    {#if tripStaleNotes[key]}
                      <span class="field-note" data-testid="device-watchdog-stale">
                        ({tripStaleNotes[key]})
                      </span>
                    {/if}
                  {/if}
                  {#if stopChain?.expectations[key]}
                    <span class="badge" data-testid="device-stop-expect">
                      expects {stopChain.expectations[key] === "power_loss"
                        ? "power loss"
                        : "estop report"}
                    </span>
                  {/if}
                </li>
              {/each}
            {/if}
          </ul>
        </div>

        <div class="operate-device-detail-col">
          <h3 id="device-title">
            {#if selectedKey && getSelectedDevice()}
              {getSelectedDevice()?.display_name || getSelectedDevice()?.device_id} ({selectedKey})
            {:else}
              Device Detail
            {/if}
          </h3>

          {#if !selectedKey || !getSelectedDevice()}
            <p class="placeholder">Select a device to inspect signals and execute functions.</p>
          {:else}
            <!-- By name, numbers in order: period1_ms before period2_ms (wb#692). -->
            {@const signals = [...(deviceStates[selectedKey] ?? [])].sort((a, b) =>
              (a.signal_id ?? "").localeCompare(b.signal_id ?? "", undefined, { numeric: true }),
            )}
            <!-- The first state read, or a failed one, files an entry (wb#623). -->
            {@const signalsLoaded = deviceStates[selectedKey] !== undefined}
            {@const capsLoaded = capabilities[selectedKey] !== undefined}
            {@const caps = capabilities[selectedKey] ?? { functions: [] }}

            {#if !signalsLoaded}
              <p class="placeholder">Loading signals…</p>
            {:else if signals.length === 0}
              <p class="placeholder">No signals available.</p>
            {:else}
              <table class="signal-table">
                <thead>
                  <tr><th>Signal</th><th>Value</th><th>Quality</th><th>Timestamp</th></tr>
                </thead>
                <tbody>
                  {#each signals as sig (sig.signal_id)}
                    <tr>
                      <td>{sig.signal_id || "-"}</td>
                      <td>{formatValue(sig.value)}</td>
                      <td>{sig.quality ?? "--"}</td>
                      <td>
                        {(sig.timestamp_ms ?? 0) > 0
                          ? new Date(sig.timestamp_ms ?? 0).toLocaleTimeString()
                          : "--"}
                      </td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            {/if}

            {#if !capsLoaded}
              <p class="placeholder">Loading functions…</p>
            {:else if caps.functions?.length === 0}
              <p class="placeholder">No callable functions declared.</p>
            {:else}
              {#each caps.functions as func (`${func.function_id}:${func.name}`)}
                {@const fbKey = getFuncFormKey(selectedKey, func)}
                <div class="function-card">
                  <h4>{func.display_name || func.name || `Function ${func.function_id}`}</h4>
                  {#if func.description}
                    <p class="function-description">{func.description}</p>
                  {/if}
                  <form
                    onsubmit={(e: Event) => {
                      e.preventDefault();
                      void callFunction(selectedKey, func, getFuncFormData(selectedKey, func));
                    }}
                  >
                    {#each func.args ?? [] as arg, ai (ai)}
                      {@const field = funcFormField(func.args, ai)}
                      <div class="arg-row">
                        <label for="fn-{fbKey}-{ai}">
                          {arg.name}{arg.required !== false ? " *" : ""}
                          {#if arg.min !== undefined && arg.max !== undefined}
                            <span class="constraint-hint">
                              [{arg.min} to {arg.max}{arg.unit ? ` ${arg.unit}` : ""}]
                            </span>
                          {:else if arg.unit}
                            <span class="constraint-hint">[{arg.unit}]</span>
                          {/if}
                        </label>
                        {#if arg.type === "bool"}
                          <input
                            id="fn-{fbKey}-{ai}"
                            type="checkbox"
                            checked={getFuncFormData(selectedKey, func)[field] === true}
                            onchange={(e: Event) =>
                              setFuncArg(selectedKey, func, field, inputTarget(e).checked)}
                          />
                        {:else if argAllowedValues(arg).length > 0}
                          <select
                            id="fn-{fbKey}-{ai}"
                            value={textFieldValue(getFuncFormData(selectedKey, func)[field])}
                            onchange={(e: Event) =>
                              setFuncArg(selectedKey, func, field, selectTarget(e).value)}
                          >
                            <option value="">Choose…</option>
                            {#each argAllowedValues(arg) as av (av)}
                              <option value={av}>{av}</option>
                            {/each}
                          </select>
                        {:else if arg.type === "double"}
                          <input
                            id="fn-{fbKey}-{ai}"
                            type="number"
                            step="any"
                            value={textFieldValue(getFuncFormData(selectedKey, func)[field])}
                            oninput={(e: Event) =>
                              setFuncArg(selectedKey, func, field, inputTarget(e).value)}
                          />
                        {:else}
                          <input
                            id="fn-{fbKey}-{ai}"
                            type="text"
                            inputmode={arg.type === "int64" || arg.type === "uint64"
                              ? "numeric"
                              : "text"}
                            placeholder={arg.type === "bytes" ? "Base64 encoded" : ""}
                            value={textFieldValue(getFuncFormData(selectedKey, func)[field])}
                            oninput={(e: Event) =>
                              setFuncArg(selectedKey, func, field, inputTarget(e).value)}
                          />
                        {/if}
                      </div>
                    {/each}
                    <div class="function-actions">
                      <button type="submit" class="btn-secondary btn-sm">Execute</button>
                      {#if functionFeedback[fbKey]?.text}
                        <span class="function-feedback {functionFeedback[fbKey].cls}">
                          {functionFeedback[fbKey].text}
                        </span>
                      {/if}
                    </div>
                  </form>
                </div>
              {/each}
            {/if}
          {/if}
        </div>
      </div>
    </details>

    <!-- Parameters -->
    <details class="operate-section operate-collapsible" data-testid="parameters-section">
      <summary>Parameters</summary>
      {#if parameters.length === 0}
        <p class="placeholder">No parameters available.</p>
      {:else}
        <div class="parameters-grid">
          {#each parameters as param (param.name)}
            {@const ptype = normalizeParameterType(param.type)}
            <div class="parameter-card">
              <div class="parameter-header">
                <span class="parameter-name">{param.name}</span>
                <span class="parameter-type">{ptype ?? String(param.type)}</span>
              </div>
              <div class="parameter-value"><strong>{String(param.value)}</strong></div>
              {#if param.min !== undefined || param.max !== undefined}
                <div class="parameter-range">
                  Range: [{param.min ?? "-inf"}, {param.max ?? "+inf"}]
                </div>
              {/if}
              {#if ptype}
                <div class="parameter-controls">
                  {#if ptype === "bool"}
                    <select
                      value={getParamInput(param.name) || String(param.value).toLowerCase()}
                      onchange={(e: Event) => setParamInput(param.name, selectTarget(e).value)}
                    >
                      <option value="true">true</option>
                      <option value="false">false</option>
                    </select>
                  {:else if ptype === "string" && Array.isArray(param.allowed_values) && param.allowed_values.length > 0}
                    <select
                      value={getParamInput(param.name) || String(param.value)}
                      onchange={(e: Event) => setParamInput(param.name, selectTarget(e).value)}
                    >
                      {#each param.allowed_values as av (av)}
                        <option value={String(av)}>{String(av)}</option>
                      {/each}
                    </select>
                  {:else if ptype === "double"}
                    <input
                      type="number"
                      step="any"
                      placeholder="New value"
                      value={getParamInput(param.name)}
                      oninput={(e: Event) => setParamInput(param.name, inputTarget(e).value)}
                    />
                  {:else}
                    <input
                      type="text"
                      placeholder="New value"
                      value={getParamInput(param.name)}
                      oninput={(e: Event) => setParamInput(param.name, inputTarget(e).value)}
                    />
                  {/if}
                  <button
                    type="button"
                    class="btn-secondary btn-sm"
                    onclick={() => updateParameter(param, getParamInput(param.name))}
                  >
                    Set
                  </button>
                  {#if paramFeedback[param.name]?.text}
                    <span class="feedback {paramFeedback[param.name].cls}">
                      {paramFeedback[param.name].text}
                    </span>
                  {/if}
                </div>
              {:else}
                <span class="feedback error">Unsupported parameter type: {String(param.type)}</span>
              {/if}
            </div>
          {/each}
        </div>
      {/if}
    </details>

    <!-- Automation status -->
    <details class="operate-section operate-collapsible" data-testid="automation-section">
      <summary>Automation</summary>
      {#if !automationStatus}
        <p class="placeholder">Automation status unavailable.</p>
      {:else}
        {@const execStatus = automationStatus.execution_status}
        <div class="automation-status-grid">
          <span>
            Status: <span class="badge exec-{execStatus}">{execStatus.toUpperCase()}</span>
          </span>
          {#if automationStatus.execution_reason}
            <span>Reason: {automationStatus.execution_reason}</span>
          {/if}
          <span>Run: {automationStatus.run_id ?? "--"}</span>
          <span>Definition: {formatAutomationVersion(automationStatus.automation_version)}</span>
          <span>
            Last evaluation: {formatEpochMs(automationStatus.last_evaluation_at_epoch_ms)}
          </span>
          {#if automationStatus.last_error}
            <span
              class="error-text {execStatus === 'failed'
                ? 'alarm'
                : execStatus === 'blocked'
                  ? 'warning'
                  : ''}"
            >
              Last error: {automationStatus.last_error}
            </span>
          {/if}
          {#if automationFault}
            <span class="error-text alarm">
              Fault ({new Date(automationFault.timestamp_ms).toLocaleTimeString()}): {automationFault.message}
            </span>
          {/if}
        </div>
        <pre class="bt-viewer">{formatBtOutline(behaviorTree)}</pre>
      {/if}
    </details>

    <!-- Event trace -->
    <details class="operate-section operate-collapsible" data-testid="event-trace-section">
      <summary>Event Trace</summary>
      {#if eventTrace.length === 0}
        <p class="placeholder">No events yet.</p>
      {:else}
        <div class="event-items">
          {#each [...eventTrace].reverse() as ev (ev.seq)}
            {@const ts = Number.isFinite(Number(ev.timestamp_ms))
              ? new Date(Number(ev.timestamp_ms)).toLocaleTimeString()
              : "--"}
            {@const typeClass = String(ev.type || "event").replaceAll("_", "-")}
            <div class="event-item {typeClass}">
              <span class="event-time">{ts}</span>
              <span class="event-type">{ev.type}</span>
              <span class="event-details">{ev.details}</span>
            </div>
          {/each}
        </div>
      {/if}
    </details>

    <!-- Telemetry: a link, not a frame. install.sh's Grafana refuses framing
         (X-Frame-Options: deny), and drawing it inside Operate is heavy on a
         Pi (anolis#646). -->
    <div class="operate-section">
      <h3>Telemetry</h3>
      {#if telemetryUrl()}
        <div class="telemetry-bar">
          <a href={telemetryUrl()} target="_blank" rel="noopener noreferrer">
            Open Grafana in new tab →
          </a>
        </div>
      {:else}
        <p class="placeholder">Telemetry URL is not configured.</p>
      {/if}
    </div>
  {/if}
</section>
