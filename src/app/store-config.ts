/*
 * A store, where the `sync.store` resources keep the backups of their objects: a
 * `[store#<name>]` section of the cluster configuration (`section-config.ts`), one a
 * sec declares to the namespaces it serves, or a store object, `<namespace>/store/<name>`.
 */
import type { SectionRules } from "./section-config";

/** What a store asks beyond its keywords: where it is first, how it is reached, then what it keeps. */
export const STORE_RULES: SectionRules = {
  order: ["url", "shared", "host_key", "ssh_private_key", "keep", "schedule"],
};

/**
 * Where a store is declared, from its reference: a store of the cluster configuration
 * by its name; one of a sec as `from <sec> store#<name>`; a store object by its path,
 * `<namespace>/store/<name>`, or `store/<name>` in the root namespace.
 */
export type StoreSource =
  | { kind: "cluster"; name: string }
  | { kind: "sec"; sec: string; name: string }
  | { kind: "object"; path: string; name: string };

/** The path of a store object: a section name holds no slash. */
const STORE_OBJECT = /^(?:[^/\s]+\/)?store\/([^/\s]+)$/;

/**
 * The reference of a store of `GET /api/store`, as the store keyword of a `sync.store`
 * resource and the `store` parameter of the snapshot requests name it. The daemon names
 * it `store` from om3 v3.0.0-rc73, `ref` before.
 */
export function storeRef(item: { store?: string; ref?: string }): string | undefined {
  return item.store ?? item.ref;
}

export function storeSource(ref: string): StoreSource {
  const match = /^from\s+(\S+)\s+store#(\S+)$/.exec(ref.trim());
  if (match) return { kind: "sec", sec: match[1], name: match[2] };
  const object = STORE_OBJECT.exec(ref.trim());
  if (object) return { kind: "object", path: ref.trim(), name: object[1] };
  return { kind: "cluster", name: ref };
}
