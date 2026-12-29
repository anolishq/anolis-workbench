import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchJson } from "../../src/lib/api";
import { DEFAULT_SSE_EVENT_TYPES } from "../../src/lib/operate-events";
import {
  contract,
  contractValues,
  contractView,
  fullReply,
  type ReadRecorder,
  recordSent,
  replySchema,
  type Schema,
} from "../runtime-contract";

// wb#1073. The component tests check the fields read (components/setup.ts);
// these check the values the code compares with, and the checker itself.

describe("the fields used from a copy", () => {
  // These readers copy the whole record, and a screen reads the copy, which the
  // component tests cannot see unless their reply has the field.
  it.each<[string, string[]]>([
    ["ParameterDefinition", ["value", "min", "max", "allowed_values", "source"]], // extractParameters
    ["SignalValue", ["signal_id", "value", "quality"]], // extractDeviceStateValues
    ["FunctionSpec", ["actuating"]], // normalizeFunctionSpecs
  ])("%s has them", (schema, used) => {
    const declared = Object.keys(contract.components.schemas[schema].properties ?? {});
    expect(used.filter((field) => !declared.includes(field))).toEqual([]);
  });
});

describe("the values the code compares with", () => {
  it.each<[string, string[]]>([
    ["RuntimeStatusProvider.state", ["AVAILABLE"]],
    ["ProviderHealth.state", ["AVAILABLE", "UNAVAILABLE"]],
    ["ProviderDeviceHealth.health", ["OK", "WARNING"]],
    ["StopChainStatus.state", ["in_force", "clear", "unknown"]],
    ["StopChainStatus.expectations.*", ["power_loss", "reports_estop"]],
    ["StopChainMismatch.expect", ["power_loss", "reports_estop"]],
    ["StartupSafeStateStatus.on_startup", ["leave", "safe_state"]],
    ["EstopAction.cause", ["config"]],
    ["SignalValue.quality", ["OK", "STALE", "UNAVAILABLE", "FAULT"]],
    ["ValueType", ["double", "int64", "uint64", "bool", "string", "bytes"]],
    ["ParameterDefinition.type", ["double", "int64", "bool", "string"]],
    ["ParameterDefinition.source", ["default", "operator"]],
    [
      "AutomationStatusResponse.execution_status",
      ["idle", "running", "blocked", "failed", "completed", "unknown"],
    ],
    ["Run.state", ["open"]],
    ["RunCloseRequest.close_reason", ["operator_stop"]],
  ])("%s has them", (field, compared) => {
    const values = contractValues(field);
    expect(compared.filter((value) => !values.includes(value))).toEqual([]);
  });

  it("names every event Operate listens for", () => {
    // The contract lists the events in prose only.
    const prose = contract.paths["/v0/events"]?.get.description ?? "";
    const list = prose.match(/Event types: ([^`]*)/)?.[1];
    expect(list, "the list of events in GET /v0/events").toBeDefined();
    const listed: string[] = list?.match(/[a-z_]{5,}/g) ?? [];
    expect(DEFAULT_SSE_EVENT_TYPES.filter((name) => !listed.includes(name))).toEqual([]);
  });
});

describe("a refusal", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is shown with the reason where the contract has it", async () => {
    // fetchJson reads this itself, before the component tests' check.
    const reply = fullReply(...(replySchema("POST", "/v0/call", "error") as [Schema, string]));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(reply), { status: 409 })),
    );
    // fullReply gives a text field its own name as its value.
    await expect(fetchJson("/v0/call")).rejects.toThrow(/^message$/);
  });
});

describe("contractView", () => {
  const schema: Schema = {
    properties: {
      name: { type: "string" },
      list: { type: "array", items: { properties: { id: { type: "string" } } } },
      byName: { type: "object", additionalProperties: { properties: { id: {} } } },
      maybe: { oneOf: [{ type: "null" }, { properties: { id: {} } }] },
      free: { type: "object" },
    },
    additionalProperties: false,
  };
  function view(value: unknown) {
    const reads: ReadRecorder = { known: new Set(), unknown: new Set() };
    return { reply: contractView(value, schema, "Reply", reads) as any, reads };
  }

  it("passes the values through and records a field the schema has", () => {
    const { reply, reads } = view({ name: "a", list: [{ id: "b" }] });
    expect(reply.name).toBe("a");
    expect(reply.list[0].id).toBe("b");
    expect([...reads.known]).toEqual(["Reply.name", "Reply.list", "Reply.list[].id"]);
    expect([...reads.unknown]).toEqual([]);
  });

  it("records a field it does not have, at every depth, sent or not", () => {
    const { reply, reads } = view({
      nmae: 1,
      list: [{ di: 1 }],
      byName: { any: { di: 1 } },
      maybe: { di: 1 },
    });
    void reply.nmae;
    void reply.absent;
    void ("asked" in reply);
    void reply.list[0].di;
    void reply.byName.any.di;
    void reply.maybe.di;
    expect([...reads.unknown]).toEqual([
      "Reply.nmae",
      "Reply.absent",
      "Reply.asked",
      "Reply.list[].di",
      "Reply.byName.*.di",
      "Reply.maybe.di",
    ]);
  });

  it("takes any field of an object the schema does not describe", () => {
    const { reply, reads } = view({ free: { any: { thing: 1 } } });
    expect(reply.free.any.thing).toBe(1);
    expect([...reads.unknown]).toEqual([]);
  });
});

describe("replySchema", () => {
  it("finds the reply to a path with ids and a query", () => {
    expect(replySchema("GET", "/v0/runs?limit=1", "ok")?.[1]).toBe("RunsListResponse");
    expect(replySchema("GET", "/v0/state/p0/d0", "ok")?.[1]).toBe("DeviceStateResponse");
    expect(replySchema("POST", "/v0/estop", "ok")?.[1]).toBe("EstopResponse");
    expect(replySchema("POST", "/v0/estop", "error")?.[1]).toBe("ErrorResponse");
    expect(replySchema("GET", "/v0/none", "ok")).toBeNull();
  });
});

describe("recordSent", () => {
  const sent = (path: string, body: unknown) => {
    const reads: ReadRecorder = { known: new Set(), unknown: new Set() };
    recordSent("POST", path, body, reads);
    return [...reads.unknown];
  };

  it("records what the runtime's request does not have", () => {
    const call = { provider_id: "p0", device_id: "d0", function_id: 1 };
    const args = { power: { type: "double", double: 1 } };
    expect(sent("/v0/call", { ...call, args })).toEqual([]);
    expect(sent("/v0/call", { ...call, fn: 1, args: { power: { kind: "double" } } })).toEqual([
      "CallRequest.fn",
      "TypedValue.kind",
    ]);
    expect(sent("/v0/none", {})).toEqual(["the body of POST /v0/none"]);
  });
});
