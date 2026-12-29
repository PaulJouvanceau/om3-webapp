/**
 * What `om <path> create` checks and does before it writes an object, for the
 * webapp to create one as `ox` does through the daemon API: the path rules of om3
 * `core/naming`, and the id given to the new object. Keep them in step with
 * `core/naming/path.go` and `core/oxcmd/object_create.go`.
 */

import { lineKeys, sectionHeaders } from "./ini";

/**
 * The kinds one creates: the cluster object exists with the cluster. A store is
 * designed as a namespace configuration is, its DEFAULT keywords the daemon's, its
 * credentials keys added next, in its panel.
 */
export const CREATABLE_KINDS = ["svc", "vol", "cfg", "sec", "usr", "registry", "store", "nscfg"] as const;

/**
 * The namespace a kind is made in whatever is chosen: a user, in the system
 * namespace, where om keeps them and its grants and the key sources read them.
 */
export const FIXED_NAMESPACE: Partial<Record<string, string>> = { usr: "system" };

/**
 * What om refuses in the `server` of a registry: none, or one written with a scheme
 * or a path. A host, an address, `[ipv6]`, each with a `:port` or not; the key of
 * what is wrong under `createObject.errors`, null when it is valid.
 */
export function registryServerError(server: string): string | null {
  const s = server.trim();
  if (s === "") return "serverEmpty";
  if (s.includes("://") || s.includes("/")) return "serverForm";
  if (!/^(\[[0-9a-f:.]+\]|[^\s:[\]]+)(:\d{1,5})?$/i.test(s)) return "serverForm";
  return null;
}

/** The registry a form describes, as written to its configuration. */
export interface RegistryForm {
  server: string;
  username?: string;
  /** The namespaces allowed to pull with it, space or comma separated, or `*`. */
  share?: string;
}

/** The DEFAULT section of a new registry: its server, its username and its share when given. */
export function registryConfig({ server, username, share }: RegistryForm): string {
  const lines = ["[DEFAULT]", `server = ${server.trim()}`];
  if (username?.trim()) lines.push(`username = ${username.trim()}`);
  if (share?.trim()) lines.push(`share = ${share.trim().split(/[\s,]+/).join(" ")}`);
  return `${lines.join("\n")}\n`;
}
export type CreatableKind = (typeof CREATABLE_KINDS)[number];

/** The name om gives a namespace configuration, whatever is asked. */
export const NSCFG_NAME = "namespace";

/** The kinds that run on the nodes, which have something to provision. */
export const PROVISIONABLE_KINDS: readonly string[] = ["svc", "vol"];

/** Names om keeps for itself: the kinds, and "node". */
const RESERVED_NAMES = ["svc", "vol", "cfg", "sec", "usr", "ccfg", "nscfg", "node"];

const ALNUM = /^[a-z0-9]$/i;
const HOSTNAME_REST = /^[a-z0-9.-]*$/i;

/** RFC 952, as om checks a name or a namespace: 1 to 63 characters, a letter or a digit first. */
function hostnameError(s: string): string | null {
  if (s.length < 1) return "empty";
  if (s.length > 63) return "tooLong";
  if (!ALNUM.test(s[0] ?? "")) return "firstChar";
  if (!HOSTNAME_REST.test(s.slice(1))) return "chars";
  return null;
}

export interface PathErrors {
  /** The key of what is wrong, under `createObject.errors`. */
  namespace?: string;
  name?: string;
}

/** What om would refuse in the path of a new object; empty when it is valid. */
export function pathErrors(namespace: string, kind: string, name: string): PathErrors {
  const errors: PathErrors = {};
  const ns = namespace === "" ? "root" : namespace;
  if (ns !== ns.toLowerCase()) errors.namespace = "uppercase";
  else {
    const e = hostnameError(ns);
    if (e !== null) errors.namespace = e;
  }
  if (kind === "nscfg") return errors;
  if (name !== name.toLowerCase()) errors.name = "uppercase";
  else if (kind === "svc" && ns === "root" && name === NSCFG_NAME) errors.name = "reservedRoot";
  else if (RESERVED_NAMES.includes(name)) errors.name = "reserved";
  else {
    // The slice number of a scaler, "<i>.", is not part of the name checked.
    const e = name === "" ? "empty" : hostnameError(name.replace(/^[0-9.]+/, ""));
    if (e !== null) errors.name = e;
  }
  return errors;
}

/**
 * The path of an object as om writes it, and the daemon keys it: the root
 * namespace left out, and the svc kind with it.
 */
export function objectPath(namespace: string, kind: string, name: string): string {
  const ns = namespace === "" ? "root" : namespace;
  const n = kind === "nscfg" ? NSCFG_NAME : name;
  if (ns !== "root") return `${ns}/${kind}/${n}`;
  return kind === "svc" ? n : `${kind}/${n}`;
}

/**
 * An object of the cluster as `objectPath` writes it, from its key in the object
 * status: a namespace configuration there `<namespace>/`, `/` for the root one, as om3
 * lists it; the others as they are.
 */
export function knownPath(key: string): string {
  if (!key.endsWith("/")) return key;
  return objectPath(key === "/" ? "root" : key.slice(0, -1), "nscfg", "");
}

/**
 * The key the daemon reports an object under, of the path made here: a namespace
 * configuration `<namespace>/`, `/` the root one's (knownPath, the other way); any
 * other, its path.
 */
export function storeKey(path: string): string {
  const nscfg = /^(?:([^/]+)\/)?nscfg\/[^/]+$/.exec(path);
  if (!nscfg) return path;
  const ns = nscfg[1] ?? "root";
  return ns === "root" ? "/" : `${ns}/`;
}

/**
 * The configuration with `id` set to `id` in its DEFAULT section, as om gives each
 * new object an id of its own: the one of a copied object goes, wherever om3 reads
 * it. The DEFAULT section, as om3 reads it, holds the keys above the first header
 * and those under every "[DEFAULT]", the section met again continued: an id left in
 * any of them, the last read winning, would be the copied object's. Its id lines are
 * its key lines of the key id, as om3 reads them (lineKeys): an indented "id = …"
 * continuing the value of another key, a line of a script say, is that value's, kept.
 * The new id under the first "[DEFAULT]"; none, one written first, over the keys above
 * the first header if any, theirs.
 */
export function withId(config: string, id: string): string {
  const lines = config.split("\n");
  const headers = sectionHeaders(lines);
  const keys = lineKeys(lines);
  let section = "DEFAULT";
  const kept = lines.filter((_, i) => {
    section = headers[i] ?? section;
    return !(section === "DEFAULT" && keys[i] === "id");
  });
  const at = sectionHeaders(kept).indexOf("DEFAULT");
  if (at !== -1) {
    kept.splice(at + 1, 0, `id = ${id}`);
    return kept.join("\n");
  }
  // Keys above the first header: the header written over them, theirs.
  const first = sectionHeaders(kept).findIndex((name) => name !== null);
  if (lineKeys(kept.slice(0, first === -1 ? kept.length : first)).some((key) => key !== null)) {
    return [`[DEFAULT]`, `id = ${id}`, ...kept].join("\n");
  }
  const text = kept.join("\n");
  const rest = text.trim() === "" ? "" : `\n${text.replace(/^\n+/, "")}`;
  return `[DEFAULT]\nid = ${id}\n${rest}`;
}

/** A random UUID, as om gives a new object; `randomUUID` wants a secure context. */
export const newId = (): string => {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};
