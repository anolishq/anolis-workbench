import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { describe, expect, it, type Mock, vi } from "vitest";

import { AUTOMATION_VARIANT, MANUAL_VARIANT, variantRelpath } from "../../src/lib/canonical";
import type {
  ProjectDocument,
  ProviderSchemaEnvelope,
  ProviderSchemasResponse,
  RestartPolicy,
  RuntimeProviderEntry,
  UnknownRecord,
} from "../../src/lib/contracts";
import ProviderList from "../../src/lib/ProviderList.svelte";
import { asObject, defaultsFor } from "../../src/lib/schema-form/schema";
import { createProjectDocument, withProvider } from "./helpers";
import { reactive } from "./helpers.svelte";

const HERE = dirname(fileURLToPath(import.meta.url));

function loadEnvelope(kind: string): ProviderSchemaEnvelope {
  const path = resolve(
    HERE,
    `../../../anolis_workbench/schemas/providers/${kind}.config-schema.json`,
  );
  return JSON.parse(readFileSync(path, "utf-8")) as ProviderSchemaEnvelope;
}

// Every vendored envelope, globbed rather than named, so a new provider is
// covered without editing this file.
const ENVELOPE_DIR = resolve(HERE, "../../../anolis_workbench/schemas/providers");
const VENDORED_KINDS = readdirSync(ENVELOPE_DIR)
  .filter((f) => f.endsWith(".config-schema.json"))
  .map((f) => f.replace(/\.config-schema\.json$/, ""))
  .sort();

function allSchemasResponse(): ProviderSchemasResponse {
  return {
    schema_version: 1,
    providers: Object.fromEntries(VENDORED_KINDS.map((kind) => [kind, loadEnvelope(kind)])),
  };
}

function schemasResponse(): ProviderSchemasResponse {
  return {
    schema_version: 1,
    providers: {
      bread: loadEnvelope("bread"),
      ezo: loadEnvelope("ezo"),
      sim: loadEnvelope("sim"),
    },
  };
}

function docWithSim(): ProjectDocument {
  const doc = createProjectDocument("demo");
  withProvider(
    doc,
    "sim0",
    "sim",
    {
      provider: { name: "sim0" },
      startup_policy: "degraded",
      devices: [],
      simulation: { mode: "non_interacting", tick_rate_hz: 10 },
    },
    { executable: "/bin/sim" },
  );
  return reactive(doc);
}

describe("ProviderList.svelte", () => {
  it("degrades gracefully with providerSchemas null", () => {
    render(ProviderList, {
      props: { doc: docWithSim(), providerSchemas: null, onChanged: vi.fn() },
    });

    expect(screen.getByText(/Provider schemas are unavailable/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "+ Add Provider" })).toBeDisabled();
    // No schema — no schema-driven form, but the row itself renders
    expect(screen.getByDisplayValue("sim0")).toBeInTheDocument();
    expect(screen.queryByText("Configure")).not.toBeInTheDocument();
  });

  it("renders the schema-driven form with kind labels from envelopes", () => {
    render(ProviderList, {
      props: { doc: docWithSim(), providerSchemas: schemasResponse(), onChanged: vi.fn() },
    });

    const kindSelect = document.querySelector(".provider-kind-select") as HTMLSelectElement;
    expect(
      within(kindSelect).getByRole("option", { name: "anolis-provider-sim" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Configure")).toBeInTheDocument();
    expect(screen.getByText("Startup policy")).toBeInTheDocument();
    expect(screen.getByText("Simulation mode")).toBeInTheDocument();
  });

  it("kind change seeds a native config and re-points the deploy token", async () => {
    const doc = docWithSim();
    const onChanged = vi.fn();
    render(ProviderList, {
      props: { doc, providerSchemas: schemasResponse(), onChanged },
    });

    const kindSelect = document.querySelector(".provider-kind-select") as HTMLSelectElement;
    await fireEvent.change(kindSelect, { target: { value: "bread" } });

    const entry = doc.providers.sim0;
    expect(entry.kind).toBe("bread");
    // outputs_on_startup has a schema default from bread 0.10.0 (bread#195).
    expect(entry.config.provider).toEqual({ name: "sim0", outputs_on_startup: "safe" });
    expect(entry.config.hardware).toEqual({
      query_delay_us: 10000,
      timeout_ms: 100,
      retry_count: 2,
    });
    // The schema declares discovery.mode's default, so it is prefilled.
    expect(entry.config.discovery).toEqual({ mode: "manual" });
    expect(entry.config.devices).toEqual([]);

    // The command token, the config path token and the profile must all move
    // with the kind, or install.sh fetches the wrong binary — or none.
    const runtimeEntry = doc.variants[MANUAL_VARIANT].providers![0];
    expect(runtimeEntry.command).toBe(
      "../anolis-provider-bread/build/dev-release/anolis-provider-bread",
    );
    expect(runtimeEntry.args).toEqual([
      "--config",
      "../anolis-projects/projects/demo/config/provider-bread.sim0.yaml",
    ]);
    expect(doc.profile.providers.sim0.config).toBe("config/provider-bread.sim0.yaml");

    // The host path is dev-launch state and is reset, not carried over.
    expect(doc.host_paths?.providers?.sim0).toEqual({ executable: "" });
    expect(onChanged).toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByText("I2C bus path")).toBeInTheDocument();
    });
  });

  it("add provider declares it in the profile, the variant and the config set", async () => {
    const doc = reactive(createProjectDocument("demo"));
    const onChanged = vi.fn();
    render(ProviderList, {
      props: { doc, providerSchemas: schemasResponse(), onChanged },
    });

    await fireEvent.change(screen.getByRole("combobox", { name: "Kind for the new provider" }), {
      target: { value: "sim" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "+ Add Provider" }));

    const entry = doc.providers.sim0;
    expect(entry.kind).toBe("sim");
    expect(entry.config.provider).toEqual({ name: "sim0" });
    expect(entry.config.startup_policy).toBe("strict");
    expect((entry.config.simulation as UnknownRecord).mode).toBeUndefined();

    expect(doc.profile.providers.sim0.config).toBe("config/provider-sim.sim0.yaml");
    expect(doc.variants[MANUAL_VARIANT].providers).toHaveLength(1);
    expect(doc.variants[MANUAL_VARIANT].providers![0].command).toBe(
      "../anolis-provider-sim/build/dev-release/anolis-provider-sim",
    );
    expect(onChanged).toHaveBeenCalled();
  });

  it("add provider offers no default kind and cannot submit until one is chosen", async () => {
    const doc = reactive(createProjectDocument("demo"));
    render(ProviderList, {
      props: { doc, providerSchemas: allSchemasResponse(), onChanged: vi.fn() },
    });

    const kindSelect = screen.getByRole("combobox", {
      name: "Kind for the new provider",
    }) as HTMLSelectElement;
    const add = screen.getByRole("button", { name: "+ Add Provider" });
    expect(kindSelect.value).toBe("");
    expect(add).toBeDisabled();

    await fireEvent.click(add);
    expect(Object.keys(doc.providers ?? {})).toEqual([]);
  });

  it.each(VENDORED_KINDS)(
    "add provider seeds a %s config from its schema's own defaults",
    async (kind) => {
      const doc = reactive(createProjectDocument("demo"));
      const schemas = allSchemasResponse();
      render(ProviderList, { props: { doc, providerSchemas: schemas, onChanged: vi.fn() } });

      const kindSelect = screen.getByRole("combobox", {
        name: "Kind for the new provider",
      }) as HTMLSelectElement;
      await fireEvent.change(kindSelect, { target: { value: kind } });
      await fireEvent.click(screen.getByRole("button", { name: "+ Add Provider" }));

      const id = `${kind}0`;
      expect(doc.providers[id].kind).toBe(kind);
      const schema = asObject(schemas.providers[kind].schema)!;
      const expected = defaultsFor(schema);
      // The instance name is the one value seeding adds beyond the schema's own.
      if (asObject(asObject(schema.properties)?.provider)) {
        expected.provider = { ...(asObject(expected.provider) ?? {}), name: id };
      }
      expect(doc.providers[id].config).toEqual(expected);

      // The next provider needs its own explicit choice.
      expect(kindSelect.value).toBe("");
      expect(screen.getByRole("button", { name: "+ Add Provider" })).toBeDisabled();
    },
  );

  it("a newly added bread provider says why its empty address list is required", async () => {
    const doc = reactive(createProjectDocument("demo"));
    render(ProviderList, {
      props: { doc, providerSchemas: schemasResponse(), onChanged: vi.fn() },
    });
    await fireEvent.change(screen.getByRole("combobox", { name: "Kind for the new provider" }), {
      target: { value: "bread" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "+ Add Provider" }));

    // The seeded default and its validation stay as they are.
    expect(doc.providers.bread0.config.discovery).toEqual({ mode: "manual" });
    const group = (await screen.findByText("Manual addresses")).closest(
      ".schema-array",
    ) as HTMLElement;
    expect(within(group).getByText("Required: add at least one entry.")).toBeInTheDocument();
    expect(
      within(group).getByText("Required because Discovery mode is 'Manual address list'"),
    ).toBeInTheDocument();
  });

  /** Titles of every const-valued property in a schema, at any depth. */
  function constTitles(node: UnknownRecord): string[] {
    const out: string[] = [];
    for (const child of Object.values(asObject(node.properties) ?? {})) {
      const record = asObject(child);
      if (!record) continue;
      if (record.const !== undefined && typeof record.title === "string") out.push(record.title);
      out.push(...constTitles(record));
      const items = asObject(record.items);
      if (items) out.push(...constTitles(items));
    }
    return out;
  }

  async function addKind(kind: string): Promise<ProjectDocument> {
    const doc = reactive(createProjectDocument("demo"));
    render(ProviderList, {
      props: { doc, providerSchemas: allSchemasResponse(), onChanged: vi.fn() },
    });
    await fireEvent.change(screen.getByRole("combobox", { name: "Kind for the new provider" }), {
      target: { value: kind },
    });
    await fireEvent.click(screen.getByRole("button", { name: "+ Add Provider" }));
    return doc;
  }

  const NAMED_KINDS = VENDORED_KINDS.filter((kind) => {
    const schema = asObject(loadEnvelope(kind).schema);
    const provider = asObject(asObject(schema?.properties)?.provider);
    return asObject(asObject(provider?.properties)?.name) !== null;
  });

  it.each(NAMED_KINDS)("%s: provider.name follows the provider id, read-only", async (kind) => {
    const doc = await addKind(kind);
    const id = `${kind}0`;

    const group = (await screen.findByText("Provider name")).parentElement as HTMLElement;
    const input = group.querySelector("input") as HTMLInputElement;
    expect(input.value).toBe(id);
    expect(input.readOnly || input.disabled).toBe(true);
    expect(within(group).getByText("Follows the provider ID.")).toBeInTheDocument();

    const idInput = document.querySelector(".provider-id-input") as HTMLInputElement;
    await fireEvent.blur(idInput, { target: { value: "renamed" } });
    expect(asObject(doc.providers.renamed.config.provider)?.name).toBe("renamed");
    await waitFor(() => {
      const after = screen.getByText("Provider name").parentElement as HTMLElement;
      expect((after.querySelector("input") as HTMLInputElement).value).toBe("renamed");
    });
  });

  const CONST_KINDS = VENDORED_KINDS.filter(
    (kind) => constTitles(asObject(loadEnvelope(kind).schema)!).length > 0,
  );

  it("some vendored envelope declares a const property", () => {
    expect(CONST_KINDS.length).toBeGreaterThan(0);
  });

  it.each(CONST_KINDS)(
    "%s: const properties render no control but stay in the config",
    async (kind) => {
      const doc = await addKind(kind);
      const schema = asObject(loadEnvelope(kind).schema)!;

      await screen.findByText("Configure");
      for (const title of constTitles(schema)) {
        expect(screen.queryByText(title)).not.toBeInTheDocument();
      }
      // The const values are still seeded into the authored config.
      const expected = defaultsFor(schema);
      delete expected.provider; // name is the id, covered above
      expect(doc.providers[`${kind}0`].config).toEqual(expect.objectContaining(expected));
    },
  );

  it("remove drops the provider from EVERY variant, not just the edited one", async () => {
    const doc = createProjectDocument("demo");
    doc.profile.runtime_profiles[AUTOMATION_VARIANT] = variantRelpath(AUTOMATION_VARIANT);
    doc.variants[AUTOMATION_VARIANT] = {
      ...structuredClone(doc.variants[MANUAL_VARIANT]),
      automation: { enabled: true },
    };
    withProvider(doc, "sim0", "sim", { provider: { name: "sim0" } });
    withProvider(
      doc,
      "sim0b",
      "sim",
      { provider: { name: "sim0b" } },
      { variant: AUTOMATION_VARIANT },
    );
    // The automation variant runs sim0 too.
    doc.variants[AUTOMATION_VARIANT].providers = [
      ...(doc.variants[AUTOMATION_VARIANT].providers ?? []),
      { id: "sim0", command: doc.variants[MANUAL_VARIANT].providers![0].command },
    ];
    const reactiveDoc = reactive(doc);

    render(ProviderList, {
      props: { doc: reactiveDoc, providerSchemas: schemasResponse(), onChanged: vi.fn() },
    });

    await fireEvent.click(screen.getAllByRole("button", { name: "✕ Remove" })[0]);

    // A variant may not run a provider the profile no longer declares — leaving
    // it behind in another variant makes install.sh reject the whole machine.
    expect(reactiveDoc.profile.providers.sim0).toBeUndefined();
    expect(reactiveDoc.providers.sim0).toBeUndefined();
    for (const config of Object.values(reactiveDoc.variants)) {
      expect((config.providers ?? []).some((p) => p.id === "sim0")).toBe(false);
    }
  });

  describe("handles elsewhere that name the provider (#1059)", () => {
    function docWithHook(): ProjectDocument {
      const doc = docWithSim();
      doc.variants[MANUAL_VARIANT].safety = {
        safe_state: { hooks: [{ device_handle: "sim0/motorctl0", function_name: "stop" }] },
      };
      return doc;
    }
    const hooks = (doc: ProjectDocument) =>
      doc.variants[MANUAL_VARIANT].safety?.safe_state?.hooks?.map((h) => h.device_handle);
    const show = (doc: ProjectDocument) =>
      render(ProviderList, {
        props: { doc, providerSchemas: schemasResponse(), onChanged: vi.fn() },
      });

    it("rename moves them with the provider", async () => {
      const doc = docWithHook();
      show(doc);
      await fireEvent.blur(screen.getByTitle("Provider ID"), { target: { value: "rig0" } });
      expect(hooks(doc)).toEqual(["rig0/motorctl0"]);
    });

    it("remove lists them first, and cancelling removes nothing", async () => {
      const doc = docWithHook();
      show(doc);
      await fireEvent.click(screen.getByRole("button", { name: "✕ Remove" }));
      const dialog = screen.getByRole("dialog", { name: "Remove sim0?" });
      expect(
        within(dialog).getByText(
          "manual: safety.safe_state.hooks[0].device_handle (sim0/motorctl0)",
        ),
      ).toBeInTheDocument();
      await fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(doc.providers.sim0).toBeDefined();
    });

    it("remove, once confirmed, leaves them as they are", async () => {
      const doc = docWithHook();
      show(doc);
      await fireEvent.click(screen.getByRole("button", { name: "✕ Remove" }));
      await fireEvent.click(screen.getByRole("button", { name: "Remove provider" }));
      expect(doc.providers.sim0).toBeUndefined();
      expect(hooks(doc)).toEqual(["sim0/motorctl0"]);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("remove lists an entry in another variant or the operator panel", async () => {
      const doc = docWithSim();
      doc.variants[AUTOMATION_VARIANT] = {
        health: { excluded_signals: [{ device_handle: "sim0/d", signals: ["s"] }] },
      };
      doc.profile.operator = { readings: [{ signal: "sim0/d/s", label: "S" }] };
      show(doc);
      await fireEvent.click(screen.getByRole("button", { name: "✕ Remove" }));
      const items = within(screen.getByRole("dialog")).getAllByRole("listitem");
      expect(items.map((li) => li.textContent)).toEqual([
        "automation: health.excluded_signals[0].device_handle (sim0/d)",
        "profile: operator.readings[0].signal (sim0/d/s)",
      ]);
    });

    // The schema wants the list unique and non-empty, or the save is refused.
    it("keeps the profile's expected provider IDs in step", async () => {
      const doc = docWithSim();
      doc.profile.validation = { expected_providers: ["rig0", "sim0"] };
      show(doc);
      await fireEvent.blur(screen.getByTitle("Provider ID"), { target: { value: "rig0" } });
      expect(doc.profile.validation).toEqual({ expected_providers: ["rig0"] });
      await fireEvent.click(screen.getByRole("button", { name: "✕ Remove" }));
      expect(doc.profile.validation).toEqual({});
    });

    it("leaves the other expected provider IDs alone", async () => {
      const doc = docWithSim();
      doc.profile.validation = { expected_providers: ["aux0", "sim0"] };
      show(doc);
      await fireEvent.click(screen.getByRole("button", { name: "✕ Remove" }));
      expect(doc.profile.validation).toEqual({ expected_providers: ["aux0"] });
    });

    it("names a behaviour tree two variants share once", () => {
      const doc = docWithSim();
      const automation = { enabled: true, behavior_tree: "../p/behaviors/main.xml" };
      doc.variants[AUTOMATION_VARIANT] = { automation };
      doc.variants.full = { automation };
      show(doc);
      const text = screen.getByTestId("tree-handles-note").textContent ?? "";
      expect(text.match(/main\.xml/g)).toHaveLength(1);
    });

    it.each([true, false])("names the behaviour tree when automation is %s", (enabled) => {
      const doc = docWithSim();
      doc.variants[AUTOMATION_VARIANT] = {
        automation: {
          enabled,
          behavior_tree: "../anolis-projects/projects/demo/behaviors/main.xml",
        },
      };
      show(doc);
      const note = screen.queryByTestId("tree-handles-note");
      if (enabled) expect(note).toHaveTextContent("main.xml");
      else expect(note).not.toBeInTheDocument();
    });
  });

  it("warns when a provider runs a kind the profile does not pin", () => {
    const doc = createProjectDocument("demo");
    withProvider(doc, "sim0", "sim", { provider: { name: "sim0" } });
    delete doc.profile.components!.providers!.sim;
    doc.profile.components!.providers!.bread = {
      repo: "anolishq/anolis-provider-bread",
      version: "0.3.8",
    };

    render(ProviderList, {
      props: { doc: reactive(doc), providerSchemas: schemasResponse(), onChanged: vi.fn() },
    });

    expect(screen.getByTestId("unpinned-kind-warning")).toBeInTheDocument();
  });

  it("tolerates a provider whose kind has no vendored schema", () => {
    const doc = createProjectDocument("demo");
    withProvider(doc, "ghost0", "ghost", {});

    render(ProviderList, {
      props: { doc: reactive(doc), providerSchemas: schemasResponse(), onChanged: vi.fn() },
    });

    expect(screen.getByDisplayValue("ghost0")).toBeInTheDocument();
    expect(screen.getByText(/No config schema is vendored/)).toBeInTheDocument();
  });

  describe("restart policy timeout (#824)", () => {
    function renderWithRestart(
      restart_policy: RestartPolicy,
      timeouts: Partial<RuntimeProviderEntry> = {},
    ): { entry: RuntimeProviderEntry; onChanged: Mock } {
      const doc = docWithSim();
      const entry = doc.variants[MANUAL_VARIANT].providers![0];
      entry.restart_policy = restart_policy;
      Object.assign(entry, timeouts);
      const onChanged = vi.fn();
      render(ProviderList, { props: { doc, providerSchemas: schemasResponse(), onChanged } });
      return { entry, onChanged };
    }

    const ENABLED: RestartPolicy = { enabled: true, max_attempts: 3, backoff_ms: [200, 500, 1000] };
    const enableCheckbox = () => screen.getByRole("checkbox", { name: "Enable restart policy" });
    const timeoutInput = () => screen.getByLabelText("timeout (ms)") as HTMLInputElement;
    const belowSumNote = () => screen.queryByTestId("restart-timeout-below-sum");

    it("enabling restart leaves timeout_ms unset and says what unset means", async () => {
      const { entry, onChanged } = renderWithRestart({ enabled: false });

      await fireEvent.click(enableCheckbox());

      // The exact shape test_projects_validation.py passes through the schema.
      expect(entry.restart_policy).toEqual(ENABLED);
      expect("timeout_ms" in entry.restart_policy!).toBe(false);
      expect(onChanged).toHaveBeenCalled();
      expect(timeoutInput().value).toBe("");
      expect(timeoutInput()).toHaveAttribute("min", "1000");
      expect(screen.getByTestId("restart-timeout-note")).toHaveTextContent(
        "Empty: anolis 0.11.0 and later use hello + ready timeouts; earlier releases use 30000.",
      );
    });

    it("keeps an authored timeout_ms across display and a disable/enable cycle", async () => {
      const { entry } = renderWithRestart({ ...ENABLED, timeout_ms: 30000 });
      expect(timeoutInput().value).toBe("30000");

      await fireEvent.click(enableCheckbox());
      expect(entry.restart_policy?.enabled).toBe(false);
      expect(entry.restart_policy?.timeout_ms).toBe(30000);

      await fireEvent.click(enableCheckbox());
      expect(entry.restart_policy).toEqual({ ...ENABLED, timeout_ms: 30000 });
      expect(timeoutInput().value).toBe("30000");
    });

    it("writes an entered value and unsets the field when it is cleared", async () => {
      const { entry, onChanged } = renderWithRestart({ ...ENABLED });

      await fireEvent.change(timeoutInput(), { target: { value: "45000" } });
      expect(entry.restart_policy?.timeout_ms).toBe(45000);
      expect(onChanged).toHaveBeenCalledTimes(1);

      await fireEvent.change(timeoutInput(), { target: { value: "" } });
      expect("timeout_ms" in entry.restart_policy!).toBe(false);
      expect(onChanged).toHaveBeenCalledTimes(2);
    });

    it("warns about an explicit value below hello + ready, naming the sum", async () => {
      renderWithRestart({ ...ENABLED, timeout_ms: 12999 });

      expect(belowSumNote()).toHaveTextContent("below hello + ready (13000 ms)");
      expect(belowSumNote()).toHaveTextContent(
        "From anolis 0.11.0 the runtime accepts it with a warning",
      );

      await fireEvent.change(timeoutInput(), { target: { value: "13000" } });
      expect(belowSumNote()).not.toBeInTheDocument();
    });

    it.each<[string, RestartPolicy, Partial<RuntimeProviderEntry>]>([
      ["the field is unset", { ...ENABLED }, {}],
      ["the value is below the 1000 the runtime rejects", { ...ENABLED, timeout_ms: 999 }, {}],
      ["hello is unset", { ...ENABLED, timeout_ms: 1000 }, { hello_timeout_ms: undefined }],
      ["ready is unset", { ...ENABLED, timeout_ms: 1000 }, { ready_timeout_ms: undefined }],
    ])("does not warn when %s", (_name, policy, timeouts) => {
      renderWithRestart(policy, timeouts);
      expect(belowSumNote()).not.toBeInTheDocument();
    });
  });
});
