import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";

import Commission from "../../src/routes/Commission.svelte";
import Operate from "../../src/routes/Operate.svelte";
import { fullReply, reads, replySchema } from "../runtime-contract";
import { createProjectDocument, createRuntimeStatus, jsonResponse, pathFromInput } from "./helpers";

// wb#1073: setup.ts checks every field a component reads from a runtime reply
// against the contract. The other tests give the replies they need, so these
// give each screen every field the contract has, and it reads what it can.

const RUNNING = { running: true, active_project: "demo" };

function fullRuntime(replies: Record<string, (reply: Record<string, unknown>) => void> = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = pathFromInput(input);
      if (path === "/api/status")
        return jsonResponse(200, { ...createRuntimeStatus(), ...RUNNING });
      const schema = path.startsWith("/v0/") && replySchema(init?.method ?? "GET", path, "ok");
      if (!schema) return jsonResponse(200, {});
      const reply = fullReply(...schema) as Record<string, unknown>;
      if (reply.status) reply.status = { code: "OK", message: "ok" };
      replies[path.split("?")[0]]?.(reply);
      return jsonResponse(200, reply);
    }),
  );
}

beforeEach(() => reads.known.clear());

describe("the runtime contract", () => {
  it("has every field Operate reads", async () => {
    // A device with a signal of every type the workbench knows.
    const types = ["double", "int64", "uint64", "bool", "string", "bytes"];
    fullRuntime({
      "/v0/state/p0/d0": (reply) => {
        const [signal] = reply.values as Record<string, unknown>[];
        reply.values = types.map((type) => ({
          ...signal,
          signal_id: type,
          value: { ...(signal.value as object), type },
        }));
      },
      // The runtime says why only when there was nothing to drive.
      "/v0/estop": (reply) => {
        reply.software_safe_state = "none";
        reply.actions = [];
      },
    });
    render(Operate, {
      props: { projectName: "demo", system: createProjectDocument("demo"), runtimeStatus: RUNNING },
    });

    await waitFor(() => {
      for (const field of [
        "RuntimeStatusResponse.device_loss_latched",
        "StopChainMismatch.device",
        "StartupSafeStateStatus.failed_actions",
        "EstopAction.cause",
        "SignalValue.quality",
        ...types.map((type) => `TypedValue.${type === "bytes" ? "base64" : type}`),
        "ArgSpec.unit",
        "ParameterDefinition.source",
        "AutomationVersion.digest",
        "AutomationCallFailure.last_error",
        "ProviderHealth.lifecycle_state",
        "ProviderDeviceHealth.reported",
        "ReportedDeviceHealth.metrics",
      ])
        expect([...reads.known]).toContain(field);
    });
    await fireEvent.click(await screen.findByRole("button", { name: /^SOFTWARE STOP/ }));
    await waitFor(() => expect([...reads.known]).toContain("EstopResponse.warning"));
  });

  it("has every field Commission reads", async () => {
    fullRuntime();
    render(Commission, {
      props: {
        projectName: "demo",
        system: createProjectDocument("demo"),
        runtimeStatus: { ...createRuntimeStatus(), ...RUNNING },
        commissionRunningForCurrent: true,
      },
    });

    await waitFor(() => {
      for (const field of [
        "RuntimeStatusResponse.mode",
        "RuntimeStatusResponse.uptime_seconds",
        "RuntimeStatusResponse.polling_interval_ms",
        "RuntimeStatusResponse.device_count",
        "ProviderHealth.state",
        "ProviderHealth.lifecycle_state",
        "ProviderHealth.last_seen_ago_ms",
      ])
        expect([...reads.known]).toContain(field);
    });
  });
});
