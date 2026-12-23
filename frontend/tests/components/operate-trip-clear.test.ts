import { fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

import Operate from "../../src/routes/Operate.svelte";
import { createProjectDocument, jsonResponse, pathFromInput } from "./helpers";

// wb#572: after downtime bread's boards come up WATCHDOG_TRIP. Operate lists
// each tripped board and walks the operator through clearing it, one
// confirmed step at a time: release the software stop, MANUAL (skipped
// without an automation layer), clear_watchdog_trip, and on a board with
// brakes, release them. Nothing is called until the operator clicks.

const RUNNING = { running: true, active_project: "demo" };

const bool = (name: string) => ({ name, type: "bool", required: true });
const CAPS: Record<string, unknown> = {
  dcmt0: {
    capabilities: {
      signals: [],
      functions: [
        {
          function_id: 2,
          name: "set_brake",
          category: "ACTUATE",
          args: [bool("motor1_brake"), bool("motor2_brake")],
        },
        { function_id: 6, name: "clear_watchdog_trip", category: "CONFIG", args: [] },
        {
          function_id: 3,
          name: "set_mode",
          category: "CONFIG",
          args: [{ name: "mode", type: "string", required: true }],
        },
        {
          function_id: 8,
          name: "set_limits",
          category: "CONFIG",
          args: {
            upper: { type: "double", required: true, position: 1 },
            lower: { type: "double", required: true, position: 0 },
          },
        },
        {
          // #838: an argument named after an Object.prototype member.
          function_id: 9,
          name: "tag",
          category: "CONFIG",
          args: [
            { name: "constructor", type: "string", required: false },
            { name: "value", type: "string", required: true },
          ],
        },
        {
          // wb#937: a required and an optional bool.
          function_id: 10,
          name: "set_output",
          category: "ACTUATE",
          args: [bool("enable"), { name: "invert", type: "bool", required: false }],
        },
      ],
    },
  },
  rlht0: {
    capabilities: {
      signals: [],
      functions: [{ function_id: 7, name: "clear_watchdog_trip", category: "CONFIG", args: [] }],
    },
  },
};
const CLEAR_ID: Record<string, number> = { dcmt0: 6, rlht0: 7 };

// The machine profile declares what follows the clear (wb#750); the panel
// knows nothing about brakes itself.
const BRAKES_AFTER_CLEAR = {
  trip_recovery: [
    {
      device: "bread0/dcmt0",
      after_clear: [
        {
          label: "Release both brakes",
          function: "set_brake",
          args: { motor1_brake: false, motor2_brake: false },
          confirm: true,
        },
      ],
    },
  ],
};

interface Post {
  path: string;
  body: Record<string, unknown> | null;
}

/** A runtime with the latch, the mode and each board's trip, recording every POST. */
function fakeRuntime(
  opts: {
    latched?: boolean;
    mode?: string;
    automation?: boolean;
    tripped?: Record<string, boolean>;
    /** Each board's watchdog_status_age_ms; a board left out reports none. */
    ageMs?: Record<string, number>;
    startup?: Record<string, unknown>;
    /** The profile's operator block; default: dcmt0's brakes released after the clear. */
    operator?: Record<string, unknown> | null;
    onCall?: (body: Record<string, unknown>) => Response | null;
  } = {},
) {
  const rt = {
    latched: opts.latched ?? true,
    mode: opts.mode ?? "AUTO",
    automation: opts.automation ?? true,
    tripped: { dcmt0: true, rlht0: false, ...opts.tripped } as Record<string, boolean>,
    posts: [] as Post[],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = pathFromInput(input);
      const body =
        typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      if (init?.method === "POST") rt.posts.push({ path, body });
      if (path === "/api/status") return jsonResponse(200, RUNNING);
      if (path === "/v0/runtime/status")
        return jsonResponse(200, {
          status: { code: "OK" },
          version: "0.1.55",
          mode: rt.mode,
          providers: [],
          device_count: 2,
          estop: {
            latched: rt.latched,
            software_safe_state: "hooks",
            latched_at_epoch_ms: rt.latched ? 1_700_000_000_000 : null,
            uncovered_actuating_functions: 0,
          },
          ...(opts.startup ? { startup_safe_state: opts.startup } : {}),
        });
      if (path === "/v0/mode") {
        if (!rt.automation)
          return jsonResponse(503, {
            status: { code: "UNAVAILABLE", message: "Automation layer not enabled" },
          });
        if (init?.method === "POST") rt.mode = String(body?.mode);
        return jsonResponse(200, { status: { code: "OK" }, mode: rt.mode });
      }
      if (path === "/v0/estop/clear" && init?.method === "POST") {
        rt.latched = false;
        return jsonResponse(200, { status: { code: "OK" }, latched: false });
      }
      if (path === "/v0/providers/health")
        return jsonResponse(200, {
          providers: [
            {
              provider_id: "bread0",
              state: "AVAILABLE",
              devices: ["dcmt0", "rlht0"].map((id) => ({
                device_id: id,
                health: "OK",
                reported: {
                  state: "OK",
                  metrics: {
                    watchdog_tripped: String(rt.tripped[id]),
                    ...(opts.ageMs?.[id] !== undefined
                      ? { watchdog_status_age_ms: String(opts.ageMs[id]) }
                      : {}),
                  },
                },
              })),
            },
          ],
        });
      if (path === "/v0/devices")
        return jsonResponse(200, {
          devices: [
            { provider_id: "bread0", device_id: "dcmt0", display_name: "Drive", type: "dcmt" },
            { provider_id: "bread0", device_id: "rlht0", display_name: "Heater", type: "rlht" },
          ],
        });
      const caps = path.match(/^\/v0\/devices\/bread0\/(\w+)\/capabilities$/);
      if (caps) return jsonResponse(200, CAPS[caps[1]]);
      if (path === "/v0/call" && init?.method === "POST" && body) {
        const answer = opts.onCall?.(body);
        if (answer) return answer;
        const device = String(body.device_id);
        if (body.function_id === CLEAR_ID[device]) rt.tripped[device] = false;
        return jsonResponse(200, { status: { code: "OK" } });
      }
      return jsonResponse(200, {});
    }),
  );
  const doc = createProjectDocument("demo");
  const operator = opts.operator === undefined ? BRAKES_AFTER_CLEAR : opts.operator;
  if (operator) doc.profile = { ...doc.profile, operator };
  render(Operate, { props: { projectName: "demo", system: doc, runtimeStatus: RUNNING } });
  return rt;
}

const trips = () => screen.getByTestId("watchdog-trips");
const panel = () => screen.getByTestId("trip-clear");
const step = (n: number) => within(panel()).getByTestId(`trip-step-${n}`);
// A step's button is enabled once what it depends on has loaded; press it then.
async function press(n: number, name: string) {
  const button = await within(step(n)).findByRole("button", { name });
  await waitFor(() => expect(button).toBeEnabled());
  await fireEvent.click(button);
}
const actionPosts = (rt: { posts: Post[] }) =>
  rt.posts.filter(
    (p) => p.path === "/v0/call" || p.path === "/v0/mode" || p.path === "/v0/estop/clear",
  );

afterEach(() => vi.unstubAllGlobals());

describe("Operate.svelte — a guided clear for watchdog-tripped boards (wb#572)", () => {
  it("says the trip on the machine line, and the stop row stays about the stop (wb#692, wb#748)", async () => {
    fakeRuntime({ latched: false, mode: "MANUAL", tripped: { dcmt0: true } });
    expect(await screen.findByTestId("watchdog-trips")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("machine-line")).toHaveTextContent("tripped"));
    expect(screen.getByTestId("estop-state").textContent?.trim()).toBe("Stop ready");
  });

  it("lists only the tripped boards, badges them, and calls nothing on its own", async () => {
    const rt = fakeRuntime({ tripped: { dcmt0: true, rlht0: false } });

    expect(await screen.findByTestId("watchdog-trips")).toBeInTheDocument();
    expect(within(trips()).getByText("bread0/dcmt0")).toBeInTheDocument();
    expect(within(trips()).queryByText("bread0/rlht0")).not.toBeInTheDocument();
    expect(await screen.findAllByTestId("device-watchdog-tripped")).toHaveLength(1);

    await fireEvent.click(
      within(trips()).getByRole("button", { name: "Clear the watchdog trip on bread0/dcmt0…" }),
    );
    await waitFor(() => expect(panel()).toBeInTheDocument());
    expect(actionPosts(rt)).toEqual([]);
  });

  it("keeps the trips list out of the device list's button reset (wb#691)", async () => {
    fakeRuntime({ tripped: { dcmt0: true } });
    // `.operate-list li button` strips a button to bare text for the device
    // list; the trips list's "Clear trip…" buttons must keep .btn-secondary.
    const list = (await screen.findByTestId("watchdog-trips")).querySelector("ul");
    expect(list).not.toBeNull();
    expect(list?.classList.contains("operate-list")).toBe(false);
    expect(list?.classList.contains("operate-trip-list")).toBe(true);
  });

  it("walks a DCMT through release, MANUAL, the clear and the brakes, each step confirmed and in order", async () => {
    const rt = fakeRuntime();
    await fireEvent.click(
      await screen.findByRole("button", { name: "Clear the watchdog trip on bread0/dcmt0…" }),
    );
    await within(panel()).findByTestId("trip-step-4");

    // With the latch read, nothing later can run before the step it depends on.
    await waitFor(() =>
      expect(
        within(step(1)).getByRole("button", { name: "Release the software stop…" }),
      ).toBeEnabled(),
    );
    expect(within(step(2)).getByRole("button", { name: "Set MANUAL" })).toBeDisabled();
    expect(within(step(3)).getByRole("button", { name: "Clear the trip" })).toBeDisabled();

    // 1. The release takes two clicks, as the stop card's clear does.
    await press(1, "Release the software stop…");
    expect(actionPosts(rt)).toEqual([]);
    await press(1, "Confirm release: re-enables actuation");
    await waitFor(() => expect(step(1)).toHaveTextContent("Done"));

    // 2. MANUAL.
    await press(2, "Set MANUAL");
    await waitFor(() => expect(step(2)).toHaveTextContent("Done"));

    // 3. The clear.
    await press(3, "Clear the trip");
    await waitFor(() => expect(step(3)).toHaveTextContent("Done"));

    // 4. The brakes: an actuating call, so it takes two clicks too.
    await press(4, "Release both brakes…");
    expect(actionPosts(rt)).toHaveLength(3);
    await press(4, "Confirm: Release both brakes");
    await waitFor(() => expect(step(4)).toHaveTextContent("Done"));

    expect(actionPosts(rt)).toEqual([
      { path: "/v0/estop/clear", body: null },
      { path: "/v0/mode", body: { mode: "MANUAL" } },
      {
        path: "/v0/call",
        body: { provider_id: "bread0", device_id: "dcmt0", function_id: 6, args: {} },
      },
      {
        path: "/v0/call",
        body: {
          provider_id: "bread0",
          device_id: "dcmt0",
          function_id: 2,
          args: {
            motor1_brake: { type: "bool", bool: false },
            motor2_brake: { type: "bool", bool: false },
          },
        },
      },
    ]);
    // The board is no longer listed once the runtime stops reporting it tripped.
    await waitFor(() =>
      expect(within(trips()).queryByText("bread0/dcmt0")).not.toBeInTheDocument(),
    );
    expect(panel()).toHaveTextContent("command it again");
  });

  it("can leave the brakes on", async () => {
    const rt = fakeRuntime({ latched: false, mode: "MANUAL" });
    await fireEvent.click(
      await screen.findByRole("button", { name: "Clear the watchdog trip on bread0/dcmt0…" }),
    );
    await press(3, "Clear the trip");
    await waitFor(() => expect(step(3)).toHaveTextContent("Done"));
    await press(4, "Skip");

    expect(step(4)).toHaveTextContent("Skipped");
    expect(actionPosts(rt).filter((p) => p.body?.function_id === 2)).toEqual([]);
  });

  // wb#750: nothing after the clear is hard-coded.
  it("offers no step after the clear without a profile entry, though the device has set_brake", async () => {
    const rt = fakeRuntime({ latched: false, mode: "MANUAL", operator: null });
    await fireEvent.click(
      await screen.findByRole("button", { name: "Clear the watchdog trip on bread0/dcmt0…" }),
    );
    await press(3, "Clear the trip");
    await waitFor(() => expect(step(3)).toHaveTextContent("Done"));

    expect(within(panel()).queryByTestId("trip-step-4")).not.toBeInTheDocument();
    expect(panel()).toHaveTextContent("command it again");
    expect(actionPosts(rt).map((p) => p.body?.function_id)).toEqual([6]);
  });

  it("runs the profile's steps in order, typing each argument from the function's spec", async () => {
    const rt = fakeRuntime({
      latched: false,
      mode: "MANUAL",
      operator: {
        trip_recovery: [
          {
            device: "bread0/dcmt0",
            after_clear: [
              { label: "Back to open loop", function: "set_mode", args: { mode: "open_loop" } },
              {
                label: "Release both brakes",
                function: "set_brake",
                args: { motor1_brake: false, motor2_brake: false },
              },
            ],
          },
        ],
      },
    });
    await fireEvent.click(
      await screen.findByRole("button", { name: "Clear the watchdog trip on bread0/dcmt0…" }),
    );
    await press(3, "Clear the trip");
    await waitFor(() => expect(step(3)).toHaveTextContent("Done"));
    // In order: the second waits for the first.
    expect(
      await within(step(5)).findByRole("button", { name: "Release both brakes" }),
    ).toBeDisabled();
    await press(4, "Back to open loop");
    await waitFor(() => expect(step(4)).toHaveTextContent("Done"));
    await press(5, "Release both brakes");
    await waitFor(() => expect(step(5)).toHaveTextContent("Done"));

    expect(
      actionPosts(rt)
        .slice(1)
        .map((p) => p.body?.args),
    ).toEqual([
      { mode: { type: "string", string: "open_loop" } },
      { motor1_brake: { type: "bool", bool: false }, motor2_brake: { type: "bool", bool: false } },
    ]);
  });

  it("sends a step's arguments by name when the function declares them out of name order (#807)", async () => {
    const rt = fakeRuntime({
      latched: false,
      mode: "MANUAL",
      operator: {
        trip_recovery: [
          {
            device: "bread0/dcmt0",
            after_clear: [
              { label: "Set limits", function: "set_limits", args: { upper: 10, lower: 2 } },
            ],
          },
        ],
      },
    });
    await fireEvent.click(
      await screen.findByRole("button", { name: "Clear the watchdog trip on bread0/dcmt0…" }),
    );
    await press(3, "Clear the trip");
    await waitFor(() => expect(step(3)).toHaveTextContent("Done"));
    await press(4, "Set limits");
    await waitFor(() => expect(step(4)).toHaveTextContent("Done"));

    expect(
      actionPosts(rt)
        .slice(1)
        .map((p) => p.body?.args),
    ).toEqual([{ upper: { type: "double", double: 10 }, lower: { type: "double", double: 2 } }]);
  });

  // #838: a step that does not supply an argument leaves it unsupplied, even
  // when its name is an Object.prototype member such as constructor.
  it("does not send an inherited value for an argument the step does not supply", async () => {
    const rt = fakeRuntime({
      latched: false,
      mode: "MANUAL",
      operator: {
        trip_recovery: [
          {
            device: "bread0/dcmt0",
            after_clear: [{ label: "Tag it", function: "tag", args: { value: "x" } }],
          },
        ],
      },
    });
    await fireEvent.click(
      await screen.findByRole("button", { name: "Clear the watchdog trip on bread0/dcmt0…" }),
    );
    await press(3, "Clear the trip");
    await waitFor(() => expect(step(3)).toHaveTextContent("Done"));
    await press(4, "Tag it");
    await waitFor(() => expect(step(4)).toHaveTextContent("Done"));

    expect(
      actionPosts(rt)
        .slice(1)
        .map((p) => p.body?.args),
    ).toEqual([{ value: { type: "string", string: "x" } }]);
  });

  // Review of #875: the machine-profile schema lets a bool argument be a
  // boolean, a number or a string. "true" and 1 used to be sent as false and
  // the step shown Done.
  it.each([
    [true, true],
    ["true", true],
    [1, true],
    [false, false],
    ["false", false],
    [0, false],
  ])("sends a profile's bool given as %j as %j", async (given, sent) => {
    const rt = fakeRuntime({
      latched: false,
      mode: "MANUAL",
      operator: {
        trip_recovery: [
          {
            device: "bread0/dcmt0",
            after_clear: [
              {
                label: "Set brakes",
                function: "set_brake",
                args: { motor1_brake: given, motor2_brake: given },
              },
            ],
          },
        ],
      },
    });
    await fireEvent.click(
      await screen.findByRole("button", { name: "Clear the watchdog trip on bread0/dcmt0…" }),
    );
    await press(3, "Clear the trip");
    await waitFor(() => expect(step(3)).toHaveTextContent("Done"));
    await press(4, "Set brakes");
    await waitFor(() => expect(step(4)).toHaveTextContent("Done"));
    expect(
      actionPosts(rt)
        .slice(1)
        .map((p) => p.body?.args),
    ).toEqual([
      { motor1_brake: { type: "bool", bool: sent }, motor2_brake: { type: "bool", bool: sent } },
    ]);
  });

  it("refuses a profile's bool that is neither true nor false, and sends nothing", async () => {
    const rt = fakeRuntime({
      latched: false,
      mode: "MANUAL",
      operator: {
        trip_recovery: [
          {
            device: "bread0/dcmt0",
            after_clear: [
              {
                label: "Set brakes",
                function: "set_brake",
                args: { motor1_brake: "yes", motor2_brake: 2 },
              },
            ],
          },
        ],
      },
    });
    await fireEvent.click(
      await screen.findByRole("button", { name: "Clear the watchdog trip on bread0/dcmt0…" }),
    );
    await press(3, "Clear the trip");
    await waitFor(() => expect(step(3)).toHaveTextContent("Done"));
    await press(4, "Set brakes");

    expect(
      await within(step(4)).findByText(/set_brake: motor1_brake must be true or false, not "yes"/),
    ).toBeInTheDocument();
    expect(step(4)).not.toHaveTextContent("Done");
    expect(actionPosts(rt).map((p) => p.body?.function_id)).toEqual([6]);
  });

  it("refuses a step that leaves out a required bool, and sends nothing (wb#937)", async () => {
    const rt = fakeRuntime({
      latched: false,
      mode: "MANUAL",
      operator: {
        trip_recovery: [
          {
            device: "bread0/dcmt0",
            after_clear: [
              { label: "Set brakes", function: "set_brake", args: { motor1_brake: true } },
            ],
          },
        ],
      },
    });
    await fireEvent.click(
      await screen.findByRole("button", { name: "Clear the watchdog trip on bread0/dcmt0…" }),
    );
    await press(3, "Clear the trip");
    await waitFor(() => expect(step(3)).toHaveTextContent("Done"));
    await press(4, "Set brakes");

    expect(
      await within(step(4)).findByText(/Missing required argument: motor2_brake/),
    ).toBeInTheDocument();
    expect(step(4)).not.toHaveTextContent("Done");
    expect(actionPosts(rt).map((p) => p.body?.function_id)).toEqual([6]);
  });

  it("leaves out an optional bool the step does not give, so the provider's default applies (wb#937)", async () => {
    const rt = fakeRuntime({
      latched: false,
      mode: "MANUAL",
      operator: {
        trip_recovery: [
          {
            device: "bread0/dcmt0",
            after_clear: [{ label: "Enable", function: "set_output", args: { enable: true } }],
          },
        ],
      },
    });
    await fireEvent.click(
      await screen.findByRole("button", { name: "Clear the watchdog trip on bread0/dcmt0…" }),
    );
    await press(3, "Clear the trip");
    await waitFor(() => expect(step(3)).toHaveTextContent("Done"));
    await press(4, "Enable");
    await waitFor(() => expect(step(4)).toHaveTextContent("Done"));
    expect(
      actionPosts(rt)
        .slice(1)
        .map((p) => p.body?.args),
    ).toEqual([{ enable: { type: "bool", bool: true } }]);
  });

  it("refuses a step whose argument the function doesn't take, and sends nothing", async () => {
    const rt = fakeRuntime({
      latched: false,
      mode: "MANUAL",
      operator: {
        trip_recovery: [
          {
            device: "bread0/dcmt0",
            after_clear: [{ label: "Release", function: "set_brake", args: { brake1: false } }],
          },
        ],
      },
    });
    await fireEvent.click(
      await screen.findByRole("button", { name: "Clear the watchdog trip on bread0/dcmt0…" }),
    );
    await press(3, "Clear the trip");
    await waitFor(() => expect(step(3)).toHaveTextContent("Done"));
    await press(4, "Release");

    expect(
      await within(step(4)).findByText(/set_brake takes no argument brake1/),
    ).toBeInTheDocument();
    expect(actionPosts(rt).map((p) => p.body?.function_id)).toEqual([6]);
  });

  it("says so when the device has no function the profile names", async () => {
    fakeRuntime({
      latched: false,
      mode: "MANUAL",
      tripped: { dcmt0: false, rlht0: true },
      operator: {
        trip_recovery: [
          { device: "bread0/rlht0", after_clear: [{ label: "Release", function: "set_brake" }] },
        ],
      },
    });
    await fireEvent.click(
      await screen.findByRole("button", { name: "Clear the watchdog trip on bread0/rlht0…" }),
    );
    expect(
      await within(step(4)).findByText("This device offers no set_brake function."),
    ).toBeInTheDocument();
  });

  it("skips MANUAL when the runtime has no automation layer, and never posts a mode", async () => {
    const rt = fakeRuntime({ automation: false });
    await fireEvent.click(
      await screen.findByRole("button", { name: "Clear the watchdog trip on bread0/dcmt0…" }),
    );
    await waitFor(() => expect(step(2)).toHaveTextContent("Skipped"));
    expect(step(2)).toHaveTextContent("Automation layer not enabled");
    // MANUAL needs nothing here, so only the latch holds the clear back.
    await waitFor(() =>
      expect(
        within(step(1)).getByRole("button", { name: "Release the software stop…" }),
      ).toBeEnabled(),
    );
    expect(await within(step(3)).findByRole("button", { name: "Clear the trip" })).toBeDisabled();

    await press(1, "Release the software stop…");
    await press(1, "Confirm release: re-enables actuation");
    await press(3, "Clear the trip");
    await waitFor(() => expect(step(3)).toHaveTextContent("Done"));
    expect(rt.posts.some((p) => p.path === "/v0/mode")).toBe(false);
  });

  it("offers no brake step on a board without set_brake (RLHT)", async () => {
    const rt = fakeRuntime({
      latched: false,
      mode: "MANUAL",
      tripped: { dcmt0: false, rlht0: true },
    });
    await fireEvent.click(
      await screen.findByRole("button", { name: "Clear the watchdog trip on bread0/rlht0…" }),
    );
    await press(3, "Clear the trip");
    await waitFor(() => expect(step(3)).toHaveTextContent("Done"));

    expect(within(panel()).queryByTestId("trip-step-4")).not.toBeInTheDocument();
    expect(actionPosts(rt)).toEqual([
      {
        path: "/v0/call",
        body: { provider_id: "bread0", device_id: "rlht0", function_id: 7, args: {} },
      },
    ]);
  });

  // wb#769: the runtime reports what safety.on_startup did until it restarts,
  // so after the trips that refused it are cleared, the warning must say it
  // is about the start, and that the devices no longer report a trip.
  const refusedAtStartup = {
    on_startup: "safe_state",
    ran: true,
    software_safe_state: "hooks",
    safe_state_achieved: false,
    failed_actions: ["dcmt0", "rlht0"].map((id) => ({
      device_handle: `bread0/${id}`,
      function: "set_mode",
      success: false,
      error: "SET command refused: WATCHDOG_TRIP",
    })),
  };

  it("says the startup warning is about the start, while the boards are still tripped (wb#769)", async () => {
    fakeRuntime({
      latched: false,
      mode: "MANUAL",
      tripped: { dcmt0: true, rlht0: true },
      startup: refusedAtStartup,
    });
    const chip = await screen.findByTestId("estop-startup");
    await screen.findByTestId("watchdog-trips");
    expect(chip).toHaveTextContent("⚠ At startup, safe state not achieved");
    expect(chip).not.toHaveTextContent("no trip reported now");
  });

  it("says no trip is reported now once every refused board is cleared (wb#769)", async () => {
    fakeRuntime({
      latched: false,
      mode: "MANUAL",
      tripped: { dcmt0: false, rlht0: false },
      startup: refusedAtStartup,
    });
    const chip = await screen.findByTestId("estop-startup");
    await waitFor(() => expect(chip).toHaveTextContent("· no trip reported now"));
    await fireEvent.click(screen.getByRole("button", { name: "About the startup safe state" }));
    expect(
      screen.getByText(/stays until it restarts; a restart re-applies the safe state/),
    ).toBeInTheDocument();
    // One text node per sentence, so read the whole detail: the space between them is easy to lose (wb#773).
    const detail = screen.getByText(/stays until it restarts/).closest("[id]") as HTMLElement;
    expect(detail.textContent?.replace(/\s+/g, " ")).toContain(
      "a restart re-applies the safe state. None of the devices whose calls failed reports a watchdog trip now.",
    );
  });

  // wb#830: a cause "config" entry is planned from the config, so a restart
  // fails the same way; the note must send the operator to the config.
  it("says to fix the config, not restart, when a startup action could not be planned (wb#830)", async () => {
    fakeRuntime({
      latched: false,
      mode: "MANUAL",
      tripped: { dcmt0: false },
      startup: {
        on_startup: "safe_state",
        ran: true,
        software_safe_state: "zero",
        safe_state_achieved: false,
        skipped_actions: [],
        failed_actions: [
          {
            device_handle: "bread0/dcmt0",
            function: "set_flag",
            success: false,
            error: "cannot zero required non-numeric argument 'enable'",
            cause: "config",
          },
        ],
      },
    });
    await screen.findByTestId("estop-startup");
    await fireEvent.click(screen.getByRole("button", { name: "About the startup safe state" }));
    const detail = screen.getByText(/from the runtime's last start/).closest("[id]") as HTMLElement;
    const text = detail.textContent?.replace(/\s+/g, " ") ?? "";
    expect(text).not.toContain("a restart re-applies the safe state");
    expect(text).toContain("a restart fails the same way until safety.safe_state is fixed");
    expect(within(detail).getByTestId("safe-state-fix")).toBeInTheDocument();
  });

  it("makes no 'no trip now' claim from an old reading (wb#809)", async () => {
    fakeRuntime({
      latched: false,
      mode: "MANUAL",
      tripped: { dcmt0: false, rlht0: false },
      ageMs: { dcmt0: 1000, rlht0: 120_000 },
      startup: refusedAtStartup,
    });
    const chip = await screen.findByTestId("estop-startup");
    // The health poll has landed once Provider Health lists bread0; only then
    // does the absence below mean anything.
    await waitFor(() =>
      expect(within(screen.getByTestId("provider-health")).getByText(/bread0/)).toBeInTheDocument(),
    );
    expect(chip).toHaveTextContent("⚠ At startup, safe state not achieved");
    expect(chip).not.toHaveTextContent("no trip reported now");
  });

  it("keeps an old trip in the list, with its age (wb#809)", async () => {
    fakeRuntime({
      latched: false,
      mode: "MANUAL",
      tripped: { dcmt0: true, rlht0: true },
      ageMs: { dcmt0: 600_000 },
    });
    await screen.findByTestId("watchdog-trips");
    await waitFor(() => expect(within(trips()).getByText("bread0/rlht0")).toBeInTheDocument());
    expect(within(trips()).getByText("bread0/dcmt0")).toBeInTheDocument();
    expect(within(trips()).getByTestId("trip-stale-bread0/dcmt0")).toHaveTextContent(
      "last good read 600 s ago",
    );
    expect(within(trips()).queryByTestId("trip-stale-bread0/rlht0")).not.toBeInTheDocument();
    // The device list's badge carries the same age, and only for the old one.
    await waitFor(() => expect(screen.getAllByTestId("device-watchdog-tripped")).toHaveLength(2));
    const stale = screen.getAllByTestId("device-watchdog-stale");
    expect(stale).toHaveLength(1);
    expect(stale[0]).toHaveTextContent("last good read 600 s ago");
  });

  it("shows a refused clear and leaves the step to retry", async () => {
    fakeRuntime({
      latched: false,
      mode: "MANUAL",
      onCall: () =>
        jsonResponse(409, {
          status: { code: "FAILED_PRECONDITION", message: "Actuation latched by e-stop" },
        }),
    });
    await fireEvent.click(
      await screen.findByRole("button", { name: "Clear the watchdog trip on bread0/dcmt0…" }),
    );
    await press(3, "Clear the trip");

    expect(
      await within(step(3)).findByText(
        "Refused: the software stop latch holds actuation. Clear it with Clear latch… above.",
      ),
    ).toBeInTheDocument();
    expect(step(3)).not.toHaveTextContent("Done");
    expect(within(step(3)).getByRole("button", { name: "Clear the trip" })).toBeEnabled();
    expect(within(panel()).queryByTestId("trip-step-4")).toBeInTheDocument();
    expect(within(step(4)).getByRole("button", { name: "Release both brakes…" })).toBeDisabled();
  });
});
