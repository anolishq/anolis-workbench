import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  argAllowedValues,
  checkAllowedValue,
  coerceParameterValue,
  formatDuration,
  summarizeStream,
  deriveOperateAvailability,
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
  startupFailuresUntripped,
  normalizeArgSpec,
  normalizeFunctionArgs,
  normalizeFunctionSpecs,
  normalizeParameterType,
  normalizeProviderHealthQuality,
  normalizeSoftwareSafeState,
  modeTargets,
  renderBtOutline,
  RUNTIME_MODES,
  SOFTWARE_SAFE_STATES,
  summarizeEstopResponse,
  summarizeRuntimeHealth,
  summarizeStartupSafeState,
  versionAtLeast,
  versionBelow,
  WATCHDOG_READING_MAX_AGE_MS,
  watchdogReadingStale,
  watchdogTripStaleNotes,
  watchdogTrippedDevices,
} from "../../src/lib/operate-contracts";

type FakeTreeNode = {
  tagName: string;
  children: FakeTreeNode[];
  getAttribute: (name: string) => string | null;
};

function createNode(
  tagName: string,
  attrs: Record<string, string> = {},
  children: FakeTreeNode[] = [],
): FakeTreeNode {
  return {
    tagName,
    children,
    getAttribute(name: string) {
      return attrs[name] ?? null;
    },
  };
}

describe("operate-contracts extractors", () => {
  it("extractDevices and extractProvidersHealth return arrays or fallback to []", () => {
    expect(extractDevices({ devices: [{ id: "dev0" }] })).toEqual([{ id: "dev0" }]);
    expect(extractDevices({})).toEqual([]);
    expect(extractProvidersHealth({ providers: [{ provider_id: "sim0" }] })).toEqual([
      { provider_id: "sim0" },
    ]);
    expect(extractProvidersHealth(undefined)).toEqual([]);
  });

  it("extractCapabilities normalizes function metadata and arg specs", () => {
    const caps = extractCapabilities({
      capabilities: {
        signals: [{ signal_id: "temp" }],
        functions: [
          { function_id: 3, function_name: "set_mode", args: { mode: { type: "string" } } },
          { function_id: 1, name: "", args: [{ name: "enabled", type: "bool" }] },
        ],
      },
    });

    expect(Array.isArray(caps.signals)).toBe(true);
    expect(caps.functions).toHaveLength(2);
    expect(caps.functions[0].function_id).toBe(1);
    expect(caps.functions[0].display_name).toBe("Function 1");
    expect(caps.functions[1].display_name).toBe("set_mode");
    expect(caps.functions[1].args[0]).toEqual({
      name: "mode",
      type: "string",
      required: true,
      min: undefined,
      max: undefined,
      allowed_values: undefined,
    });
  });

  it("normalizeFunctionArgs supports array and object arg forms", () => {
    expect(
      normalizeFunctionArgs([
        { name: "setpoint", type: "double" },
        { name: "enabled", type: "bool" },
      ]),
    ).toEqual([
      {
        name: "setpoint",
        type: "double",
        required: true,
        min: undefined,
        max: undefined,
        allowed_values: undefined,
      },
      {
        name: "enabled",
        type: "bool",
        required: true,
        min: undefined,
        max: undefined,
        allowed_values: undefined,
      },
    ]);

    expect(
      normalizeFunctionArgs({
        z: { type: "double" },
        a: { type: "string" },
      }),
    ).toEqual([
      {
        name: "a",
        type: "string",
        required: true,
        min: undefined,
        max: undefined,
        allowed_values: undefined,
      },
      {
        name: "z",
        type: "double",
        required: true,
        min: undefined,
        max: undefined,
        allowed_values: undefined,
      },
    ]);
  });

  it("normalizeArgSpec returns empty sentinel when arg name cannot be resolved", () => {
    expect(normalizeArgSpec({}, "")).toEqual({
      name: "",
      type: "string",
      required: true,
    });
  });

  it("extractDeviceStateValues maps timestamp fields deterministically", () => {
    const values = extractDeviceStateValues({
      values: [
        { signal_id: "temp", timestamp_ms: 2000 },
        { signal_id: "ph", timestamp_epoch_ms: 1234 },
      ],
    });
    expect(values[0].timestamp_ms).toBe(2000);
    expect(values[1].timestamp_ms).toBe(1234);
  });

  it("extractMode, extractRuntimeStatus, extractAutomationStatus, and extractAutomationTree apply defaults", () => {
    expect(extractMode({ mode: "AUTO" })).toBe("AUTO");
    expect(extractMode({})).toBeNull();

    expect(extractRuntimeStatus({})).toEqual({
      status: {},
      version: "",
      mode: "UNKNOWN",
      uptime_seconds: 0,
      polling_interval_ms: 0,
      device_count: 0,
      providers: [],
      device_loss_latched: [],
      fault_uncovered_functions: [],
    });

    expect(
      extractAutomationStatus({
        execution_status: "running",
        execution_reason: "waiting",
        automation_version: {
          engine_kind: "behaviortree",
          id: "main",
          digest: "abcdef0123456789",
          digest_scope: "top_level_file",
        },
        last_evaluation_at_epoch_ms: 1234,
        run_id: "01J0RUN",
        last_error: null,
      }),
    ).toEqual({
      execution_status: "running",
      execution_reason: "waiting",
      automation_version: {
        engine_kind: "behaviortree",
        id: "main",
        digest: "abcdef0123456789",
        digest_scope: "top_level_file",
      },
      last_evaluation_at_epoch_ms: 1234,
      run_id: "01J0RUN",
      last_error: null,
      call_failures: [],
    });

    // Unknown / missing fields normalize to neutral defaults; a null
    // automation_version (manual-only run) is preserved, not fabricated.
    expect(
      extractAutomationStatus({
        execution_status: "not-a-real-status",
        automation_version: null,
      }),
    ).toEqual({
      execution_status: "unknown",
      execution_reason: null,
      automation_version: null,
      last_evaluation_at_epoch_ms: null,
      run_id: null,
      last_error: null,
      call_failures: [],
    });

    expect(extractAutomationTree({ tree: "<BehaviorTree/>" })).toBe("<BehaviorTree/>");
    expect(extractAutomationTree({})).toBe("");
  });

  it("normalizeParameterType and extractParameters keep only valid named parameters", () => {
    expect(normalizeParameterType("double")).toBe("double");
    expect(normalizeParameterType("bytes")).toBeNull();

    expect(
      extractParameters({
        parameters: [
          { name: " zeta ", type: "double" },
          { name: "alpha", type: "bytes" },
          { name: "", type: "string" },
          { type: "string" },
        ],
      }),
    ).toEqual([
      { name: "alpha", type: "bytes" },
      { name: "zeta", type: "double" },
    ]);
  });

  it("normalizes provider quality and deriveOperateAvailability decisions", () => {
    expect(normalizeProviderHealthQuality("READY")).toBe("OK");
    expect(normalizeProviderHealthQuality("FAULT")).toBe("FAULT");
    expect(normalizeProviderHealthQuality("STALE")).toBe("UNAVAILABLE");
    expect(normalizeProviderHealthQuality("weird")).toBe("UNKNOWN");

    expect(deriveOperateAvailability({ running: false, active_project: null }, "alpha")).toEqual({
      available: false,
      reason: "stopped",
      message: "Runtime is stopped. Start runtime from Commission to operate this project.",
      runningProject: "",
    });

    expect(deriveOperateAvailability({ running: true, active_project: "beta" }, "alpha")).toEqual({
      available: false,
      reason: "different_project",
      message: 'Runtime is running for project "beta". Stop it before operating "alpha".',
      runningProject: "beta",
    });

    expect(deriveOperateAvailability({ running: true, active_project: "alpha" }, "alpha")).toEqual({
      available: true,
      reason: "available",
      message: "",
      runningProject: "alpha",
    });
  });
});

describe("coerceParameterValue", () => {
  it("coerces valid values for each supported type", () => {
    expect(
      coerceParameterValue({
        type: "double",
        rawValue: "2.5",
        min: "2",
        max: "3",
        allowedValues: undefined,
      }),
    ).toBe(2.5);
    expect(
      coerceParameterValue({
        type: "int64",
        rawValue: "42",
        min: "0",
        max: "100",
        allowedValues: undefined,
      }),
    ).toBe(42);
    expect(
      coerceParameterValue({
        type: "bool",
        rawValue: "TRUE",
        min: undefined,
        max: undefined,
        allowedValues: undefined,
      }),
    ).toBe(true);
    expect(
      coerceParameterValue({
        type: "bool",
        rawValue: "false",
        min: undefined,
        max: undefined,
        allowedValues: undefined,
      }),
    ).toBe(false);
    expect(
      coerceParameterValue({
        type: "string",
        rawValue: "AUTO",
        min: undefined,
        max: undefined,
        allowedValues: ["MANUAL", "AUTO"],
      }),
    ).toBe("AUTO");
  });

  it("rejects unsupported types and invalid values", () => {
    expect(() =>
      coerceParameterValue({
        type: "bytes",
        rawValue: "AAAA",
        min: undefined,
        max: undefined,
        allowedValues: undefined,
      }),
    ).toThrow(/unsupported parameter type/i);
    expect(() =>
      coerceParameterValue({
        type: "double",
        rawValue: "nanx",
        min: undefined,
        max: undefined,
        allowedValues: undefined,
      }),
    ).toThrow(/invalid number/i);
    expect(() => coerceParameterValue({ type: "double", rawValue: "1.0", min: "2.0" })).toThrow(
      /below minimum/i,
    );
    expect(() => coerceParameterValue({ type: "double", rawValue: "9.0", max: "5.0" })).toThrow(
      /above maximum/i,
    );
    expect(() =>
      coerceParameterValue({
        type: "int64",
        rawValue: "not-int",
        min: undefined,
        max: undefined,
        allowedValues: undefined,
      }),
    ).toThrow(/invalid integer/i);
    expect(() =>
      coerceParameterValue({
        type: "int64",
        rawValue: "9223372036854775808",
        min: undefined,
        max: undefined,
        allowedValues: undefined,
      }),
    ).toThrow(/out-of-range int64/i);
    expect(() =>
      coerceParameterValue({
        type: "int64",
        rawValue: "9007199254740992",
        min: undefined,
        max: undefined,
        allowedValues: undefined,
      }),
    ).toThrow(/browser-safe range/i);
    expect(() =>
      coerceParameterValue({
        type: "string",
        rawValue: "UNKNOWN",
        min: undefined,
        max: undefined,
        allowedValues: ["MANUAL", "AUTO"],
      }),
    ).toThrow(/must be one of/i);
  });
});

describe("renderBtOutline", () => {
  it("returns a no-tree message when BehaviorTree node is absent", () => {
    const fakeDocument = {
      querySelector() {
        return null;
      },
    } as unknown as Document;

    expect(renderBtOutline(fakeDocument)).toBe("No BehaviorTree found.");
  });

  it("renders a readable outline for nested tree nodes", () => {
    const tree = createNode("BehaviorTree", { name: "main" }, [
      createNode("Sequence"),
      createNode("Fallback", {}, [createNode("Action", { name: "SetMode" })]),
    ]);
    const fakeDocument = {
      querySelector(selector: string) {
        return selector === "BehaviorTree" ? tree : null;
      },
    } as unknown as Document;

    const outline = renderBtOutline(fakeDocument);
    expect(outline).toContain('BehaviorTree "main"');
    expect(outline).toContain("|- Sequence");
    expect(outline).toContain("\\- Fallback");
    expect(outline).toContain('"SetMode"');
  });
});

describe("modeTargets", () => {
  it("offers the current mode and the transitions the runtime accepts from it (wb#692)", () => {
    expect(modeTargets("MANUAL")).toEqual(["MANUAL", "AUTO", "IDLE", "FAULT"]);
    expect(modeTargets("AUTO")).toEqual(["AUTO", "MANUAL", "FAULT"]);
    expect(modeTargets("IDLE")).toEqual(["IDLE", "MANUAL", "FAULT"]);
    expect(modeTargets("FAULT")).toEqual(["MANUAL", "FAULT"]);
  });

  it("offers every mode while the mode is unknown", () => {
    expect(modeTargets("UNKNOWN")).toEqual([...RUNTIME_MODES]);
    expect(modeTargets("--")).toEqual([...RUNTIME_MODES]);
  });
});

describe("RUNTIME_MODES contract", () => {
  it("matches the RuntimeMode enum in the vendored runtime-http OpenAPI contract", () => {
    // Guards against the Operate mode selector drifting from the runtime enum
    // (e.g. the old ACTIVE/SAFE options that /v0/mode rejects). No YAML parser
    // is vendored, so read the single-line enum directly from the contract.
    const contractPath = fileURLToPath(
      new URL("../../../contracts/runtime-http.openapi.v0.yaml", import.meta.url),
    );
    const contract = readFileSync(contractPath, "utf8");
    const match = contract.match(/RuntimeMode:\s*\n\s*type:\s*string\s*\n\s*enum:\s*\[([^\]]+)\]/);
    expect(match, "RuntimeMode enum not found in contract").not.toBeNull();

    const contractModes = (match as RegExpMatchArray)[1].split(",").map((m) => m.trim());
    expect([...RUNTIME_MODES]).toEqual(contractModes);
  });
});

describe("call_failures (anolis#678)", () => {
  const failure = {
    device_handle: "bread0/dcmt1",
    function: "pulse_motor",
    consecutive_failures: 2,
    last_error: "motor1 brake engaged",
    last_failure_at_epoch_ms: 1_700_000_000_000,
  };

  it("extractAutomationStatus reads each entry of call_failures", () => {
    expect(extractAutomationStatus({ call_failures: [failure] }).call_failures).toEqual([failure]);
  });

  it("reads every field AutomationCallFailure requires in the vendored contract", () => {
    const contract = readFileSync(
      fileURLToPath(new URL("../../../contracts/runtime-http.openapi.v0.yaml", import.meta.url)),
      "utf8",
    );
    const match = contract.match(
      /AutomationCallFailure:\s*\n(?:.*\n)*?\s*required:\s*\[([^\]]+)\]/,
    );
    expect(match, "AutomationCallFailure not found in contract").not.toBeNull();
    const required = (match as RegExpMatchArray)[1].split(",").map((s) => s.trim());
    const [read] = extractAutomationStatus({ call_failures: [failure] }).call_failures;
    expect(Object.keys(read).sort()).toEqual([...required].sort());
  });
});

describe("estop contract", () => {
  const contractPath = fileURLToPath(
    new URL("../../../contracts/runtime-http.openapi.v0.yaml", import.meta.url),
  );
  const contract = readFileSync(contractPath, "utf8");

  it("exposes the POST /v0/estop and /v0/estop/clear paths", () => {
    expect(contract).toMatch(/^ {2}\/v0\/estop:$/m);
    expect(contract).toMatch(/^ {2}\/v0\/estop\/clear:$/m);
  });

  it("matches the SoftwareSafeState enum in the vendored contract", () => {
    // enum sits below a multi-line description, so skip intervening lines.
    const match = contract.match(/SoftwareSafeState:\s*\n(?:.*\n)*?\s*enum:\s*\[([^\]]+)\]/);
    expect(match, "SoftwareSafeState enum not found in contract").not.toBeNull();
    const contractStates = (match as RegExpMatchArray)[1].split(",").map((s) => s.trim());
    expect(contractStates.filter((s) => !SOFTWARE_SAFE_STATES.includes(s as never))).toEqual([]);
    expect(SOFTWARE_SAFE_STATES.filter((s) => !contractStates.includes(s))).toEqual([]);
  });
});

describe("normalizeSoftwareSafeState", () => {
  it("passes through the declared rungs (case/space-insensitive)", () => {
    expect(normalizeSoftwareSafeState("zero")).toBe("zero");
    expect(normalizeSoftwareSafeState(" HOOKS ")).toBe("hooks");
    expect(normalizeSoftwareSafeState("setpoints")).toBe("setpoints");
  });
  it("knows mixed as its own kind (#816)", () => {
    expect(normalizeSoftwareSafeState("mixed")).toBe("mixed");
  });
  it("keeps 'none' for a literal none only", () => {
    expect(normalizeSoftwareSafeState("none")).toBe("none");
    expect(normalizeSoftwareSafeState(" NONE ")).toBe("none");
  });
  it("reads anything else as 'unknown', never as 'none' (#816)", () => {
    expect(normalizeSoftwareSafeState("FULL_STOP")).toBe("unknown");
    expect(normalizeSoftwareSafeState("")).toBe("unknown");
    expect(normalizeSoftwareSafeState(undefined)).toBe("unknown");
    expect(normalizeSoftwareSafeState(null)).toBe("unknown");
    expect(normalizeSoftwareSafeState(["none"])).toBe("unknown");
    // A value the runtime sends named "unknown" is unknown like any other.
    expect(normalizeSoftwareSafeState("unknown")).toBe("unknown");
  });
});

describe("extractEstopStatus", () => {
  it("normalizes a full estop block", () => {
    const out = extractEstopStatus({
      estop: {
        latched: true,
        software_safe_state: "setpoints",
        latched_at_epoch_ms: 1234,
        uncovered_actuating_functions: 2,
      },
    });
    expect(out).toEqual({
      latched: true,
      software_safe_state: "setpoints",
      latched_at_epoch_ms: 1234,
      uncovered_actuating_functions: 2,
      uncovered_functions: [],
    });
  });

  it("reads uncovered_functions, keeping strings only (anolis 0.9.0)", () => {
    const out = extractEstopStatus({
      estop: {
        latched: false,
        software_safe_state: "hooks",
        latched_at_epoch_ms: null,
        uncovered_actuating_functions: 2,
        uncovered_functions: ["bread0/dcmt0/motor1_value", 7, "bread0/dcmt1/motor2_value"],
      },
    });
    expect(out?.uncovered_functions).toEqual([
      "bread0/dcmt0/motor1_value",
      "bread0/dcmt1/motor2_value",
    ]);
  });

  it("extractRuntimeStatus reads fault_uncovered_functions, keeping strings only (anolis 0.9.0)", () => {
    const status = extractRuntimeStatus({
      fault_uncovered_functions: ["bread0/dcmt0/motor1_value", null],
    });
    expect(status.fault_uncovered_functions).toEqual(["bread0/dcmt0/motor1_value"]);
  });

  it("returns null when the block is absent or not an object", () => {
    expect(extractEstopStatus({})).toBeNull();
    expect(extractEstopStatus({ estop: "yes" })).toBeNull();
    expect(extractEstopStatus(null)).toBeNull();
  });

  it("applies safe defaults, and keeps an unrecognised kind as the runtime sent it (#816)", () => {
    expect(
      extractEstopStatus({
        estop: { latched: "nope", software_safe_state: "FULL_STOP", latched_at_epoch_ms: "x" },
      }),
    ).toEqual({
      latched: false,
      software_safe_state: "unknown",
      software_safe_state_reported: "FULL_STOP",
      latched_at_epoch_ms: null,
      uncovered_actuating_functions: 0,
      uncovered_functions: [],
    });
  });

  it("does not report a value it recognises, and says when there is none to report (#816)", () => {
    const mixed = extractEstopStatus({ estop: { software_safe_state: "mixed" } });
    expect(mixed?.software_safe_state).toBe("mixed");
    expect(mixed?.software_safe_state_reported).toBeUndefined();
    const absent = extractEstopStatus({ estop: {} });
    expect(absent?.software_safe_state).toBe("unknown");
    expect(absent?.software_safe_state_reported).toBe("no value");
  });

  it("keeps an explicit null latch time as null (not coerced to 0)", () => {
    const out = extractEstopStatus({
      estop: {
        latched: false,
        software_safe_state: "hooks",
        latched_at_epoch_ms: null,
        uncovered_actuating_functions: 0,
      },
    });
    expect(out?.latched_at_epoch_ms).toBeNull();
  });
});

describe("summarizeEstopResponse", () => {
  it("reports success when all safe-state actions succeed", () => {
    const out = summarizeEstopResponse({
      latched: true,
      software_safe_state: "setpoints",
      actions: [
        { device_handle: "bread0/pump0", function: "set_flow", success: true },
        { device_handle: "bread0/pump1", function: "set_flow", success: true },
      ],
    });
    expect(out.ok).toBe(true);
    expect(out.text).toMatch(/engaged \(setpoints\)/);
    expect(out.text).toMatch(/2 safe-state action\(s\) succeeded/);
  });

  it("reports failure and names the failed action", () => {
    const out = summarizeEstopResponse({
      latched: true,
      software_safe_state: "setpoints",
      actions: [
        { device_handle: "bread0/pump1", function: "set_flow", success: false, error: "timeout" },
      ],
    });
    expect(out.ok).toBe(false);
    expect(out.text).toContain("bread0/pump1/set_flow: timeout");
  });

  it("is honest about the 'none' rung (latch only, no outputs driven)", () => {
    const withWarning = summarizeEstopResponse({
      latched: true,
      software_safe_state: "none",
      actions: [],
      warning: "no software safe-state declared",
    });
    expect(withWarning.ok).toBe(true);
    expect(withWarning.text).toContain("no software safe-state declared");

    const noWarning = summarizeEstopResponse({
      latched: true,
      software_safe_state: "none",
      actions: [],
    });
    expect(noWarning.ok).toBe(true);
    expect(noWarning.text).toMatch(/outputs were NOT driven/);
  });

  it("names mixed, not none, for a stop that drove outputs (#816)", () => {
    const out = summarizeEstopResponse({
      latched: true,
      software_safe_state: "mixed",
      actions: [
        { device_handle: "bread0/rlht0", function: "set_duty", success: true },
        { device_handle: "bread0/dcmt0", function: "set_pwm", success: true },
      ],
    });
    expect(out.ok).toBe(true);
    expect(out.text).toMatch(/engaged \(mixed\)/);
    expect(out.text).toMatch(/2 safe-state action\(s\) succeeded/);
  });

  it("names an unrecognised kind as the runtime sent it, and makes no 'none' claim (#816)", () => {
    const out = summarizeEstopResponse({
      latched: true,
      software_safe_state: "Full_Stop",
      actions: [{ device_handle: "d/x", function: "f", success: true }],
    });
    expect(out.ok).toBe(true);
    expect(out.text).toContain("Full_Stop");
    expect(out.text).toMatch(/does not recognise/);
    expect(out.text).not.toMatch(/\(none\)|NOT driven|no software safe-state/);
  });

  it("with an unrecognised kind and no actions, points at the hardware stop, with no declaration claim (#816)", () => {
    const out = summarizeEstopResponse({
      latched: true,
      software_safe_state: "FULL_STOP",
      actions: [],
    });
    expect(out.ok).toBe(false);
    expect(out.text).toMatch(/reported no safe-state actions/);
    expect(out.text).toMatch(/hardware e-stop/i);
    expect(out.text).not.toMatch(/no software safe-state is declared/);
  });

  it("shows a config entry as not driven, not as a call that failed (anolis#640)", () => {
    const reason = "setpoint: Argument 'duty': Value -5 below minimum 0; zero: Argument 'motor_index': Value 0 below minimum 1";
    const out = summarizeEstopResponse({
      latched: true,
      software_safe_state: "mixed",
      actions: [
        { device_handle: "bread0/rlht0", function: "set_duty", success: true },
        { device_handle: "bread0/dcmt0", function: "set_pwm", success: false, cause: "config", error: reason },
      ],
    });
    expect(out.ok).toBe(false);
    expect(out.text).toContain(`1 action(s) not driven, nothing sent: bread0/dcmt0/set_pwm: ${reason}`);
    expect(out.text).toMatch(/1 safe-state action\(s\) succeeded/);
    expect(out.text).not.toMatch(/FAILED/);
    expect(out.text).toMatch(/hardware e-stop/i);
  });

  it("counts a call that failed against the calls sent, apart from actions not driven (anolis#640)", () => {
    const out = summarizeEstopResponse({
      latched: true,
      software_safe_state: "mixed",
      actions: [
        { device_handle: "d/a", function: "f", success: true },
        { device_handle: "d/b", function: "f", success: false, cause: "run", error: "timeout" },
        { device_handle: "d/c", function: "f", success: false, cause: "config", error: "no zero" },
      ],
    });
    expect(out.ok).toBe(false);
    expect(out.text).toContain("1 of 2 action(s) FAILED: d/b/f: timeout");
    expect(out.text).toContain("1 action(s) not driven, nothing sent: d/c/f: no zero");
  });

  it("flags a non-engaged latch and a failed FAULT transition", () => {
    const notLatched = summarizeEstopResponse({
      latched: false,
      software_safe_state: "hooks",
      actions: [{ device_handle: "d/x", function: "f", success: true }],
    });
    expect(notLatched.ok).toBe(false);
    expect(notLatched.text).toMatch(/latch did not engage/i);

    const faultFailed = summarizeEstopResponse({
      latched: true,
      software_safe_state: "hooks",
      actions: [{ device_handle: "d/x", function: "f", success: true }],
      fault_engaged: false,
    });
    expect(faultFailed.ok).toBe(false);
    expect(faultFailed.text).toMatch(/FAULT transition did not engage/);
  });

  it("never claims 'engaged'/'latched' when the latch did not engage", () => {
    const out = summarizeEstopResponse({
      latched: false,
      software_safe_state: "none",
      actions: [],
    });
    expect(out.ok).toBe(false);
    expect(out.text).not.toMatch(/Software stop engaged/);
    expect(out.text).not.toMatch(/Actuation is latched/);
    expect(out.text).toMatch(/latch did not engage/i);
  });

  it("directs the operator to the hardware e-stop on any failure", () => {
    for (const payload of [
      { latched: false, software_safe_state: "hooks", actions: [] },
      {
        latched: true,
        software_safe_state: "setpoints",
        actions: [{ device_handle: "d/x", function: "f", success: false, error: "e" }],
      },
      {
        latched: true,
        software_safe_state: "hooks",
        actions: [{ device_handle: "d/x", function: "f", success: true }],
        fault_engaged: false,
      },
    ]) {
      const out = summarizeEstopResponse(payload);
      expect(out.ok).toBe(false);
      expect(out.text).toMatch(/hardware e-stop/i);
    }
  });
});

describe("summarizeStartupSafeState with mixed, unknown and not-driven (#816)", () => {
  const startup = (over: Record<string, unknown>) => {
    const parsed = extractStartupSafeState({
      startup_safe_state: {
        on_startup: "safe_state",
        ran: true,
        software_safe_state: "mixed",
        safe_state_achieved: true,
        failed_actions: [],
        ...over,
      },
    });
    if (!parsed) throw new Error("fixture did not parse");
    return parsed;
  };

  it("names mixed in the head of the report", () => {
    const out = summarizeStartupSafeState(startup({}));
    expect(out.ok).toBe(true);
    expect(out.text).toContain("Startup safe state (mixed)");
  });

  it("names an unrecognised kind as the runtime sent it", () => {
    const out = summarizeStartupSafeState(startup({ software_safe_state: "FULL_STOP" }));
    expect(out.text).toContain("Startup safe state (FULL_STOP)");
    expect(out.text).not.toContain("(unknown)");
  });

  it("does not say no safe state is declared for an unrecognised kind that did not run", () => {
    const out = summarizeStartupSafeState(
      startup({ software_safe_state: "FULL_STOP", ran: false, safe_state_achieved: false }),
    );
    expect(out.ok).toBe(false);
    expect(out.text).toContain("FULL_STOP");
    expect(out.text).toMatch(/does not recognise/);
    expect(out.text).not.toMatch(/No software safe state is declared/);
  });

  it("still says no safe state is declared for a literal none", () => {
    const out = summarizeStartupSafeState(
      startup({ software_safe_state: "none", ran: false, safe_state_achieved: false }),
    );
    expect(out.ok).toBe(true);
    expect(out.text).toMatch(/No software safe state is declared/);
  });

  it("reports a config entry as not driven, and a run failure as a failed call", () => {
    const out = summarizeStartupSafeState(
      startup({
        safe_state_achieved: false,
        failed_actions: [
          { device_handle: "d/a", function: "f", success: false, cause: "config", error: "no zero" },
          { device_handle: "d/b", function: "f", success: false, cause: "run", error: "timeout" },
        ],
      }),
    );
    expect(out.ok).toBe(false);
    expect(out.text).toBe("Startup safe state (mixed): 1 call(s) failed. 1 action(s) not driven, nothing sent.");
    expect(out.calls).toEqual(["d/b/f: timeout", "d/a/f not driven: no zero"]);
  });

  it("gives one line per reason, so a repeated output cannot make a duplicate line", () => {
    const out = summarizeStartupSafeState(
      startup({
        safe_state_achieved: false,
        failed_actions: [
          { device_handle: "d/a", function: "f", success: false, cause: "config", error: "bad" },
          { device_handle: "d/a", function: "f", success: false, cause: "config", error: "bad" },
        ],
      }),
    );
    expect(out.text).toBe("Startup safe state (mixed): 2 action(s) not driven, nothing sent.");
    expect(out.calls).toEqual(["d/a/f, d/a/f not driven: bad"]);
  });
});

describe("normalizeFunctionSpecs", () => {
  it("sorts by function_id and then display name for ties", () => {
    const result = normalizeFunctionSpecs([
      { function_id: 2, function_name: "B" },
      { function_id: 1, function_name: "Z" },
      { function_id: 1, function_name: "A" },
    ]);
    expect(result.map((entry) => `${entry.function_id}:${entry.display_name}`)).toEqual([
      "1:A",
      "1:Z",
      "2:B",
    ]);
  });

  it("lists each function's args in declared order (#807)", () => {
    const [func] = normalizeFunctionSpecs([
      {
        function_id: 1,
        name: "set_pid",
        args: {
          kd1: { type: "double", position: 2 },
          kp1: { type: "double", position: 0 },
          ki1: { type: "double", position: 1 },
        },
      },
    ]);
    expect(func.args.map((a) => a.name)).toEqual(["kp1", "ki1", "kd1"]);
  });
});

describe("normalizeFunctionArgs declared order (#807)", () => {
  const names = (args: unknown) => normalizeFunctionArgs(args).map((a) => a.name);

  it("sorts the runtime's args object by position, not name", () => {
    expect(names({ kd1: { position: 2 }, kp1: { position: 0 }, ki1: { position: 1 } })).toEqual([
      "kp1",
      "ki1",
      "kd1",
    ]);
  });

  it("falls back to name order when an older runtime sends no positions", () => {
    expect(names({ kd1: {}, kp1: {}, ki1: {} })).toEqual(["kd1", "ki1", "kp1"]);
  });

  it("puts args with a position first, then the rest by name", () => {
    expect(names({ zeta: {}, alpha: {}, kp1: { position: 1 }, kd1: { position: 0 } })).toEqual([
      "kd1",
      "kp1",
      "alpha",
      "zeta",
    ]);
  });

  it("orders non-contiguous positions, as when a provider declares two args with one name", () => {
    expect(names({ b: { position: 3 }, a: { position: 5 }, c: { position: 0 } })).toEqual([
      "c",
      "b",
      "a",
    ]);
  });

  it("breaks a position tie by name", () => {
    expect(names({ z: { position: 1 }, a: { position: 1 }, m: { position: 0 } })).toEqual([
      "m",
      "a",
      "z",
    ]);
  });

  it.each([
    ["fractional", 1.5],
    ["negative", -1],
    ["a numeric string", "5"],
    ["null", null],
    ["NaN", Number.NaN],
    ["infinite", Number.POSITIVE_INFINITY],
    ["a boolean", true],
  ])("treats a position that is %s as missing", (_label, position) => {
    const args = { a: {}, b: { position: 0 }, c: { position } };
    expect(names(args)).toEqual(["b", "a", "c"]);
    expect(normalizeFunctionArgs(args)[2].position).toBeUndefined();
  });

  it("applies positions to the array form too", () => {
    expect(
      names([
        { name: "kd1", position: 2 },
        { name: "kp1", position: 0 },
        { name: "ki1", position: 1 },
      ]),
    ).toEqual(["kp1", "ki1", "kd1"]);
  });

  it("keeps the array form's own order where it has no positions", () => {
    expect(names([{ name: "kp1" }, { name: "ki1" }, { name: "kd1" }])).toEqual([
      "kp1",
      "ki1",
      "kd1",
    ]);
    expect(names([{ name: "z" }, { name: "b", position: 0 }, { name: "a" }])).toEqual([
      "b",
      "z",
      "a",
    ]);
  });

  it("normalizeArgSpec carries a valid position, including 0", () => {
    expect(normalizeArgSpec({ name: "kp1", position: 0 }).position).toBe(0);
    expect(normalizeArgSpec({ name: "kp1", position: 4 }).position).toBe(4);
    expect(normalizeArgSpec({ name: "kp1" }).position).toBeUndefined();
  });
});

describe("ArgSpec contract (#807)", () => {
  it("declares position as a non-negative integer in the vendored contract", () => {
    // normalizeFunctionArgs depends on this field. No YAML parser is vendored,
    // so take ArgSpec's own block: every line indented deeper than its key.
    const contract = readFileSync(
      fileURLToPath(new URL("../../../contracts/runtime-http.openapi.v0.yaml", import.meta.url)),
      "utf8",
    );
    const match = contract.match(/^ {4}ArgSpec:\n((?: {5,}.*\n)+)/m);
    expect(match, "ArgSpec not found in contract").not.toBeNull();
    expect((match as RegExpMatchArray)[1]).toMatch(
      /^ {8}position:\n {10}type: integer\n {10}minimum: 0\n/m,
    );
  });
});

describe("versionAtLeast", () => {
  it.each([
    ["0.1.45", true],
    ["0.1.46", true],
    ["0.2.0", true],
    ["1.0.0", true],
    ["v0.1.45", true],
    ["0.1.45+build.7", true],
    ["0.1.44", false],
    ["0.1.9", false],
    ["0.0.99", false],
    ["0.1.45-rc.1", false],
    ["", false],
    ["dev-build", false],
    ["0.1", false],
  ])("%s against 0.1.45 is %s", (version, expected) => {
    expect(versionAtLeast(version, "0.1.45")).toBe(expected);
  });

  it("treats a missing version as old", () => {
    expect(versionAtLeast(undefined, "0.1.45")).toBe(false);
    expect(versionAtLeast(null, "0.1.45")).toBe(false);
  });
});

describe("versionBelow (wb#831)", () => {
  it.each([
    ["0.1.44", true],
    ["0.1.45-rc.1", true],
    ["v0.1.9", true],
    ["0.1.45", false],
    ["0.10.2", false],
    ["0.1.45+build.7", false],
  ])("%s below 0.1.45 is %s", (version, expected) => {
    expect(versionBelow(version, "0.1.45")).toBe(expected);
  });

  it.each([["dev"], ["0.10.2.1"], [""], [undefined], [null]])(
    "is never below anything for a version it cannot read: %s",
    (version) => {
      expect(versionBelow(version, "0.1.45")).toBe(false);
    },
  );

  it("is never below a minimum it cannot read", () => {
    expect(versionBelow("0.1.44", "next")).toBe(false);
  });
});

describe("extractStopChain (wb#631)", () => {
  const chain = {
    state: "in_force",
    reason: "gpio0/estop/chain_open reads true",
    signal: "gpio0/estop/chain_open",
    devices: ["bread0/dcmt0", "bread0/dcmt1"],
    expectations: { "bread0/dcmt1": "reports_estop" },
    expected_losses: ["bread0/dcmt0"],
    mismatches: [
      {
        device: "bread0/dcmt1",
        expect: "reports_estop",
        reason: "bread0/dcmt1/estop reads false",
        since_epoch_ms: 1761400001500,
      },
    ],
    since_epoch_ms: 1761400000000,
  };

  it("is null without a stop chain, so Operate shows nothing new", () => {
    expect(extractStopChain({ estop: { latched: false } })).toBeNull();
    expect(extractStopChain({ stop_chain: null })).toBeNull();
    expect(extractStopChain({ stop_chain: [] })).toBeNull();
  });

  it("reads the runtime's block", () => {
    expect(extractStopChain({ stop_chain: chain })).toEqual(chain);
  });

  it("reads a state it does not know as unknown, never as clear", () => {
    expect(extractStopChain({ stop_chain: { ...chain, state: "tripped" } })?.state).toBe("unknown");
    expect(extractStopChain({ stop_chain: { ...chain, state: undefined } })?.state).toBe("unknown");
  });

  it("reads a runtime before 0.1.55, which sends neither, as no expectations and no mismatches", () => {
    const { expectations: _e, mismatches: _m, ...older } = chain;
    const read = extractStopChain({ stop_chain: older });
    expect(read?.expectations).toEqual({});
    expect(read?.mismatches).toEqual([]);
  });

  it("keeps only expectations it knows, and mismatches that name a device", () => {
    const read = extractStopChain({
      stop_chain: {
        ...chain,
        expectations: {
          "bread0/dcmt0": "power_loss",
          "bread0/dcmt1": "sometimes",
          "bread0/rlht0": 3,
        },
        mismatches: [{ reason: "no device" }, { device: "bread0/dcmt0", expect: "power_loss" }],
      },
    });
    expect(read?.expectations).toEqual({ "bread0/dcmt0": "power_loss" });
    expect(read?.mismatches).toEqual([
      { device: "bread0/dcmt0", expect: "power_loss", reason: "", since_epoch_ms: null },
    ]);
  });
});

describe("summarizeRuntimeHealth (wb#557)", () => {
  const loaded = (providers: { provider_id: string; state: string }[] = []) =>
    extractRuntimeStatus({ status: { code: "OK" }, providers });
  const estop = (latched: boolean) =>
    extractEstopStatus({ estop: { latched, software_safe_state: "hooks" } });
  const startup = (achieved: boolean) =>
    extractStartupSafeState({
      startup_safe_state: {
        on_startup: "safe_state",
        ran: true,
        software_safe_state: "hooks",
        safe_state_achieved: achieved,
        failed_actions: achieved
          ? []
          : [
              {
                device_handle: "bread0/dcmt0",
                function: "set_mode",
                success: false,
                error: "WATCHDOG_TRIP",
              },
            ],
      },
    });

  it("is OK only when nothing in the machine state needs attention", () => {
    expect(
      summarizeRuntimeHealth(
        loaded([{ provider_id: "bread0", state: "AVAILABLE" }]),
        estop(false),
        startup(true),
      ),
    ).toEqual({
      label: "OK",
      cls: "ok",
      reasons: [],
    });
  });

  it("is not OK while the software stop is latched, though the request succeeded", () => {
    const h = summarizeRuntimeHealth(loaded(), estop(true), null);
    expect(h.label).toBe("ATTENTION");
    expect(h.reasons).toEqual(["software stop latched"]);
  });

  it("is not OK when the startup safe state was not achieved", () => {
    const h = summarizeRuntimeHealth(loaded(), estop(false), startup(false));
    expect(h.label).toBe("ATTENTION");
    expect(h.reasons).toEqual(["startup safe state not achieved"]);
  });

  it("names the emergency stop, and a device it removed as stopped, not lost (wb#631)", () => {
    const status = extractRuntimeStatus({
      status: { code: "OK" },
      providers: [],
      device_loss_latched: ["bread0/dcmt0", "bread0/rlht0"],
    });
    const chain = (state: string) =>
      extractStopChain({
        stop_chain: {
          state,
          reason: "",
          signal: "gpio0/estop/chain_open",
          devices: ["bread0/dcmt0"],
          expected_losses: state === "in_force" ? ["bread0/dcmt0"] : [],
          since_epoch_ms: null,
        },
      });
    expect(summarizeRuntimeHealth(status, estop(true), null, chain("in_force")).reasons).toEqual([
      "emergency stop in force",
      "software stop latched",
      "device bread0/dcmt0 stopped by the emergency stop",
      "device bread0/rlht0 lost (latched)",
    ]);
    expect(summarizeRuntimeHealth(status, estop(true), null, chain("unknown")).reasons).toEqual([
      "emergency stop status unknown",
      "software stop latched",
      "device bread0/dcmt0 lost (latched)",
      "device bread0/rlht0 lost (latched)",
    ]);
    expect(summarizeRuntimeHealth(loaded(), estop(false), null, chain("clear"))).toEqual({
      label: "OK",
      cls: "ok",
      reasons: [],
    });
  });

  it("names each device the stop is not reaching (wb#631)", () => {
    const chain = extractStopChain({
      stop_chain: {
        state: "in_force",
        reason: "",
        signal: "gpio0/estop/chain_open",
        devices: ["bread0/dcmt0", "bread0/dcmt1"],
        expectations: { "bread0/dcmt1": "reports_estop" },
        expected_losses: [],
        mismatches: [
          {
            device: "bread0/dcmt1",
            expect: "reports_estop",
            reason: "estop reads false",
            since_epoch_ms: 1,
          },
        ],
        since_epoch_ms: null,
      },
    });
    expect(summarizeRuntimeHealth(loaded(), estop(true), null, chain).reasons).toEqual([
      "emergency stop in force",
      "stop not reaching bread0/dcmt1",
      "software stop latched",
    ]);
  });

  it("names each device latched after going unreachable", () => {
    const status = extractRuntimeStatus({
      status: { code: "OK" },
      providers: [],
      device_loss_latched: ["bread0/dcmt0", "bread0/rlht0"],
    });
    const h = summarizeRuntimeHealth(status, estop(false), null);
    expect(h.label).toBe("ATTENTION");
    expect(h.reasons).toEqual([
      "device bread0/dcmt0 lost (latched)",
      "device bread0/rlht0 lost (latched)",
    ]);
  });

  it("names each provider that is not AVAILABLE", () => {
    const h = summarizeRuntimeHealth(
      loaded([
        { provider_id: "bread0", state: "AVAILABLE" },
        { provider_id: "ezo0", state: "FAULT" },
      ]),
      null,
      null,
    );
    expect(h.reasons).toEqual(["provider ezo0 FAULT"]);
  });

  it("uses the envelope only to tell loaded from UNAVAILABLE", () => {
    expect(summarizeRuntimeHealth(null, estop(true), null).label).toBe("UNAVAILABLE");
    const failed = extractRuntimeStatus({ status: { code: "UNAVAILABLE" }, providers: [] });
    expect(summarizeRuntimeHealth(failed, null, null).label).toBe("UNAVAILABLE");
  });
});

describe("allowed_values on function args (wb#576)", () => {
  const mode = {
    name: "mode",
    type: "string",
    required: true,
    allowed_values: ["open_loop", "closed_speed"],
  };

  it("accepts a value in the set and refuses one outside it, case included", () => {
    expect(() => checkAllowedValue(mode, "closed_speed")).not.toThrow();
    expect(() => checkAllowedValue(mode, "Open_Loop")).toThrow(
      "mode must be one of open_loop, closed_speed, not 'Open_Loop'",
    );
  });

  it("leaves an unconstrained string, and a non-string arg, unchecked", () => {
    expect(() =>
      checkAllowedValue({ name: "label", type: "string", required: false }, "x"),
    ).not.toThrow();
    const count = { name: "n", type: "int64", required: true, allowed_values: ["1"] };
    expect(argAllowedValues(count)).toEqual([]);
    expect(() => checkAllowedValue(count, "2")).not.toThrow();
  });

  it("reads allowed_values through normalizeArgSpec", () => {
    const arg = normalizeArgSpec({ type: "string", allowed_values: ["a", "b"] }, "mode");
    expect(argAllowedValues(arg)).toEqual(["a", "b"]);
  });
});

describe("formatDuration and summarizeStream (wb#748)", () => {
  it.each([
    [0, "0 s"],
    [59, "59 s"],
    [60, "1 min"],
    [3725, "1 h 2 min"],
    [53720, "14 h 55 min"],
    [90000, "1 d 1 h"],
    [86400 + 59, "1 d"],
  ])("%i s reads %s", (seconds, text) => {
    expect(formatDuration(seconds)).toBe(text);
  });

  it("names each stream state", () => {
    expect(summarizeStream({ state: "connected", attempts: 0 })).toEqual({ label: "Connected", cls: "ok", detail: "" });
    expect(summarizeStream({ state: "reconnecting", attempts: 3, delay_ms: 1500 }).detail).toBe("attempt 3, retry in 2 s");
    expect(summarizeStream({ state: "stale", attempts: 0, idle_ms: 75000 }).detail).toBe("no events for 1 min 15 s");
    expect(summarizeStream({ state: "disconnected", attempts: 0 }).label).toBe("Disconnected");
  });
});

describe("startupFailuresUntripped (wb#769)", () => {
  const startup = extractStartupSafeState({
    startup_safe_state: {
      on_startup: "safe_state",
      ran: true,
      software_safe_state: "hooks",
      safe_state_achieved: false,
      failed_actions: [
        { device_handle: "bread0/dcmt0", function: "set_mode", success: false, error: "WATCHDOG_TRIP" },
        { device_handle: "bread0/rlht0", function: "set_mode", success: false, error: "WATCHDOG_TRIP" },
      ],
    },
  });
  const health = (metrics: Record<string, Record<string, string> | undefined>) =>
    extractProvidersHealth({
      providers: [
        {
          provider_id: "bread0",
          devices: Object.entries(metrics).map(([device_id, m]) => ({
            device_id,
            reported: m ? { metrics: m } : undefined,
          })),
        },
      ],
    });

  it("is true only when every failed call's device reports watchdog_tripped false", () => {
    if (!startup) throw new Error("fixture did not parse");
    const clear = { watchdog_tripped: "false" };
    expect(startupFailuresUntripped(startup, health({ dcmt0: clear, rlht0: clear }))).toBe(true);
    expect(startupFailuresUntripped(startup, health({ dcmt0: clear, rlht0: { watchdog_tripped: "true" } }))).toBe(false);
  });

  it("makes no claim for a device without the metric, or not reported at all", () => {
    if (!startup) throw new Error("fixture did not parse");
    expect(startupFailuresUntripped(startup, health({ dcmt0: { watchdog_tripped: "false" }, rlht0: {} }))).toBe(false);
    expect(startupFailuresUntripped(startup, health({ dcmt0: { watchdog_tripped: "false" } }))).toBe(false);
    expect(startupFailuresUntripped(startup, [])).toBe(false);
  });

  it("makes no claim when an action was not driven: a config failure is no trip (#816)", () => {
    const notDriven = extractStartupSafeState({
      startup_safe_state: {
        on_startup: "safe_state",
        ran: true,
        software_safe_state: "mixed",
        safe_state_achieved: false,
        failed_actions: [
          { device_handle: "bread0/dcmt0", function: "set_pwm", success: false, cause: "config", error: "no zero" },
        ],
      },
    });
    if (!notDriven) throw new Error("fixture did not parse");
    expect(startupFailuresUntripped(notDriven, health({ dcmt0: { watchdog_tripped: "false" } }))).toBe(false);
  });

  it("makes no claim when no call failed (only skipped ones)", () => {
    const skippedOnly = extractStartupSafeState({
      startup_safe_state: {
        on_startup: "safe_state",
        ran: true,
        software_safe_state: "hooks",
        safe_state_achieved: false,
        failed_actions: [],
        skipped_actions: [{ device_handle: "bread0/dcmt0", function: "set_mode", reason: "absent" }],
      },
    });
    if (!skippedOnly) throw new Error("fixture did not parse");
    expect(startupFailuresUntripped(skippedOnly, health({ dcmt0: { watchdog_tripped: "false" } }))).toBe(false);
  });

  // A cached reading (anolis-provider-sdk docs/metrics.md, wb#809) says "now"
  // only while it is recent.
  it("makes no claim from a reading older than the bound, or with an unreadable age", () => {
    if (!startup) throw new Error("fixture did not parse");
    const fresh = { watchdog_tripped: "false", watchdog_status_age_ms: String(WATCHDOG_READING_MAX_AGE_MS) };
    const old = { watchdog_tripped: "false", watchdog_status_age_ms: String(WATCHDOG_READING_MAX_AGE_MS + 1) };
    const unreadable = { watchdog_tripped: "false", watchdog_status_age_ms: "soon" };
    expect(startupFailuresUntripped(startup, health({ dcmt0: fresh, rlht0: fresh }))).toBe(true);
    expect(startupFailuresUntripped(startup, health({ dcmt0: fresh, rlht0: old }))).toBe(false);
    expect(startupFailuresUntripped(startup, health({ dcmt0: fresh, rlht0: unreadable }))).toBe(false);
  });
});

describe("watchdogReadingStale (wb#809)", () => {
  it("treats a reading with no age as current: the provider read it live", () => {
    expect(watchdogReadingStale({ watchdog_tripped: "false" })).toBeNull();
    expect(watchdogReadingStale(undefined)).toBeNull();
  });

  it("treats a reading up to the bound as current", () => {
    expect(watchdogReadingStale({ watchdog_status_age_ms: "0" })).toBeNull();
    expect(watchdogReadingStale({ watchdog_status_age_ms: String(WATCHDOG_READING_MAX_AGE_MS) })).toBeNull();
  });

  it("says how old a reading over the bound is", () => {
    expect(watchdogReadingStale({ watchdog_status_age_ms: String(WATCHDOG_READING_MAX_AGE_MS + 1) })).toBe(
      "last good read 31 s ago",
    );
    expect(watchdogReadingStale({ watchdog_status_age_ms: "125400" })).toBe("last good read 126 s ago");
  });

  it("does not trust an age that is not a non-negative integer", () => {
    for (const age of ["", "soon", "-1", "1.5", " 10"]) {
      expect(watchdogReadingStale({ watchdog_status_age_ms: age })).toBe("reading age unreadable");
    }
  });
});

describe("watchdogTrippedDevices with an old reading (wb#809)", () => {
  const providers = extractProvidersHealth({
    providers: [
      {
        provider_id: "bread0",
        devices: [
          { device_id: "dcmt0", reported: { metrics: { watchdog_tripped: "true", watchdog_status_age_ms: "600000" } } },
          { device_id: "dcmt1", reported: { metrics: { watchdog_tripped: "true" } } },
        ],
      },
    ],
  });

  it("still lists a tripped device whose reading is old, so Start stays refused", () => {
    expect(watchdogTrippedDevices(providers)).toEqual(["bread0/dcmt0", "bread0/dcmt1"]);
  });

  it("notes the age of each tripped device whose reading is not current", () => {
    expect(watchdogTripStaleNotes(providers)).toEqual({ "bread0/dcmt0": "last good read 600 s ago" });
  });
});
