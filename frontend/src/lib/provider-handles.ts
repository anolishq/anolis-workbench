import type { ProjectDocument } from "./contracts";
import { asObject } from "./schema-form/schema";

/**
 * Where a project names a provider inside a `provider/device` or
 * `provider/device/signal` handle. `[]` is every item of a list. A behaviour
 * tree names providers too, in a file the workbench does not edit.
 */
const RUNTIME_HANDLES = [
  "safety.safe_state.hooks[].device_handle",
  "safety.safe_state.setpoints[].device_handle",
  "safety.stop_chain.status.signal",
  // A device is a bare handle or a mapping with one.
  "safety.stop_chain.devices[]",
  "safety.stop_chain.devices[].handle",
  "health.excluded_signals[].device_handle",
  "polling.min_rates[].device_handle",
  "automation.mode_transition_hooks.before_transition[].calls[].device_handle",
  "automation.mode_transition_hooks.after_transition[].calls[].device_handle",
];
const PROFILE_HANDLES = [
  "operator.readings[].signal",
  "operator.run.start.require[].signal",
  "operator.experiment.start.require[].signal",
  "operator.actions[].require[].signal",
  "operator.trip_recovery[].device",
];

type Visit = (path: string, handle: string, set: (handle: string) => void) => void;

function walk(node: unknown, steps: string[], path: string, visit: Visit): void {
  const [step, ...rest] = steps;
  const parent = asObject(node);
  if (!parent) return;
  const list = step.endsWith("[]");
  const key = list ? step.slice(0, -2) : step;
  const at = path ? `${path}.${key}` : key;
  const child = parent[key];

  if (!list) {
    if (rest.length > 0) walk(child, rest, at, visit);
    else if (typeof child === "string") visit(at, child, (handle) => (parent[key] = handle));
    return;
  }
  if (!Array.isArray(child)) return;
  child.forEach((item: unknown, i) => {
    if (rest.length > 0) walk(item, rest, `${at}[${i}]`, visit);
    else if (typeof item === "string") visit(`${at}[${i}]`, item, (handle) => (child[i] = handle));
  });
}

function visitHandles(doc: ProjectDocument, id: string, visit: Visit): void {
  const ofProvider: Visit = (path, handle, set) => {
    if (handle.startsWith(`${id}/`)) visit(path, handle, set);
  };
  for (const [variant, config] of Object.entries(doc.variants ?? {})) {
    for (const path of RUNTIME_HANDLES) {
      walk(config, path.split("."), "", (at, ...rest) => ofProvider(`${variant}: ${at}`, ...rest));
    }
  }
  for (const path of PROFILE_HANDLES) {
    walk(doc.profile, path.split("."), "", (at, ...rest) => ofProvider(`profile: ${at}`, ...rest));
  }
}

/** Each entry with a handle on provider `id`, as `<variant or profile>: <path> (<handle>)`. */
export function entriesNaming(doc: ProjectDocument, id: string): string[] {
  const entries: string[] = [];
  visitHandles(doc, id, (path, handle) => entries.push(`${path} (${handle})`));
  return entries;
}

/** Points every handle on provider `oldId` at `newId`. */
export function renameHandles(doc: ProjectDocument, oldId: string, newId: string): void {
  visitHandles(doc, oldId, (_path, handle, set) => set(newId + handle.slice(oldId.length)));
}

/** Drops the profile's declaration of a provider and its compatibility entry. */
export function undeclareProvider(doc: ProjectDocument, id: string): void {
  delete doc.profile?.providers?.[id];
  const compat = asObject(asObject(doc.profile?.compatibility)?.providers);
  if (compat) delete compat[id];
}

/**
 * `validation.expected_providers` lists bare provider IDs, which must be
 * declared. The schema refuses an empty or repeating list.
 */
export function updateExpectedProviders(
  doc: ProjectDocument,
  update: (ids: unknown[]) => unknown[],
): void {
  const validation = asObject(doc.profile?.validation);
  if (!validation || !Array.isArray(validation.expected_providers)) return;
  const ids = [...new Set(update(validation.expected_providers))];
  if (ids.length > 0) validation.expected_providers = ids;
  else delete validation.expected_providers;
}

/** Removes a provider from the project. Handles that name it stay (`entriesNaming`). */
export function dropProvider(doc: ProjectDocument, id: string): void {
  undeclareProvider(doc, id);
  updateExpectedProviders(doc, (ids) => ids.filter((p) => p !== id));
  delete doc.providers?.[id];
  delete doc.host_paths?.providers?.[id];
  // From EVERY variant: a variant may not run a provider the profile no longer
  // declares.
  for (const config of Object.values(doc.variants ?? {})) {
    if (Array.isArray(config.providers)) {
      config.providers = config.providers.filter((p) => p.id !== id);
    }
  }
}
