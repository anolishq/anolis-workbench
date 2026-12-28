import { fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";

import { AUTOMATION_VARIANT, MANUAL_VARIANT } from "../../src/lib/canonical";
import ProfileForm from "../../src/lib/ProfileForm.svelte";
import RuntimeForm from "../../src/lib/RuntimeForm.svelte";
import Compose from "../../src/routes/Compose.svelte";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import ProviderList from "../../src/lib/ProviderList.svelte";
import type { ProviderSchemasResponse } from "../../src/lib/contracts";
import { createProjectDocument, createRuntimeStatus, jsonResponse, withProvider } from "./helpers";

const HERE = dirname(fileURLToPath(import.meta.url));

function loadEnvelope(kind: string) {
  return JSON.parse(
    readFileSync(
      resolve(HERE, `../../../anolis_workbench/schemas/providers/${kind}.config-schema.json`),
      "utf-8",
    ),
  );
}

function schemasResponseForPins(
  resolution?: ProviderSchemasResponse["resolution"],
): ProviderSchemasResponse {
  return {
    schema_version: 1,
    providers: { sim: loadEnvelope("sim"), bread: loadEnvelope("bread") },
    ...(resolution ? { resolution } : {}),
  };
}

/** What the server would answer for these pins, packaged envelopes only. */
function packagedResolution(pins: Record<string, string>): ProviderSchemasResponse["resolution"] {
  return Object.fromEntries(
    ["sim", "bread"].map((kind) => {
      const envelopeVersion = loadEnvelope(kind).provider_version as string;
      const pinned = pins[kind] ?? null;
      return [
        kind,
        {
          source: "packaged",
          exact: pinned === null || pinned === envelopeVersion,
          pinned_version: pinned,
          envelope_version: envelopeVersion,
          sha256: null,
        },
      ];
    }),
  );
}
import { reactive } from "./helpers.svelte";

describe("RuntimeForm.svelte (canonical runtime config)", () => {
  it("edits the runtime config's own fields, not a shadow document", async () => {
    const doc = reactive(createProjectDocument("demo"));
    const onChanged = vi.fn();
    render(RuntimeForm, { props: { doc, onChanged } });

    await fireEvent.change(screen.getByDisplayValue("8080"), { target: { value: "9090" } });
    await fireEvent.input(screen.getByDisplayValue("127.0.0.1"), { target: { value: "0.0.0.0" } });

    const manual = doc.variants[MANUAL_VARIANT];
    expect(manual.http?.port).toBe(9090);
    expect(manual.http?.bind).toBe("0.0.0.0");
    expect(onChanged).toHaveBeenCalled();
  });

  it("writes the runtime binary to host_paths, never into the deployed config", async () => {
    const doc = reactive(createProjectDocument("demo"));
    render(RuntimeForm, { props: { doc, onChanged: vi.fn() } });

    const inputs = screen.getAllByRole("textbox");
    const exePath = inputs[inputs.length - 1] as HTMLInputElement;
    await fireEvent.input(exePath, { target: { value: "/home/me/build/anolis-runtime" } });

    expect(doc.host_paths?.runtime_executable).toBe("/home/me/build/anolis-runtime");
    // The runtime config carries no host paths — install.sh installs the pinned
    // binary under its own prefix.
    expect(JSON.stringify(doc.variants[MANUAL_VARIANT])).not.toContain("/home/me");
  });

  it("warns when the manual variant would boot into automation", () => {
    const doc = createProjectDocument("demo");
    doc.variants[MANUAL_VARIANT].automation = { enabled: true };

    render(RuntimeForm, { props: { doc: reactive(doc), onChanged: vi.fn() } });

    // install.sh refuses this outright; catching it here beats failing at sudo.
    expect(screen.getByTestId("inertness-warning")).toBeInTheDocument();
  });

  it("offers no InfluxDB token field: the runtime reads INFLUXDB_TOKEN from its environment", () => {
    const doc = createProjectDocument("demo");
    doc.variants[MANUAL_VARIANT].telemetry = { enabled: true, influxdb: {} };

    render(RuntimeForm, { props: { doc: reactive(doc), onChanged: vi.fn() } });

    expect(screen.getByText("InfluxDB bucket")).toBeInTheDocument();
    expect(screen.queryAllByText(/token/i)).toHaveLength(0);
  });
});

describe("ProfileForm.svelte", () => {
  it("warns until every kind a variant runs is pinned", async () => {
    const doc = createProjectDocument("demo");
    withProvider(doc, "bread0", "bread", {});
    delete doc.profile.components!.providers!.bread;
    const reactiveDoc = reactive(doc);

    render(ProfileForm, { props: { doc: reactiveDoc, onChanged: vi.fn() } });

    expect(screen.getByTestId("missing-pins-warning")).toHaveTextContent("bread");

    await fireEvent.input(screen.getByLabelText("bread version"), { target: { value: "0.3.8" } });

    expect(reactiveDoc.profile.components?.providers?.bread).toEqual({
      repo: "anolishq/anolis-provider-bread",
      version: "0.3.8",
    });
    await waitFor(() => {
      expect(screen.queryByTestId("missing-pins-warning")).not.toBeInTheDocument();
    });
  });

  it("names no release in the pin placeholders, so they cannot go stale", () => {
    const doc = createProjectDocument("demo");
    withProvider(doc, "bread0", "bread", {});
    render(ProfileForm, { props: { doc: reactive(doc), onChanged: vi.fn() } });

    for (const label of ["Runtime version", "bread version"]) {
      expect(screen.getByLabelText(label).getAttribute("placeholder")).not.toMatch(/\d/);
    }
  });

  it("does not let the machine_id be edited", () => {
    const doc = reactive(createProjectDocument("demo"));
    render(ProfileForm, { props: { doc, onChanged: vi.fn() } });

    // It is the deploy identity: install.sh keys the installed directory and
    // every config path token on it.
    expect(screen.getByLabelText("Machine ID")).toHaveAttribute("readonly");
  });
});

describe("Compose.svelte (variants)", () => {
  it("adds automation as a SEPARATE variant, leaving manual inert", async () => {
    const doc = reactive(createProjectDocument("demo"));
    render(Compose, {
      props: {
        projectName: "demo",
        system: doc,
        providerSchemas: null,
        runtimeStatus: createRuntimeStatus(),
        onDirty: vi.fn(),
        onSaved: vi.fn(),
      },
    });

    // The behaviour tree is authored outside the workbench, so the control asks
    // for its path rather than inventing one that isn't there.
    await fireEvent.click(screen.getByRole("button", { name: /Automation variant/ }));
    await fireEvent.input(screen.getByPlaceholderText("behaviors/main.xml"), {
      target: { value: "behaviors/main.xml" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "Add" }));

    // Before #255 the composer set automation on its ONLY config, and install.sh
    // rejected every such deploy for having a non-inert manual variant.
    expect(doc.variants[AUTOMATION_VARIANT].automation).toEqual({
      enabled: true,
      behavior_tree: "../anolis-projects/projects/demo/behaviors/main.xml",
    });
    expect(doc.variants[MANUAL_VARIANT].automation).toEqual({ enabled: false });
    expect(doc.profile.runtime_profiles[AUTOMATION_VARIANT]).toBe(
      "config/anolis-runtime.automation.yaml",
    );
    expect(doc.profile.behaviors).toEqual(["behaviors/main.xml"]);
  });

  it("sends the whole document on save, so unknown keys survive", async () => {
    const doc = createProjectDocument("demo");
    // A key the workbench has no model for must round-trip untouched.
    doc.variants[MANUAL_VARIANT].experimental_knob = { deep: true };
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse(200, { ok: true }),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(Compose, {
      props: {
        projectName: "demo",
        system: reactive(doc),
        providerSchemas: null,
        runtimeStatus: createRuntimeStatus(),
        onDirty: vi.fn(),
        onSaved: vi.fn(),
      },
    });

    await fireEvent.click(screen.getByRole("button", { name: "Save" }));

    // Compose also asks the server to resolve the pins (#784); find the save.
    const isSave = (call: unknown[]) => (call[1] as RequestInit | undefined)?.method === "PUT";
    await waitFor(() => expect(fetchMock.mock.calls.some(isSave)).toBe(true));
    const body = JSON.parse(String(fetchMock.mock.calls.find(isSave)?.[1]?.body));
    expect(body.variants.manual.experimental_knob).toEqual({ deep: true });
    expect(body.profile.machine_id).toBe("demo");
  });
});

describe("Compose.svelte (automation variant is reversible)", () => {
  it("removes the variant and its behaviour reference again", async () => {
    const doc = reactive(createProjectDocument("demo"));
    render(Compose, {
      props: {
        projectName: "demo",
        system: doc,
        providerSchemas: null,
        runtimeStatus: createRuntimeStatus(),
        onDirty: vi.fn(),
        onSaved: vi.fn(),
      },
    });

    await fireEvent.click(screen.getByRole("button", { name: /Automation variant/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(doc.variants[AUTOMATION_VARIANT]).toBeDefined();

    await fireEvent.click(screen.getByRole("button", { name: /Remove automation variant/ }));

    // A dangling behaviours reference blocks EVERY deploy of the project, so
    // undoing has to take the profile entry with it.
    expect(doc.variants[AUTOMATION_VARIANT]).toBeUndefined();
    expect(doc.profile.runtime_profiles[AUTOMATION_VARIANT]).toBeUndefined();
    expect(doc.profile.behaviors).toBeUndefined();
  });
});

describe("regressions found reviewing the fixes", () => {
  it("removing the automation variant clears behaviours at ANY path depth", async () => {
    // Reconstructing the relpath by counting segments only worked for a
    // two-deep path; anything else left the behaviour declared with no variant
    // using it, which blocks the save AND every deploy, unclearable from the UI.
    for (const rel of ["behaviors/main.xml", "behaviors/sub/dir/tree.xml", "tree.xml"]) {
      const doc = reactive(createProjectDocument("demo"));
      const { unmount } = render(Compose, {
        props: {
          projectName: "demo",
          system: doc,
          providerSchemas: null,
          runtimeStatus: createRuntimeStatus(),
          onDirty: vi.fn(),
          onSaved: vi.fn(),
        },
      });

      await fireEvent.click(screen.getByRole("button", { name: /Automation variant/ }));
      await fireEvent.input(screen.getByPlaceholderText("behaviors/main.xml"), {
        target: { value: rel },
      });
      await fireEvent.click(screen.getByRole("button", { name: "Add" }));
      expect(doc.profile.behaviors).toEqual([rel]);

      await fireEvent.click(screen.getByRole("button", { name: /Remove automation variant/ }));
      expect(doc.profile.behaviors, `left dangling for ${rel}`).toBeUndefined();
      unmount();
    }
  });

  it("clearing the CORS box omits the key instead of writing an invalid []", async () => {
    // The runtime schema requires a non-empty list when http is enabled, so []
    // makes the project unsaveable with an error naming neither rule nor fix.
    const doc = reactive(createProjectDocument("demo"));
    doc.variants[MANUAL_VARIANT].http!.cors_allowed_origins = ["http://localhost:3000"];
    // Scope to THIS render: other suites in this file mount Compose, which
    // renders a RuntimeForm of its own.
    const { container } = render(RuntimeForm, { props: { doc, onChanged: vi.fn() } });

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    expect(textarea.value).toContain("http://localhost:3000");
    await fireEvent.input(textarea, { target: { value: "  \n  " } });

    // Assert on the serialized form: a Svelte $state proxy still answers
    // `toHaveProperty` for a deleted key, but the value that gets PUT does not.
    expect(Object.keys(doc.variants[MANUAL_VARIANT].http ?? {})).not.toContain(
      "cors_allowed_origins",
    );
  });
});

describe("component pins are authored data", () => {
  it("changing a provider's kind does not drop the old kind's pin", async () => {
    // A pin carries `repo` — a fork or an air-gapped mirror. Dropping it means
    // a later re-pin silently substitutes the upstream repo.
    const doc = createProjectDocument("demo");
    withProvider(doc, "sim0", "sim", { provider: { name: "sim0" } });
    doc.profile.components!.providers!.sim = {
      repo: "myorg/anolis-provider-sim",
      version: "0.9.1",
    };
    const reactiveDoc = reactive(doc);

    render(ProviderList, {
      props: { doc: reactiveDoc, providerSchemas: schemasResponseForPins(), onChanged: vi.fn() },
    });

    const kindSelect = document.querySelector(".provider-kind-select") as HTMLSelectElement;
    await fireEvent.change(kindSelect, { target: { value: "bread" } });

    expect(reactiveDoc.profile.components?.providers?.sim).toEqual({
      repo: "myorg/anolis-provider-sim",
      version: "0.9.1",
    });
  });
});

describe("project warnings", () => {
  it("are shown for an authored project, not just an imported one", () => {
    // The migrator records what it could NOT carry — a dropped provider, an
    // automation variant left behind. Those are authored projects, so rendering
    // warnings only for imports meant real data loss had no surface at all.
    const doc = createProjectDocument("demo");
    doc.warnings = ["Provider 'ezo0' has no kind; it was dropped from the migrated project."];

    render(Compose, {
      props: {
        projectName: "demo",
        system: reactive(doc),
        providerSchemas: null,
        runtimeStatus: createRuntimeStatus(),
        onDirty: vi.fn(),
        onSaved: vi.fn(),
      },
    });

    expect(screen.getByTestId("project-warnings")).toHaveTextContent("ezo0");
  });
});

describe("stale component pins", () => {
  it("are surfaced with a way to remove them", async () => {
    // install.sh downloads a binary for EVERY pin and fails the bundle when the
    // release is missing, so a pin no variant runs is a hard deploy failure —
    // and it used to have no editor at all.
    const doc = createProjectDocument("demo");
    withProvider(doc, "sim0", "sim", { provider: { name: "sim0" } });
    doc.profile.components!.providers!.ezo = {
      repo: "anolishq/anolis-provider-ezo",
      version: "0.3.4",
    };
    const reactiveDoc = reactive(doc);

    render(ProfileForm, { props: { doc: reactiveDoc, onChanged: vi.fn() } });

    expect(screen.getByTestId("stale-pin-ezo")).toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: /Remove pin/ }));

    expect(reactiveDoc.profile.components?.providers?.ezo).toBeUndefined();
    // The pin a variant DOES run is untouched.
    expect(reactiveDoc.profile.components?.providers?.sim).toBeDefined();
  });
});

describe("a pin of an imported kind deploys from its recorded repo (#785)", () => {
  function importedResolution(repo: string): ProviderSchemasResponse["resolution"] {
    return {
      ...packagedResolution({}),
      sim: {
        source: "sideloaded",
        exact: true,
        pinned_version: null,
        envelope_version: "0.1.0",
        sha256: "ab".repeat(32),
        repo,
      },
    };
  }

  function pinSim(doc: ReturnType<typeof reactive<ReturnType<typeof createProjectDocument>>>, repo: string) {
    render(ProfileForm, {
      props: { doc, providerSchemas: schemasResponseForPins(importedResolution(repo)), onChanged: vi.fn() },
    });
    const input = document.querySelector("#pin-sim") as HTMLInputElement;
    return fireEvent.input(input, { target: { value: "0.1.0" } });
  }

  it("seeds a new pin's repo from the import", async () => {
    const doc = createProjectDocument("demo");
    withProvider(doc, "sim0", "sim", {});
    delete doc.profile.components!.providers!.sim;
    const reactiveDoc = reactive(doc);
    await pinSim(reactiveDoc, "example/anolis-provider-sim");
    expect(reactiveDoc.profile.components?.providers?.sim).toEqual({
      repo: "example/anolis-provider-sim",
      version: "0.1.0",
    });
  });

  it("keeps a repo the pin already names", async () => {
    const doc = createProjectDocument("demo");
    withProvider(doc, "sim0", "sim", {});
    doc.profile.components!.providers!.sim = { repo: "myorg/anolis-provider-sim", version: "0.0.9" };
    const reactiveDoc = reactive(doc);
    await pinSim(reactiveDoc, "example/anolis-provider-sim");
    expect(reactiveDoc.profile.components?.providers?.sim?.repo).toBe("myorg/anolis-provider-sim");
  });
});

describe("provider schema version skew (#283)", () => {
  /**
   * Read the version off the envelope rather than hardcoding it: a routine
   * schema-sync PR bumps `provider_version`, and a test pinned to the old
   * literal would fail for a reason that has nothing to do with the feature.
   */
  function packagedVersion(kind: string): string {
    const version = schemasResponseForPins().providers[kind]?.provider_version;
    if (!version) throw new Error(`vendored ${kind} envelope has no provider_version`);
    return version;
  }

  /** A version guaranteed to differ from whatever is currently vendored. */
  function olderThanPackaged(kind: string): string {
    return `${packagedVersion(kind)}-older`;
  }

  function skewedDoc(pin = olderThanPackaged("bread")) {
    const doc = createProjectDocument("demo");
    withProvider(doc, "bread0", "bread", {});
    // A machine commissioned before the packaged envelope was synced — the
    // live case: deployed rigs run an older bread than the workbench ships.
    doc.profile.components!.providers!.bread = {
      repo: "anolishq/anolis-provider-bread",
      version: pin,
    };
    return reactive(doc);
  }

  it("names both versions when the server says the pin disagrees with its envelope", () => {
    render(ProfileForm, {
      props: {
        doc: skewedDoc(),
        providerSchemas: schemasResponseForPins(packagedResolution({ bread: olderThanPackaged("bread") })),
        onChanged: vi.fn(),
      },
    });

    const warning = screen.getByTestId("schema-skew-bread");
    expect(warning).toHaveTextContent(packagedVersion("bread"));
    expect(warning).toHaveTextContent(olderThanPackaged("bread"));
  });

  it("follows the pin as it is edited, with no save (#784)", async () => {
    // Compose asks the server to resolve the pins whenever one changes; the
    // note, the label and the form all follow its answer.
    const imported = loadEnvelope("bread");
    imported.provider_version = olderThanPackaged("bread");
    imported.schema.properties.only_in_the_import = { type: "string", title: "Only in the import" };
    const pinsSeen: Record<string, string>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const pins = JSON.parse(String(init?.body)).pins as Record<string, string>;
        pinsSeen.push(pins);
        const reply = schemasResponseForPins(packagedResolution(pins));
        if (pins.bread === olderThanPackaged("bread")) {
          reply.providers.bread = imported;
          reply.resolution!.bread = {
            source: "sideloaded",
            exact: true,
            pinned_version: pins.bread,
            envelope_version: pins.bread,
            sha256: "ab".repeat(32),
          };
        }
        return jsonResponse(200, reply);
      }),
    );
    const doc = skewedDoc("0.0.1");
    render(Compose, {
      props: {
        projectName: "demo",
        system: doc,
        providerSchemas: schemasResponseForPins(),
        runtimeStatus: createRuntimeStatus(),
        onDirty: vi.fn(),
        onSaved: vi.fn(),
      },
    });

    // A pin nothing satisfies: the packaged form, and the skew note.
    expect(await screen.findByTestId("schema-skew-bread")).toHaveTextContent(packagedVersion("bread"));
    expect(screen.queryByText("Only in the import")).not.toBeInTheDocument();

    // The imported version: its own form, labelled, and no skew.
    await fireEvent.input(screen.getByLabelText("bread version"), {
      target: { value: olderThanPackaged("bread") },
    });
    expect(await screen.findByTestId("schema-imported-bread")).toHaveTextContent("abababababab");
    expect(screen.getByText("Only in the import")).toBeInTheDocument();
    expect(screen.queryByTestId("schema-skew-bread")).not.toBeInTheDocument();

    // The packaged version: the packaged form, unlabelled.
    await fireEvent.input(screen.getByLabelText("bread version"), {
      target: { value: packagedVersion("bread") },
    });
    await waitFor(() => expect(screen.queryByText("Only in the import")).not.toBeInTheDocument());
    expect(screen.queryByTestId("schema-imported-bread")).not.toBeInTheDocument();
    expect(screen.queryByTestId("schema-skew-bread")).not.toBeInTheDocument();
    expect(pinsSeen.map((p) => p.bread)).toEqual([
      "0.0.1",
      olderThanPackaged("bread"),
      packagedVersion("bread"),
    ]);
  });

  it("keeps the app-wide schemas when the resolve reply isn't schemas", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, { ok: true })));
    const doc = reactive(
      withProvider(createProjectDocument("demo"), "bread0", "bread", {
        provider: { name: "bread0" },
        hardware: {},
        discovery: { mode: "scan" },
        devices: [],
      }),
    );
    render(Compose, {
      props: {
        projectName: "demo",
        system: doc,
        providerSchemas: schemasResponseForPins(),
        runtimeStatus: createRuntimeStatus(),
        onDirty: vi.fn(),
        onSaved: vi.fn(),
      },
    });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByPlaceholderText("/dev/i2c-1 or mock://name")).toBeInTheDocument();
  });

  it("keeps the app-wide schemas, and says nothing about skew, when resolving fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(500, { error: "boom" })));
    render(Compose, {
      props: {
        projectName: "demo",
        system: skewedDoc(),
        providerSchemas: schemasResponseForPins(),
        runtimeStatus: createRuntimeStatus(),
        onDirty: vi.fn(),
        onSaved: vi.fn(),
      },
    });
    expect(await screen.findByLabelText("bread version")).toBeInTheDocument();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.queryByTestId("schema-skew-bread")).not.toBeInTheDocument();
  });

  it("stays quiet when the schemas could not be loaded", () => {
    // Nothing to compare against is not the same as agreement, but a warning
    // the user cannot act on is worse than none.
    render(ProfileForm, { props: { doc: skewedDoc(), providerSchemas: null, onChanged: vi.fn() } });

    expect(screen.queryByTestId("schema-skew-bread")).not.toBeInTheDocument();
  });

  it("warns on a pin no variant runs, where the backend also warns", () => {
    // The backend keys skew on declared providers; this loop keys on variant
    // commands. Without this the user gets a project-level warning naming a
    // kind whose only field on screen is a readonly stale-pin input.
    const doc = createProjectDocument("demo");
    withProvider(doc, "sim0", "sim", {});
    doc.profile.components!.providers!.sim = {
      repo: "anolishq/anolis-provider-sim",
      version: packagedVersion("sim"),
    };
    doc.profile.components!.providers!.bread = {
      repo: "anolishq/anolis-provider-bread",
      version: olderThanPackaged("bread"),
    };

    render(ProfileForm, {
      props: {
        doc: reactive(doc),
        providerSchemas: schemasResponseForPins(
          packagedResolution({ sim: packagedVersion("sim"), bread: olderThanPackaged("bread") }),
        ),
        onChanged: vi.fn(),
      },
    });

    expect(screen.getByTestId("stale-pin-bread")).toBeInTheDocument();
    expect(screen.getByTestId("schema-skew-bread")).toHaveTextContent(packagedVersion("bread"));
  });

  it("stays quiet when the pin matches", () => {
    const doc = createProjectDocument("demo");
    withProvider(doc, "sim0", "sim", {});
    doc.profile.components!.providers!.sim = {
      repo: "anolishq/anolis-provider-sim",
      version: packagedVersion("sim"),
    };

    render(ProfileForm, {
      props: { doc: reactive(doc), providerSchemas: schemasResponseForPins(), onChanged: vi.fn() },
    });

    expect(screen.queryByTestId("schema-skew-sim")).not.toBeInTheDocument();
  });
});

describe("Compose.svelte — removing a variant removes the providers only it ran (#554)", () => {
  it("leaves no trace of a provider added while the automation variant was selected", async () => {
    const doc = reactive(withProvider(createProjectDocument("demo"), "sim0", "sim"));
    render(Compose, {
      props: {
        projectName: "demo",
        system: doc,
        providerSchemas: schemasResponseForPins(),
        runtimeStatus: createRuntimeStatus(),
        onDirty: vi.fn(),
        onSaved: vi.fn(),
      },
    });

    await fireEvent.click(screen.getByRole("button", { name: /Automation variant/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await fireEvent.change(screen.getByRole("combobox", { name: "Kind for the new provider" }), {
      target: { value: "bread" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "+ Add Provider" }));
    expect(doc.variants[AUTOMATION_VARIANT].providers?.map((p) => p.id)).toEqual(["sim0", "bread0"]);

    await fireEvent.click(screen.getByRole("button", { name: /Remove automation variant/ }));

    const saved = JSON.stringify(doc);
    expect(saved).not.toContain("bread0");
    // sim0 is still run by the manual variant, so it stays.
    expect(Object.keys(doc.providers)).toEqual(["sim0"]);
    expect(Object.keys(doc.profile.providers)).toEqual(["sim0"]);
    expect(Object.keys(doc.host_paths?.providers ?? {})).toEqual(["sim0"]);
  });

  // pump0 and pump1 run only in the automation variant, whose own entry goes with it.
  function docWithPump() {
    const doc = withProvider(createProjectDocument("demo"), "sim0", "sim");
    doc.variants[AUTOMATION_VARIANT] = {
      automation: { enabled: true, behavior_tree: "../p/behaviors/main.xml" },
      health: { excluded_signals: [{ device_handle: "pump0/m", signals: ["s"] }] },
    };
    withProvider(doc, "pump0", "sim", {}, { variant: AUTOMATION_VARIANT });
    withProvider(doc, "pump1", "sim", {}, { variant: AUTOMATION_VARIANT });
    doc.profile.validation = { expected_providers: ["sim0", "pump0"] };
    return doc;
  }

  async function removeVariant(doc: ReturnType<typeof docWithPump>) {
    const onDirty = vi.fn();
    render(Compose, {
      props: {
        projectName: "demo",
        system: doc,
        providerSchemas: schemasResponseForPins(),
        runtimeStatus: createRuntimeStatus(),
        onDirty,
        onSaved: vi.fn(),
      },
    });
    await fireEvent.click(screen.getByRole("button", { name: /Remove automation variant/ }));
    return onDirty;
  }

  it("asks nothing when no entry outside the variant names them (#1061)", async () => {
    const doc = reactive(docWithPump());
    await removeVariant(doc);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(JSON.stringify(doc)).not.toContain("pump0");
  });

  it("lists the entries that would still name them, and asks first (#1061)", async () => {
    const plain = docWithPump();
    plain.profile.operator = {
      readings: [
        { signal: "sim0/m/s", label: "Sim" },
        { signal: "pump0/m/s", label: "Pump" },
      ],
    };
    const doc = reactive(plain);
    const before = JSON.stringify(doc);
    const onDirty = await removeVariant(doc);

    const dialog = screen.getByRole("dialog", { name: "Remove the automation variant?" });
    expect(dialog).toHaveTextContent("removes pump0, pump1, which only this variant runs");
    expect(
      within(dialog)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["profile: operator.readings[1].signal (pump0/m/s)"]);
    await fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(JSON.stringify(doc)).toBe(before);
    expect(onDirty).not.toHaveBeenCalled();

    await fireEvent.click(screen.getByRole("button", { name: /Remove automation variant/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Remove variant" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(doc.variants[AUTOMATION_VARIANT]).toBeUndefined();
    expect(Object.keys(doc.providers)).toEqual(["sim0"]);
    expect(doc.profile.validation).toEqual({ expected_providers: ["sim0"] });
    expect(doc.profile.operator?.readings?.[1].signal).toBe("pump0/m/s");
    expect(onDirty).toHaveBeenCalled();
  });
});

describe("Compose.svelte — a failed save shows untouched required fields (#578)", () => {
  it("reports an empty required provider field after a failed save, not before", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(422, { error: "Validation failed", errors: [] })),
    );
    const doc = reactive(
      withProvider(createProjectDocument("demo"), "bread0", "bread", {
        provider: { name: "bread0" },
        hardware: {},
        discovery: { mode: "scan" },
        devices: [],
      }),
    );
    render(Compose, {
      props: {
        projectName: "demo",
        system: doc,
        providerSchemas: schemasResponseForPins(),
        runtimeStatus: createRuntimeStatus(),
        onDirty: vi.fn(),
        onSaved: vi.fn(),
      },
    });

    const bus = await screen.findByPlaceholderText("/dev/i2c-1 or mock://name");
    expect(bus).not.toHaveAttribute("aria-invalid");

    await fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(bus).toHaveAttribute("aria-invalid", "true"));
  });
});
