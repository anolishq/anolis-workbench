// Checks what the frontend reads from the runtime's replies against the
// vendored runtime-http contract (wb#1073). `contractView` wraps a reply, and
// each field read from it that its schema does not have is recorded by name.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parse } from "yaml";

export type Schema = {
  $ref?: string;
  type?: string | string[];
  enum?: unknown[];
  properties?: Record<string, Schema>;
  additionalProperties?: boolean | Schema;
  items?: Schema;
  oneOf?: Schema[];
  anyOf?: Schema[];
  allOf?: Schema[];
};

type Operation = {
  description?: string;
  requestBody?: { content?: Record<string, { schema?: Schema } | undefined> };
  responses?: Record<
    string,
    { $ref?: string; content?: Record<string, { schema?: Schema } | undefined> }
  >;
};

type Contract = {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, Schema> };
};

export const contract = parse(
  readFileSync(join(import.meta.dirname, "../../contracts/runtime-http.openapi.v0.yaml"), "utf8"),
) as Contract;

/** A schema with its $ref followed, and the name it is known by. */
function resolve(schema: Schema, name: string): [Schema, string] {
  if (!schema.$ref) return [schema, name];
  const target = schema.$ref.split("/").at(-1) as string;
  return resolve(contract.components.schemas[target], target);
}

/** The schemas a value may have: the alternatives of a oneOf, anyOf or allOf, or itself. */
function alternatives(schema: Schema, name: string): [Schema, string][] {
  const [own, ownName] = resolve(schema, name);
  const parts = [...(own.oneOf ?? []), ...(own.anyOf ?? []), ...(own.allOf ?? [])];
  return [
    [own, ownName] as [Schema, string],
    ...parts.flatMap((part) => alternatives(part, ownName)),
  ];
}

/** The schema for a field of an object, or null when no alternative has it. */
function fieldSchema(schema: Schema, name: string, field: string): [Schema, string] | null {
  for (const [candidate, candidateName] of alternatives(schema, name)) {
    const declared = candidate.properties?.[field];
    if (declared) return [declared, `${candidateName}.${field}`];
    const rest = candidate.additionalProperties;
    if (rest && typeof rest === "object") return [rest, `${candidateName}.*`];
    if (rest === true) return [{}, `${candidateName}.*`];
  }
  return null;
}

const NOT_FIELDS: ReadonlySet<string> = new Set(["then", "toJSON", "asymmetricMatch", "nodeType"]);

export type ReadRecorder = {
  /** Fields read that the contract has, as "Schema.field". */
  known: Set<string>;
  /** Fields read that it does not have. */
  unknown: Set<string>;
};

/** What the component tests read from the runtime's replies; see components/setup.ts. */
export const reads: ReadRecorder = { known: new Set(), unknown: new Set() };

/**
 * Fields read on purpose although the contract does not have them. Each is a
 * second name, tried beside the contract's own.
 */
export const OTHER_NAMES: ReadonlySet<string> = new Set([
  "ArgSpec.name", // args as a list; the contract has them by name
  "FunctionSpec.description", // the contract's is `label`
  "SignalValue.timestamp_ms", // the contract's is `timestamp_epoch_ms`
]);

/** `value` as a reply of `schema`, recording each field read from it. */
export function contractView(
  value: unknown,
  schema: Schema,
  name: string,
  reads: ReadRecorder,
): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    const items = alternatives(schema, name).find(([s]) => s.items);
    if (!items) return value;
    return value.map((v) => contractView(v, items[0].items as Schema, `${items[1]}[]`, reads));
  }
  // The alternative that lists its fields names the object, not a oneOf around it.
  const described = alternatives(schema, name).find(
    ([s]) => s.properties || s.additionalProperties !== undefined,
  )?.[1];
  if (!described) return value; // the contract says nothing about its fields
  const look = (field: string | symbol): [Schema, string] | null => {
    // Not a field of the reply: what the language, Svelte and vitest ask of any object.
    if (typeof field === "symbol" || field in Object.prototype || NOT_FIELDS.has(field))
      return null;
    const found = fieldSchema(schema, name, field);
    if (found) reads.known.add(found[1]);
    else reads.unknown.add(`${described}.${field}`);
    return found;
  };
  return new Proxy(value, {
    get(target, field) {
      const found = look(field);
      const got = Reflect.get(target, field) as unknown;
      return found ? contractView(got, found[0], found[1], reads) : got;
    },
    has(target, field) {
      look(field);
      return Reflect.has(target, field);
    },
  });
}

/** The contract's entry for `method path`; of the paths that match, the one with the fewest ids. */
function operation(method: string, path: string): Operation | undefined {
  const parts = path.split("?")[0].split("/");
  const ids = (template: string) => template.split("{").length;
  const [template] = Object.keys(contract.paths)
    .filter((candidate) => {
      const own = candidate.split("/");
      return (
        own.length === parts.length && own.every((p, i) => p.startsWith("{") || p === parts[i])
      );
    })
    .sort((a, b) => ids(a) - ids(b));
  return template ? contract.paths[template][method.toLowerCase()] : undefined;
}

/** The schema of the reply to `method path`, or null when the contract has no such reply. */
export function replySchema(
  method: string,
  path: string,
  status: "ok" | "error",
): [Schema, string] | null {
  if (status === "error") return [contract.components.schemas.ErrorResponse, "ErrorResponse"];
  const schema = operation(method, path)?.responses?.["200"]?.content?.["application/json"]?.schema;
  return schema ? resolve(schema, `${method} ${path}`) : null;
}

/** Records each field of a request body, as if the runtime read it. */
export function recordSent(method: string, path: string, body: unknown, reads: ReadRecorder): void {
  const schema = operation(method, path)?.requestBody?.content?.["application/json"]?.schema;
  if (!schema) {
    reads.unknown.add(`the body of ${method} ${path}`);
    return;
  }
  const visit = (value: unknown): void => {
    if (value !== null && typeof value === "object") Object.values(value).forEach(visit);
  };
  visit(contractView(body, ...resolve(schema, `${method} ${path}`), reads));
}

/** The values a field is limited to, as "Schema.field"; "Schema.map.*" is what a map holds. */
export function contractValues(field: string): unknown[] {
  const [name, ...keys] = field.split(".");
  let declared: [Schema, string] | null = [contract.components.schemas[name], name];
  for (const key of keys) declared = declared && fieldSchema(...declared, key);
  if (!declared?.[0]) throw new Error(`the contract has no ${field}`);
  const values = alternatives(...declared).flatMap(([s]) => s.enum ?? []);
  if (values.length === 0) throw new Error(`the contract does not limit ${field}`);
  return values;
}

const IDS: Record<string, string> = {
  provider_id: "p0",
  device_id: "d0",
  signal_id: "s0",
  device_handle: "p0/d0",
};

/** A reply of `schema` with every field the contract has. */
export function fullReply(schema: Schema, name: string, field = ""): unknown {
  const options = alternatives(schema, name).filter(([s]) => s.type !== "null");
  const [own, ownName] =
    options.find(([s]) => s.enum || s.properties || s.items || s.additionalProperties || s.type) ??
    options[0];
  const type = Array.isArray(own.type) ? own.type.find((t) => t !== "null") : own.type;
  if (own.enum) return own.enum[0];
  if (type === "array") return own.items ? [fullReply(own.items, ownName, field)] : [];
  if (own.properties) {
    return Object.fromEntries(
      Object.entries(own.properties).map(([key, s]) => [key, fullReply(s, ownName, key)]),
    );
  }
  if (type === "object") {
    const rest = own.additionalProperties;
    return { "p0/d0": rest && typeof rest === "object" ? fullReply(rest, ownName) : "x" };
  }
  if (type === "boolean") return true;
  if (type === "integer" || type === "number") return 1;
  return IDS[field] ?? field;
}
