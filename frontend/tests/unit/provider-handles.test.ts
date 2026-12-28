import { describe, expect, it } from "vitest";

import type { ProjectDocument } from "../../src/lib/contracts";
import { entriesNaming, renameHandles } from "../../src/lib/provider-handles";

// Every place a handle can sit, on the provider in question (`a`) and on one
// whose ID only starts the same (`a1`).
function docNaming(a: string): ProjectDocument {
  const call = (device: string) => ({ device_handle: device, function_name: "stop" });
  const need = (signal: string) => ({ signal, equals: true, message: "m" });
  return {
    profile: {
      machine_id: "rig",
      operator: {
        readings: [{ signal: `${a}/d/s`, label: "l" }],
        run: { start: { mode: "AUTO", require: [need(`${a}/d/s`)] } },
        experiment: { start: { mode: "AUTO", require: [need(`${a}/d/s`)] } },
        actions: [{ label: "l", parameter: "p", require: [need("a1/d/s"), need(`${a}/d/s`)] }],
        trip_recovery: [{ device: `${a}/d`, after_clear: [] }],
      },
    },
    variants: {
      manual: {
        safety: {
          safe_state: { hooks: [call("a1/d"), call(`${a}/d`)], setpoints: [call(`${a}/d`)] },
          stop_chain: {
            status: { signal: `${a}/d/s` },
            devices: [`${a}/d`, "a1/d", { handle: `${a}/d2`, expect: "power_loss" }],
          },
        },
        health: { excluded_signals: [{ device_handle: `${a}/d`, signals: ["a/x"] }] },
        polling: { min_rates: [{ device_handle: `${a}/d`, signal_id: "s", min_hz: 1 }] },
      },
      automation: {
        automation: {
          mode_transition_hooks: {
            before_transition: [{ calls: [call(`${a}/d`)] }],
            after_transition: [{ calls: [call("a1/d"), call(`${a}/d`)] }],
          },
        },
      },
    },
  } as unknown as ProjectDocument;
}

describe("provider handles", () => {
  it("lists every entry that names the provider, and no other provider's", () => {
    expect(entriesNaming(docNaming("a"), "a")).toEqual([
      "manual: safety.safe_state.hooks[1].device_handle (a/d)",
      "manual: safety.safe_state.setpoints[0].device_handle (a/d)",
      "manual: safety.stop_chain.status.signal (a/d/s)",
      "manual: safety.stop_chain.devices[0] (a/d)",
      "manual: safety.stop_chain.devices[2].handle (a/d2)",
      "manual: health.excluded_signals[0].device_handle (a/d)",
      "manual: polling.min_rates[0].device_handle (a/d)",
      "automation: automation.mode_transition_hooks.before_transition[0].calls[0].device_handle (a/d)",
      "automation: automation.mode_transition_hooks.after_transition[0].calls[1].device_handle (a/d)",
      "profile: operator.readings[0].signal (a/d/s)",
      "profile: operator.run.start.require[0].signal (a/d/s)",
      "profile: operator.experiment.start.require[0].signal (a/d/s)",
      "profile: operator.actions[0].require[1].signal (a/d/s)",
      "profile: operator.trip_recovery[0].device (a/d)",
    ]);
  });

  it("renames them all and nothing else", () => {
    const doc = docNaming("a");
    renameHandles(doc, "a", "b");
    expect(doc).toEqual(docNaming("b"));
  });

  it("takes a config with none of the sections, or a malformed one", () => {
    const doc = {
      profile: { machine_id: "rig" },
      variants: { manual: {}, odd: { safety: "x", health: { excluded_signals: {} }, polling: [] } },
    } as unknown as ProjectDocument;
    expect(entriesNaming(doc, "a")).toEqual([]);
  });
});
