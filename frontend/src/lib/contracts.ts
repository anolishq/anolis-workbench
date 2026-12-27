export type UnknownRecord = Record<string, unknown>;

export interface ValidationErrorItem extends UnknownRecord {
  source: string;
  code: string;
  path: string;
  message: string;
}

export interface ApiErrorResponse extends UnknownRecord {
  error: string;
  code?: string;
  errors?: ValidationErrorItem[];
}

export interface ProjectSummary extends UnknownRecord {
  name: string;
  /** "system" marks a retired system.json project, listed but refused. */
  format?: "machine-profile" | "system";
  /** False for imported projects, which are carried verbatim and read-only. */
  authored?: boolean;
  meta: UnknownRecord;
}

export interface TemplateSummary extends UnknownRecord {
  id: string;
  meta: UnknownRecord;
  error?: string;
}

export interface RuntimeStatus extends UnknownRecord {
  version?: number;
  active_project: string | null;
  running: boolean;
  pid?: number | null;
  /** A runtime the workbench did not launch, such as an installed service (wb#581). */
  external?: boolean;
  composer?: {
    host: string;
    port: number;
  } & UnknownRecord;
  workbench?: {
    version: number;
    /** The installed package version; null when the server can't read it (#777). */
    package_version?: string | null;
    /** Fixed for the life of the server process (#777). */
    instance?: string;
  } & UnknownRecord;
}

export interface WorkbenchConfig extends UnknownRecord {
  telemetry_url?: string;
  /** The /v0 proxy targets ANOLIS_WORKBENCH_RUNTIME_URL, not the launched runtime. */
  runtime_url_override?: boolean;
}

export interface PreflightCheck extends UnknownRecord {
  name: string;
  ok: boolean | null;
  error?: string | null;
  hint?: string | null;
  note?: string | null;
}

export interface PreflightResult extends UnknownRecord {
  ok: boolean;
  checks: PreflightCheck[];
  summary: { passed: number; skipped: number; failed: number };
}

export interface ProviderSchemaEnvelope extends UnknownRecord {
  config_schema_version: number;
  provider?: string;
  provider_version?: string;
  schema: UnknownRecord;
}

export interface ProviderSchemasResponse extends UnknownRecord {
  schema_version: number;
  providers: Record<string, ProviderSchemaEnvelope>;
  /** What the server resolved each kind to at its pin (#784); absent from the unpinned route. */
  resolution?: Record<string, ProviderResolution>;
}

/** POST /api/provider-schemas/import's reply (#787). */
export interface ProviderImportResult {
  kind: string;
  version: string;
  /** imported, replaced, repo updated, unchanged or already packaged */
  status: string;
  sha256: string;
  repo: string | null;
}

/** How the server resolved one provider kind at the machine's pin (#784). */
export interface ProviderResolution {
  /** "packaged", or "sideloaded" for an envelope imported on this host (#783). */
  source: string;
  /** The envelope is the pinned version's own contract. */
  exact: boolean;
  pinned_version: string | null;
  envelope_version: string | null;
  /** An imported envelope's sha256; null for a packaged one. */
  sha256: string | null;
  /** Where a deploy fetches an imported kind from, as recorded at import (#785); null for a packaged one. */
  repo?: string | null;
}

/**
 * Any provider kind the server offers, which is whatever envelopes it serves:
 * never a fixed set. The literals that used to be unioned here collapsed to
 * `string` anyway, so they typed nothing and only read like an enum somebody
 * had to extend (#285).
 */
export type ProviderKind = string;

export interface RestartPolicy extends UnknownRecord {
  enabled?: boolean;
  max_attempts?: number;
  backoff_ms?: number[];
  timeout_ms?: number;
  success_reset_ms?: number;
}

/**
 * One entry in a runtime config's `providers[]`.
 *
 * `command` is a deploy TOKEN, not a host path: install.sh rewrites it to
 * `{prefix}/bin/anolis-provider-<kind>` at install time. The real host binary
 * lives in `ProjectDocument.host_paths` and is only used for dev-launch.
 */
export interface RuntimeProviderEntry extends UnknownRecord {
  id: string;
  command?: string;
  args?: string[];
  timeout_ms?: number;
  hello_timeout_ms?: number;
  ready_timeout_ms?: number;
  restart_policy?: RestartPolicy;
}

export interface RuntimeTelemetryInflux extends UnknownRecord {
  url?: string;
  org?: string;
  bucket?: string;
  token?: string;
  batch_size?: number;
  flush_interval_ms?: number;
}

export interface RuntimeTelemetry extends UnknownRecord {
  enabled?: boolean;
  influxdb?: RuntimeTelemetryInflux;
}

export interface RuntimeHttp extends UnknownRecord {
  enabled?: boolean;
  bind?: string;
  port?: number;
  cors_allowed_origins?: string[];
  cors_allow_credentials?: boolean;
}

export interface RuntimeAutomation extends UnknownRecord {
  enabled?: boolean;
  behavior_tree?: string;
}

/** One device call in a safe-state hook or setpoint list. */
export interface RuntimeSafeStateCall extends UnknownRecord {
  device_handle: string;
  function_id?: number;
  function_name?: string;
  args?: Record<string, string | number | boolean>;
}

/**
 * The software safe-state `POST /v0/estop` runs. Ladder: hooks; else
 * setpoints (must cover every actuating output); else zero all actuating
 * outputs only if `zero_is_safe`.
 */
export interface RuntimeSafety extends UnknownRecord {
  safe_state?: {
    hooks?: RuntimeSafeStateCall[];
    setpoints?: RuntimeSafeStateCall[];
    zero_is_safe?: boolean;
  } & UnknownRecord;
}

/** Liveness thresholds; 0 (default) derives each from the poll cadence. */
export interface RuntimeHealth extends UnknownRecord {
  staleness?: {
    warn_after_ms?: number;
    stale_after_ms?: number;
  } & UnknownRecord;
}

/**
 * A runtime-config document: the file the runtime itself consumes
 * (`config/anolis-runtime.<variant>.yaml`). The workbench edits it directly
 * now; there is no intermediate shadow document.
 */
export interface RuntimeConfigDoc extends UnknownRecord {
  runtime?: {
    name?: string;
    shutdown_timeout_ms?: number;
    startup_timeout_ms?: number;
  } & UnknownRecord;
  http?: RuntimeHttp;
  providers?: RuntimeProviderEntry[];
  polling?: { interval_ms?: number } & UnknownRecord;
  telemetry?: RuntimeTelemetry;
  logging?: { level?: string } & UnknownRecord;
  automation?: RuntimeAutomation;
  safety?: RuntimeSafety;
  health?: RuntimeHealth;
}

export interface ComponentPin extends UnknownRecord {
  repo?: string;
  version?: string;
}

/** Parsed `machine-profile.yaml`: the machine's identity and contents. */
export interface MachineProfile extends UnknownRecord {
  schema_version?: number;
  machine_id: string;
  display_name?: string;
  runtime_profiles: Record<string, string>;
  providers: Record<string, { config: string } & UnknownRecord>;
  behaviors?: string[];
  compatibility?: UnknownRecord;
  /** AUTHORED pins. Nothing resolves these from the network. */
  components?: {
    runtime?: ComponentPin;
    providers?: Record<string, ComponentPin>;
  } & UnknownRecord;
  safety?: UnknownRecord;
  validation?: UnknownRecord;
  operator?: OperatorBlock;
}

/** A signal value Start needs, and the fix shown when it does not hold (anolis#686). */
export interface StartRequirement {
  signal: string;
  equals: boolean | number | string;
  message: string;
  /** A bool parameter: the condition applies only while it is true at Start (anolis#701). */
  when?: string;
}

/** A button that increases its int64 counter parameter by one (anolis#697). */
export interface OperatorAction {
  label: string;
  parameter: string;
  /** Conditions on signals that must hold before a press (anolis#707). */
  require?: StartRequirement[];
}

/** What follows clear_watchdog_trip on one device (anolis-workbench#750). */
export interface TripRecovery {
  /** provider/device */
  device: string;
  after_clear: TripRecoveryStep[];
}

export interface TripRecoveryStep {
  label: string;
  /** A function on the same device. */
  function: string;
  /** Arguments by name, as plain values; typed from the function's spec. */
  args?: Record<string, boolean | number | string>;
  /** A second click before the call, for a step that actuates. */
  confirm?: boolean;
}

/** What Start run and Stop run do (anolis#696). */
export interface OperatorRun {
  /** The run section's heading; "Run" when absent. */
  label?: string;
  start?: {
    enable?: string[];
    mode: string;
    /** Conditions on signals that must hold before Start runs (anolis#686). */
    require?: StartRequirement[];
  };
  stop?: { disable?: string[]; mode: string };
}

/** The profile's operator panel presentation (anolis#682); nothing in it is checked. */
export interface OperatorBlock {
  readings?: { signal: string; label: string; unit?: string; decimals?: number }[];
  settings?: { group: string; items: { parameter: string; label: string; unit?: string }[] }[];
  run?: OperatorRun;
  /** Buttons, each increasing an int64 counter parameter by one (anolis#697). */
  actions?: OperatorAction[];
  /** Steps offered after a device's watchdog-trip clear (anolis-workbench#750). */
  trip_recovery?: TripRecovery[];
  /** Deprecated alias of run (anolis 0.7.0 and 0.8.0), read when run is absent. */
  experiment?: OperatorRun;
}

/**
 * A provider instance: its kind plus the provider-native config document that
 * the kind's own --config-schema envelope describes (#270). The workbench has
 * no per-kind knowledge of that shape.
 */
export interface ProviderInstance extends UnknownRecord {
  kind: ProviderKind | null;
  config: UnknownRecord;
}

/**
 * Dev-launch only. Host binary paths live in the workbench sidecar and are
 * never deployed; a Windows path does not even resemble a deploy token.
 */
export interface HostPaths extends UnknownRecord {
  runtime_executable?: string;
  providers?: Record<string, { executable?: string } & UnknownRecord>;
}

/**
 * The whole canonical project as one document (#255). It carries the FULL
 * parsed files rather than a workbench model of them, so keys the workbench
 * does not understand round-trip intact.
 *
 * Imported projects use the same shape with `authored: false`; they are
 * carried verbatim and every write endpoint rejects them.
 */
export interface ProjectDocument extends UnknownRecord {
  format: "machine-profile";
  authored: boolean;
  meta?: UnknownRecord;
  profile: MachineProfile;
  variants: Record<string, RuntimeConfigDoc>;
  providers: Record<string, ProviderInstance>;
  host_paths?: HostPaths;
  launch?: { variant?: string } & UnknownRecord;
  warnings?: string[];
}

export type ProjectDoc = ProjectDocument;

/** Imported projects are read-only; `authored` is the only thing that says so. */
export function isImportedDoc(doc: ProjectDoc | null): boolean {
  return doc !== null && doc.authored === false;
}

/** Where install.sh installed this project (#724), or null for any other. */
export function installedFrom(meta: UnknownRecord | undefined): string | null {
  const value = meta?.installed_from;
  return typeof value === "string" && value ? value : null;
}

/** The project installed on this machine, if the workbench has one (#730). */
export function installedProject(projects: ProjectSummary[]): ProjectSummary | null {
  return projects.find((p) => installedFrom(p.meta) !== null) ?? null;
}

export interface RuntimeStatusCode extends UnknownRecord {
  code?: string;
  message?: string;
}

export interface RuntimeStatusProvider {
  provider_id: string;
  state: string;
  device_count: number;
}

export interface RuntimeApiStatus extends UnknownRecord {
  status: RuntimeStatusCode;
  /** Runtime version string; "" when the runtime did not report one. */
  version: string;
  mode: string;
  uptime_seconds: number;
  polling_interval_ms: number;
  providers: RuntimeStatusProvider[];
  device_count: number;
  /** Device handles blocked after going unreachable; empty when none. */
  device_loss_latched: string[];
  /**
   * The actuating functions no AUTO -> FAULT hook drives, as
   * provider/device/function (anolis 0.9.0); empty when none or not sent.
   */
  fault_uncovered_functions: string[];
}

/**
 * Which rung of the safe-state ladder a `POST /v0/estop` would run now.
 * "none" = no software safe-state declared (hardware cut only).
 * MUST stay in sync with the `SoftwareSafeState` enum in the vendored
 * runtime-http OpenAPI contract; a unit test guards against drift. "mixed" is
 * ahead of the vendored copy until it is synced to the release carrying it.
 */
export type SoftwareSafeState = "none" | "hooks" | "setpoints" | "zero" | "mixed";

/**
 * A safe-state kind as read from the runtime. "unknown" is a kind this build
 * does not recognise: per the contract a declared safe state it cannot
 * describe, so never to be read as "none" (wb#816).
 */
export type ObservedSoftwareSafeState = SoftwareSafeState | "unknown";

/** The `estop` block on `GET /v0/runtime/status` (anolis#219). */
export interface EstopStatus extends UnknownRecord {
  latched: boolean;
  software_safe_state: ObservedSoftwareSafeState;
  /** Set only when `software_safe_state` is "unknown": what the runtime sent. */
  software_safe_state_reported?: string;
  latched_at_epoch_ms: number | null;
  uncovered_actuating_functions: number;
  /** The functions that count names, as provider/device/function (anolis 0.9.0); empty before. */
  uncovered_functions: string[];
}

/** What the runtime reads the observed emergency stop as (anolis 0.1.53). */
export type StopChainState = "in_force" | "clear" | "unknown";

/**
 * `stop_chain` from `GET /v0/runtime/status` (runtime-http `StopChainStatus`),
 * present only when the project configures `safety.stop_chain`. The runtime
 * observes the emergency stop; it never commands it.
 */
export interface StopChainStatus extends UnknownRecord {
  state: StopChainState;
  reason: string;
  signal: string;
  /** The provider/device handles the stop removes power from. */
  devices: string[];
  /** Each in-scope device's declared `expect`, by handle (anolis 0.1.55). */
  expectations: Record<string, StopChainExpect>;
  /** In-scope devices lost while the stop is in force: the stop, not a fault. */
  expected_losses: string[];
  /** "Stop not reaching <device>": a declared expect contradicted while in force. */
  mismatches: StopChainMismatch[];
  since_epoch_ms: number | null;
}

/** What a device in the stop's scope does when the stop is in force. */
export type StopChainExpect = "power_loss" | "reports_estop";

/** One `stop_chain.mismatches` entry (runtime-http `StopChainMismatch`). */
export interface StopChainMismatch extends UnknownRecord {
  device: string;
  /** power_loss or reports_estop; kept as sent, so a newer value still shows. */
  expect: string;
  reason: string;
  since_epoch_ms: number | null;
}

/** One safe-state call, as in `EstopResponse.actions` (runtime-http `EstopAction`). */
export interface EstopAction extends UnknownRecord {
  device_handle: string;
  function: string;
  success: boolean;
  error?: string;
  /** config: nothing reached the device, and it fails the same way every run. */
  cause?: string;
}

/**
 * A startup safe-state call the runtime did not issue, because the device's
 * provider reported it unreachable and it was not registered (runtime-http
 * `SkippedAction`, anolis#461).
 */
export interface SkippedAction extends UnknownRecord {
  device_handle: string;
  function: string;
  reason: string;
}

/** The `startup_safe_state` block on `GET /v0/runtime/status` (anolis#392). */
export interface StartupSafeStateStatus extends UnknownRecord {
  on_startup: "safe_state" | "leave";
  ran: boolean;
  software_safe_state: ObservedSoftwareSafeState;
  /** Set only when `software_safe_state` is "unknown": what the runtime sent. */
  software_safe_state_reported?: string;
  safe_state_achieved: boolean;
  failed_actions: EstopAction[];
  /** Empty from a runtime older than anolis 0.1.51, which does not send it. */
  skipped_actions: SkippedAction[];
}

export interface TypedValue extends UnknownRecord {
  type: "double" | "int64" | "uint64" | "bool" | "string" | "bytes";
  double?: number;
  int64?: number;
  uint64?: number;
  bool?: boolean;
  string?: string;
  base64?: string;
}

export interface DeviceStateValue extends UnknownRecord {
  signal_id: string;
  value: TypedValue | UnknownRecord | string | number | boolean | null;
  timestamp_ms?: number;
  timestamp_epoch_ms?: number;
  quality?: string;
  age_ms?: number;
}

export interface Device extends UnknownRecord {
  provider_id: string;
  device_id: string;
  display_name: string;
  type: string;
}

export interface FunctionArgSpec extends UnknownRecord {
  name: string;
  type: string;
  required: boolean;
  /** Where the provider declared this arg; runtimes before anolis 0.11.0 omit it. */
  position?: number;
  min?: number | string;
  max?: number | string;
  /** The value's engineering unit, as the provider declares it (e.g. "pH"). */
  unit?: string;
  allowed_values?: Array<string | number>;
}

export interface FunctionSpec extends UnknownRecord {
  function_id: number;
  name: string;
  function_name: string;
  display_name: string;
  label: string;
  description: string;
  args: FunctionArgSpec[];
}

export interface DeviceCapabilities extends UnknownRecord {
  signals: UnknownRecord[];
  functions: FunctionSpec[];
}

export interface ParameterDefinition extends UnknownRecord {
  name: string;
  type: "double" | "int64" | "bool" | "string" | string;
  value: string | number | boolean;
  min?: number;
  max?: number;
  allowed_values?: string[];
  /** Whether the value is the project's default or an operator set it (anolis#681). */
  source?: "default" | "operator" | string;
}

export type ExecutionStatus = "idle" | "running" | "blocked" | "failed" | "completed" | "unknown";

/** Identity of the loaded automation definition (engine-neutral provenance). */
export interface AutomationVersion extends UnknownRecord {
  engine_kind: string;
  id: string;
  digest: string;
  digest_scope: string;
}

/**
 * Engine-neutral automation status (anolis >= v0.1.24).
 *
 * The workbench reads only the neutral contract. The deprecated behaviour-tree
 * mirrors (`bt_status`, `total_ticks`, `current_tree`, …) are intentionally not
 * modelled here and are removed from the runtime in anolis >= v0.1.26.
 */
export interface AutomationStatus extends UnknownRecord {
  execution_status: ExecutionStatus;
  execution_reason: string | null;
  automation_version: AutomationVersion | null;
  last_evaluation_at_epoch_ms: number | null;
  run_id: string | null;
  last_error: string | null;
  /** Empty from a runtime before anolis 0.8.0, which does not send it. */
  call_failures: AutomationCallFailure[];
}

/** A device call automation made that was refused or failed this run (anolis#678). */
export interface AutomationCallFailure {
  device_handle: string;
  function: string;
  /** In a row; 0 once a call has succeeded since. */
  consecutive_failures: number;
  last_error: string;
  last_failure_at_epoch_ms: number;
}

export interface ProviderSupervision extends UnknownRecord {
  enabled: boolean;
  attempt_count: number;
  max_attempts: number;
  crash_detected: boolean;
  circuit_open: boolean;
  next_restart_in_ms: number | null;
}

export interface ProviderDeviceHealth extends UnknownRecord {
  device_id: string;
  health: string;
  last_poll_ms: number;
  staleness_ms: number;
  /** What the provider reported for the device; metric values are strings. */
  reported?: { state?: string; metrics?: Record<string, string> } | null;
}

export interface ProviderHealth extends UnknownRecord {
  provider_id: string;
  state: string;
  lifecycle_state: string;
  last_seen_ago_ms: number | null;
  uptime_seconds: number;
  device_count: number;
  supervision: ProviderSupervision;
  devices: ProviderDeviceHealth[];
}
