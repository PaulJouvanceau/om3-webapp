import {useEffect, useMemo, useState} from "react";
import useEventStore from "./useEventStore.js";
import {URL_OBJECT} from "../config/apiPath.js";
import {parseObjectPath} from "../utils/objectUtils.jsx";
import {authFetch} from "../services/auth-fetch.js";

/** The kinds holding keys, whose keys are counted. */
const KEYED_KINDS = ["cfg", "sec", "usr", "registry", "store", "array", "switch"];

/**
 * What the daemon publishes of the keys of an object holding keys, in its status
 * (`datastore`): how many, their size as stored, the
 * namespaces it is shared with. Undefined from a daemon publishing none.
 */
export const useDatastore = (path) => useEventStore((s) => s.objectStatus?.[path]?.datastore);

/**
 * The key count and size of each object read so far, by path: kept across the rows
 * and the pages of a list, read again when the configuration of the object changes
 * (`stamp`, from its InstanceConfigUpdated events). One entry an object, its last
 * configuration's: one of before replaced, not kept beside it for a tab open days.
 */
const cache = new Map();
const cached = (path, stamp) => {
    const entry = cache.get(path);
    return entry && entry.stamp === stamp ? entry : null;
};
const pending = new Map();

/** Forgets what was read: at the end of a session (app/session), and for the tests. */
export const clearKeyStats = () => {
    cache.clear();
    pending.clear();
};

const stampOf = (configs) => Object.values(configs ?? {})
    .map((c) => `${c?.csum ?? ""}@${c?.updated_at ?? ""}`)
    .sort()
    .join(",");

async function readKeys(path) {
    const {namespace, kind, name} = parseObjectPath(path);
    const response = await authFetch(
        `${URL_OBJECT}/${encodeURIComponent(namespace)}/${kind}/${encodeURIComponent(name)}/data/keys`,
        {cache: "no-cache"},
    );
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const items = (await response.json()).items ?? [];
    return {count: items.length, size: items.reduce((n, item) => n + (item.size ?? 0), 0)};
}

/**
 * How many keys an object holding keys (a cfg, a sec, a usr, a registry, a store)
 * holds and their size as stored, the encoding included: `{count, size}`, as its
 * status publishes them; from a daemon publishing none, as /data/keys says them,
 * `null` while read. `undefined` for an object of another kind or one that could not
 * be read.
 */
export function useKeyStats(path) {
    const {kind} = parseObjectPath(path);
    const published = useDatastore(path);
    const fromStatus = useMemo(
        () => (published ? {count: published.keys ?? 0, size: published.size ?? 0} : undefined),
        [published],
    );
    const stats = useReadKeyStats(path, KEYED_KINDS.includes(kind) && !published);
    return fromStatus ?? stats;
}

/** The key stats of `path` read from /data/keys, while `keyed`; `undefined` otherwise. */
function useReadKeyStats(path, keyed) {
    const stamp = useEventStore((s) => (keyed ? stampOf(s.instanceConfig?.[path]) : ""));
    const key = `${path}#${stamp}`;
    const [stats, setStats] = useState(() => (keyed ? cached(path, stamp)?.value ?? null : undefined));

    useEffect(() => {
        if (!keyed) {
            setStats(undefined);
            return undefined;
        }
        const hit = cached(path, stamp);
        if (hit) {
            setStats(hit.value);
            return undefined;
        }
        let cancelled = false;
        setStats(null);
        // One read for every row showing the object, the same configuration.
        let read = pending.get(key);
        if (!read) {
            const reading = readKeys(path).catch(() => undefined).then((value) => {
                // Forgotten meanwhile, the session ended: kept for no one.
                if (pending.get(key) === reading) {
                    cache.set(path, {stamp, value});
                    pending.delete(key);
                }
                return value;
            });
            read = reading;
            pending.set(key, read);
        }
        read.then((value) => {
            if (!cancelled) setStats(value);
        });
        return () => {
            cancelled = true;
        };
    }, [key, keyed, path, stamp]);

    return stats;
}
