import { fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ProjectSummary, RuntimeStatus } from "../../src/lib/contracts";
import Home from "../../src/routes/Home.svelte";
import { createProjectDocument, jsonResponse, pathFromInput } from "./helpers";

// wb#579: rename, copy and delete a project from Home's list.

const AUTHORED: ProjectSummary = { name: "alpha", authored: true, meta: {} };
const IMPORTED: ProjectSummary = {
  name: "rig",
  authored: false,
  meta: { imported_from: "/src/rig" },
};
const INSTALLED: ProjectSummary = {
  name: "machine",
  authored: false,
  meta: { installed_from: "/opt/anolis" },
};

interface Call {
  method: string;
  path: string;
  body: unknown;
}

function setup(
  reply: Response = jsonResponse(200, { ok: true }),
  status: RuntimeStatus | null = null,
) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      if (method === "GET")
        return Promise.resolve(jsonResponse(200, createProjectDocument("machine")));
      calls.push({
        method,
        path: pathFromInput(input),
        body: init.body ? JSON.parse(String(init.body)) : null,
      });
      return Promise.resolve(reply);
    }),
  );
  const onNavigate = vi.fn();
  const onProjectsRefreshed = vi.fn();
  render(Home, {
    props: {
      projects: [AUTHORED, IMPORTED, INSTALLED],
      templates: [],
      runtimeStatus: status,
      onNavigate,
      onProjectsRefreshed,
    },
  });
  return { calls, onNavigate, onProjectsRefreshed };
}

const button = (name: string) => screen.getByRole("button", { name });
const dialog = () => screen.getByRole("dialog");
const inDialog = (name: string) => within(dialog()).getByRole("button", { name });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Home's project actions (#579)", () => {
  it("offers each project what can be done with it", () => {
    setup();
    for (const name of ["Rename alpha", "Duplicate alpha", "Delete alpha"]) button(name);
    for (const name of ["Rename rig", "Edit a copy of rig", "Delete rig"]) button(name);
    // The installed project comes back at every start, so it can only be copied.
    button("Edit a copy of machine");
    expect(screen.queryByRole("button", { name: "Rename machine" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete machine" })).toBeNull();
  });

  it("deletes a project made here only once its name is typed", async () => {
    const { calls, onProjectsRefreshed } = setup();
    await fireEvent.click(button("Delete alpha"));
    expect(dialog()).toHaveTextContent("It cannot be undone");
    expect(dialog()).toHaveTextContent("there may be no other copy");
    expect(inDialog("Delete")).toBeDisabled();

    const input = within(dialog()).getByRole("textbox");
    await fireEvent.input(input, { target: { value: "alph" } });
    await fireEvent.keyDown(input, { key: "Enter" });
    expect(inDialog("Delete")).toBeDisabled();
    expect(calls).toEqual([]);

    await fireEvent.input(input, { target: { value: "alpha" } });
    await fireEvent.click(inDialog("Delete"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls).toEqual([{ method: "DELETE", path: "/api/projects/alpha", body: null }]);
    expect(onProjectsRefreshed).toHaveBeenCalledOnce();
  });

  it("deletes an import on a confirm, naming the source it leaves alone", async () => {
    const { calls } = setup();
    await fireEvent.click(button("Delete rig"));
    expect(dialog()).toHaveTextContent("/src/rig, which is not touched");
    expect(within(dialog()).queryByRole("textbox")).toBeNull();
    await fireEvent.click(inDialog("Delete"));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ method: "DELETE", path: "/api/projects/rig" });
  });

  it("does nothing when a delete is cancelled", async () => {
    const { calls, onProjectsRefreshed } = setup();
    await fireEvent.click(button("Delete rig"));
    await fireEvent.click(inDialog("Cancel"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls).toEqual([]);
    expect(onProjectsRefreshed).not.toHaveBeenCalled();
  });

  it("renames, saying the machine ID stays, and refuses a bad or unchanged name", async () => {
    const { calls } = setup();
    await fireEvent.click(button("Rename rig"));
    expect(dialog()).toHaveTextContent("The machine ID stays the same");
    const input = within(dialog()).getByRole("textbox", { name: "New name" });
    expect(input).toHaveValue("rig");
    expect(inDialog("Rename")).toBeDisabled();
    await fireEvent.input(input, { target: { value: "no spaces" } });
    expect(inDialog("Rename")).toBeDisabled();
    await fireEvent.input(input, { target: { value: "rig-2" } });
    await fireEvent.click(inDialog("Rename"));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      method: "POST",
      path: "/api/projects/rig/rename",
      body: { new_name: "rig-2" },
    });
  });

  it("edits a copy of an import, warning that comments are lost, then opens it", async () => {
    const { calls, onNavigate } = setup(jsonResponse(201, { authored: true, save_blockers: [] }));
    await fireEvent.click(button("Edit a copy of rig"));
    expect(dialog()).toHaveTextContent("Comments in the config files are lost in the copy");
    expect(dialog()).toHaveTextContent("runtime.name");
    await fireEvent.click(inDialog("Make the copy"));
    await waitFor(() => expect(onNavigate).toHaveBeenCalledWith("/projects/rig-copy/compose"));
    expect(calls[0]).toEqual({
      method: "POST",
      path: "/api/projects/rig/duplicate",
      body: { new_name: "rig-copy", editable: true },
    });
  });

  it("duplicates a project made here without the comments warning", async () => {
    const { calls } = setup(jsonResponse(201, { authored: true }));
    await fireEvent.click(button("Duplicate alpha"));
    expect(dialog()).not.toHaveTextContent("Comments");
    await fireEvent.click(inDialog("Duplicate"));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).toEqual({ new_name: "alpha-copy" });
  });

  it("says what a copy still needs before it can be saved", async () => {
    const blocker = {
      source: "s",
      code: "provider.unknown_kind",
      path: "$",
      message: "Import adafruit",
    };
    const { onNavigate } = setup(jsonResponse(201, { authored: true, save_blockers: [blocker] }));
    await fireEvent.click(button("Edit a copy of rig"));
    await fireEvent.click(inDialog("Make the copy"));
    await waitFor(() => expect(dialog()).toHaveTextContent("rig-copy can't be saved yet"));
    expect(dialog()).toHaveTextContent("Import adafruit");
    expect(onNavigate).not.toHaveBeenCalled();
    await fireEvent.click(inDialog("Open the copy"));
    expect(onNavigate).toHaveBeenCalledWith("/projects/rig-copy/compose");
  });

  it("shows the server's reasons when a copy is refused, and stays open", async () => {
    const errors = [{ source: "canonical", code: "c", path: "$", message: "not a deploy token" }];
    const { onNavigate } = setup(
      jsonResponse(400, { error: "can't be copied for editing", code: "not_editable", errors }),
    );
    await fireEvent.click(button("Edit a copy of rig"));
    await fireEvent.click(inDialog("Make the copy"));
    await waitFor(() => expect(dialog()).toHaveTextContent("can't be copied for editing"));
    expect(dialog()).toHaveTextContent("not a deploy token");
    expect(onNavigate).not.toHaveBeenCalled();
    // Pressing the button disabled it, which drops focus to the page (found in a browser).
    await fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("holds rename and delete while the project runs from here", () => {
    setup(undefined, { running: true, active_project: "alpha" } as RuntimeStatus);
    expect(button("Rename alpha")).toBeDisabled();
    expect(button("Delete alpha")).toBeDisabled();
    expect(button("Delete alpha")).toHaveAttribute(
      "title",
      expect.stringContaining("Stop it first"),
    );
    expect(button("Duplicate alpha")).toBeEnabled();
    expect(button("Delete rig")).toBeEnabled();
  });

  it("does not hold them for a runtime the workbench did not launch", () => {
    // It may be attributed to the wrong project (#559), and the server allows it.
    setup(undefined, { running: true, external: true, active_project: "rig" } as RuntimeStatus);
    expect(button("Delete rig")).toBeEnabled();
  });
});
