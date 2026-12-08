/*
 * The services reading the keys of a datastore (a cfg, a sec, a usr), as om3 reads
 * the lines naming them.
 *
 * Who reads the datastore, the daemon says: each instance configuration tells the
 * cfg, sec and vol objects each of its resources uses (`resources.<rid>.uses`, by
 * datarecv.SectionDatastores), as its node evaluates the configuration, a datastore
 * named by a pattern of its name as that pattern ("ns1/sec/web-*"). Which of its
 * keys, the daemon does not say: the lines of those resources naming it are read,
 * evaluated on a node of theirs (GET <config>?evaluate=true&impersonate=<node>), and
 * parsed as om3 parses them (core/datarecv):
 *
 * - install: "<dest> from <datastore> [key <key>] ...", lines split at each word
 *   starting with "/" but after "key" or "source"; no key, the dest without its
 *   leading "/" is the key.
 * - environment, create_environment: "<NAME> from <datastore> key <key>".
 * - configs, secrets (deprecated): "[cfg/|sec/|usr/]<name>/<key>:<dest>".
 * - configs_environment, secrets_environment and their create_ (deprecated):
 *   "[VAR=]<name>/<key>".
 *
 * A key is read by a line whose key is its name, or a pattern matching it as
 * fnmatch does with FNM_PATHNAME (a * stops at a /), or a directory above it, all
 * of the keys under it read then (dataStore.resolveKey).
 */

import { parseObjectPath } from "../utils/objectUtils.jsx";
import type { EvaluatedKeyword } from "./config-eval";

/** A resource reading the datastore, as its instance configuration on `node` says. */
export interface DatastoreReader {
  object: string;
  node: string;
  rids: string[];
}

/** A line of a resource reading keys of the datastore: `key`, a key or a pattern of keys. */
export interface KeyUse {
  object: string;
  rid: string;
  keyword: string;
  key: string;
}

/** The instance configurations as the event store keeps them, by object and node. */
type InstanceConfigs = Record<string, Record<string, { resources?: Record<string, { uses?: string[] } | undefined> } | undefined> | undefined>;

/** The kinds holding keys a service reads. */
const DATASTORE_KINDS = ["cfg", "sec", "usr"];

/** A path as the objects are known here: the root namespace not part of it. */
const pathOf = (namespace: string, kind: string, name: string) =>
  namespace === "root" ? `${kind}/${name}` : `${namespace}/${kind}/${name}`;

/**
 * Whether the use `use` of a resource names the datastore `store`: its path, or a
 * pattern of its name holding one *, which matches one character or more
 * (naming.PathPattern).
 */
export function namesDatastore(use: string, store: string): boolean {
  if (use === store) return true;
  if (!use.includes("*")) return false;
  const u = parseObjectPath(use);
  const s = parseObjectPath(store);
  if (u.namespace !== s.namespace || u.kind !== s.kind) return false;
  const [prefix = "", suffix = ""] = u.name.split("*");
  return s.name.length > prefix.length + suffix.length && s.name.startsWith(prefix) && s.name.endsWith(suffix);
}

/**
 * The objects whose resources read the datastore `store`, each once, on the first
 * node, by name, whose configuration says so, with the resources saying it there.
 * By the name of the object.
 */
export function datastoreReaders(configs: InstanceConfigs, store: string): DatastoreReader[] {
  const readers: DatastoreReader[] = [];
  for (const [object, byNode] of Object.entries(configs ?? {})) {
    if (object === store) continue;
    for (const node of Object.keys(byNode ?? {}).sort()) {
      const resources = byNode?.[node]?.resources ?? {};
      const rids = Object.keys(resources)
        .filter((rid) => (resources[rid]?.uses ?? []).some((use) => namesDatastore(use, store)))
        .sort();
      if (rids.length === 0) continue;
      readers.push({ object, node, rids });
      break;
    }
  }
  return readers.sort((a, b) => a.object.localeCompare(b.object));
}

/**
 * The query of the keywords of the resources `rids` naming keys, evaluated on
 * `node`: by patterns of their options, a resource without one of them skipped,
 * not refused as a keyword named and not there is.
 */
export function keyUseQuery(node: string, rids: string[]): string {
  const params = new URLSearchParams({ evaluate: "true", impersonate: node });
  for (const rid of rids) {
    for (const option of ["instal*", "configs*", "secrets*", "*environment"]) params.append("kw", `${rid}.${option}`);
  }
  return params.toString();
}

/**
 * A datastore word of a line of the object `self` as om3 parses it
 * (naming.ParsePathRel): "./<kind>/<name>" of the namespace of self,
 * "<namespace>/<kind>/<name>", "<kind>/<name>" of the root namespace. Or a pattern
 * of their names (ParsePathPatternRel), one *. Undefined when it names no
 * datastore.
 */
function datastoreWord(word: string, self: string): { path: string; kind: string; name: string; namespace: string } | undefined {
  const parts = word.split("/");
  if (parts.length < 2 || parts.length > 3 || parts.some((part) => part === "")) return undefined;
  const [namespace = "", kind = "", name = ""] = parts.length === 3 ? parts : ["root", ...parts];
  const resolved = namespace === "." ? parseObjectPath(self).namespace : namespace;
  if (!DATASTORE_KINDS.includes(kind)) return undefined;
  if (name.includes("*") && (name.split("*").length !== 2 || kind === "usr")) return undefined;
  return { path: pathOf(resolved, kind, name), kind, name, namespace: resolved };
}

/** The lines of an install value, as om3 splits them (datarecv.Split). */
export function installLines(words: string[]): string[][] {
  const lines: string[][] = [];
  let line: string[] | null = null;
  words.forEach((word, i) => {
    const sep = word.startsWith("/") && (i === 0 || (words[i - 1] !== "key" && words[i - 1] !== "source"));
    if (sep) {
      if (line) lines.push(line);
      line = [word];
    } else if (line) {
      line.push(word);
    }
  });
  if (line) lines.push(line);
  return lines;
}

/** The datastore and the key an install line reads, of `self`: none for a directory or a file fetched. */
function installUse(line: string[], self: string): { store: string; key: string } | undefined {
  const [dest = "", from, word = ""] = line;
  if (from !== "from") return undefined;
  const store = datastoreWord(word, self);
  if (!store) return undefined;
  let key = dest.replace(/^\/+/, "");
  for (let i = 3; i < line.length; i++) {
    if (line[i] === "key" && i + 1 < line.length) key = line[++i] ?? key;
  }
  return { store: store.path, key };
}

/**
 * A reference of the deprecated configs or secrets keyword (referenceStore): a
 * name, then a key, the kind of the keyword, or the one the reference starts with;
 * a usr of the system namespace.
 */
function referenceUse(ref: string, kind: "cfg" | "sec", self: string): { store: string; key: string } | undefined {
  let from = (ref.split(":")[0] ?? "").replace(/^\/+/, "");
  let namespace = parseObjectPath(self).namespace;
  let refKind: string = kind;
  for (const prefix of ["usr", "sec", "cfg"]) {
    if (!from.startsWith(`${prefix}/`)) continue;
    if (kind === "cfg" && prefix !== "cfg") return undefined;
    if (kind === "sec" && prefix === "cfg") return undefined;
    refKind = prefix;
    if (prefix === "usr") namespace = "system";
    from = from.slice(prefix.length + 1);
    break;
  }
  const slash = from.indexOf("/");
  if (slash <= 0) return undefined;
  return { store: pathOf(namespace, refKind, from.slice(0, slash)), key: from.slice(slash + 1) };
}

/** The references of an environment value (ParseEnvironment): "<NAME> from <datastore> key <key>". */
function environmentUses(items: string[], self: string): { store: string; key: string }[] {
  const uses: { store: string; key: string }[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i] ?? "";
    if (item.includes("=") || items[i + 1] !== "from") continue;
    if (items[i + 3] !== "key" || i + 4 >= items.length) break;
    const store = datastoreWord(items[i + 2] ?? "", self);
    if (store && store.kind !== "usr" && !store.name.includes("*")) uses.push({ store: store.path, key: items[i + 4] ?? "" });
    i += 4;
    if (items[i + 1] === "source" && i + 2 < items.length && items[i + 2] !== "from") i += 2;
  }
  return uses;
}

/** A reference of the deprecated configs or secrets environment: "[VAR=]<name>/<key>", of the namespace of self. */
function environmentRefUse(item: string, kind: "cfg" | "sec", self: string): { store: string; key: string } | undefined {
  const ref = item.includes("=") ? item.slice(item.indexOf("=") + 1) : item;
  const slash = ref.indexOf("/");
  const name = slash < 0 ? ref : ref.slice(0, slash);
  if (name === "") return undefined;
  return { store: pathOf(parseObjectPath(self).namespace, kind, name), key: slash < 0 ? "*" : ref.slice(slash + 1) };
}

/** The words of an evaluated keyword: its value as the daemon converts it, a list of words. */
const wordsOf = (item: EvaluatedKeyword): string[] =>
  Array.isArray(item.evaluated) ? item.evaluated.filter((w): w is string => typeof w === "string") : [];

/**
 * The lines of the keywords evaluated of the object `self` reading keys of the
 * datastore `store`, a line each.
 */
export function keyUses(items: EvaluatedKeyword[], self: string, store: string): KeyUse[] {
  const uses: KeyUse[] = [];
  for (const item of items) {
    const dot = item.keyword.lastIndexOf(".");
    if (dot <= 0) continue;
    const rid = item.keyword.slice(0, dot);
    const option = item.keyword.slice(dot + 1);
    const words = wordsOf(item);
    let found: ({ store: string; key: string } | undefined)[] = [];
    if (option === "install") found = installLines(words).map((line) => installUse(line, self));
    else if (option === "configs" || option === "secrets") found = words.map((ref) => referenceUse(ref, option === "configs" ? "cfg" : "sec", self));
    else if (option === "environment" || option === "create_environment") found = environmentUses(words, self);
    else {
      const env = /^(?:create_)?(configs|secrets)_environment$/.exec(option);
      if (env) found = words.map((w) => environmentRefUse(w, env[1] === "configs" ? "cfg" : "sec", self));
    }
    for (const use of found) {
      if (!use || !namesDatastore(use.store, store)) continue;
      if (!uses.some((u) => u.rid === rid && u.keyword === option && u.key === use.key)) {
        uses.push({ object: self, rid, keyword: option, key: use.key });
      }
    }
  }
  return uses;
}

/** A pattern as fnmatch reads it with FNM_PATHNAME: * and ? and the classes never matching a /. */
function fnmatchRegExp(pattern: string): RegExp {
  let re = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i] ?? "";
    if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else if (c === "[") {
      const end = pattern.indexOf("]", i + 2);
      if (end < 0) {
        re += "\\[";
        continue;
      }
      let body = pattern.slice(i + 1, end);
      const negated = body.startsWith("!") || body.startsWith("^");
      if (negated) body = body.slice(1);
      re += `[${negated ? "^/" : ""}${body.replace(/[\\\]]/g, "\\$&")}]`;
      i = end;
    } else re += c.replace(/[.+^${}()|\\/]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

/** Whether a name is the pattern, or one it matches. */
const matches = (pattern: string, name: string) => pattern === name || fnmatchRegExp(pattern).test(name);

/**
 * Whether a line of key `pattern` reads the key `key`: the key itself, or a
 * directory above it, all of the keys under it read then.
 */
export function readsKey(pattern: string, key: string): boolean {
  if (matches(pattern, key)) return true;
  const parts = key.split("/");
  for (let i = 1; i < parts.length; i++) {
    if (matches(pattern, parts.slice(0, i).join("/"))) return true;
  }
  return false;
}

/** The users of a key: the objects, each with the resources reading it, by name. */
export function usersOfKey(uses: KeyUse[], key: string): { object: string; rids: string[] }[] {
  const byObject = new Map<string, Set<string>>();
  for (const use of uses) {
    if (!readsKey(use.key, key)) continue;
    const rids = byObject.get(use.object) ?? new Set<string>();
    rids.add(use.rid);
    byObject.set(use.object, rids);
  }
  return [...byObject.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([object, rids]) => ({ object, rids: [...rids].sort() }));
}

/** The lines reading none of the keys `keys`: a key the datastore does not hold, or a pattern matching none. */
export const unmatchedUses = (uses: KeyUse[], keys: string[]): KeyUse[] =>
  uses.filter((use) => !keys.some((key) => readsKey(use.key, key)));
