import {useEffect, useMemo, useRef, useState} from "react";
import {URL_NODE} from "../config/apiPath.js";
import {authHeaders} from "../services/api.jsx";
import {pacedFetch} from "../services/paced-fetch.js";
import {parseObjectPath} from "../utils/objectUtils.jsx";

/*
 * The configurations of the objects of a list validated, as `om <path> config
 * validate` does it on a node of the object (GET `.../instance/path/.../config/validate`
 * of that node): one request an object, a few at a time, its result kept while its
 * configuration is the same, validated again once it changed (its checksum, as the
 * node says it).
 *
 * By the hundred on a large cluster, they go through the budget of the requests to
 * the daemon (paced-fetch), in the background: after the actions and the tray, the
 * page keeping its share, held while the daemon says it is asked too often (429).
 * Sent as they came, four at a time as fast as answered, they used up the throttle of
 * the address (20 a second, bursts of 100), the event stream of the page refused.
 *
 * The results kept beyond the list (the cache, of the module) and beyond a reload (the
 * storage of the tab, sessionStorage): the list left and come back to, the page
 * reloaded, an object of the same configuration on the same node is not validated
 * again. Not forever: the daemon checks the node too (a network the node has no
 * configuration of), its result changing with no change of the configuration; one
 * of an earlier visit older than MAX_AGE_MS is asked again. One of this visit stays
 * good while its configuration is the same, as before: a page left open asks nothing.
 * Kept for the user who asked them (the subject of the token): another signed in on
 * the tab is told none of them.
 */

/** How many validations asked at once. */
const PARALLEL = 4;

/** How long a result of an earlier visit is taken as good still. */
export const MAX_AGE_MS = 5 * 60 * 1000;

/** Where the results are kept in the storage of the tab. */
const STORAGE_KEY = "om3-webapp.configValidations";

/** Who asks: the issuer and the subject of the token; none, a token not read. */
const whoOf = (token) => {
    try {
        const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
        const {iss, sub} = JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, "=")));
        return sub ? `${iss ?? ""}/${sub}` : null;
    } catch {
        return null;
    }
};

/**
 * The results known, by the name of the object: {stamp, level, at}, the configuration
 * it is of (`node@csum`), what was found (null, none known), when. Of the user `who`.
 */
let cache = null;
// The validations asked and not answered yet, `name#stamp`: none asked twice at once.
const asked = new Set();
let saving = null;

const load = (who) => {
    if (cache?.who === who) return cache.results;
    let results = new Map();
    try {
        const stored = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null");
        if (stored?.who === who && Array.isArray(stored.results)) results = new Map(stored.results);
    } catch {
        // None kept, or unreadable: validated again.
    }
    cache = {who, results};
    return results;
};

// Saved once the answers of a turn are in, not at each one.
const save = () => {
    if (saving) return;
    saving = setTimeout(() => {
        saving = null;
        try {
            sessionStorage.setItem(STORAGE_KEY, JSON.stringify({who: cache.who, results: [...cache.results]}));
        } catch {
            // No storage, or full: kept for the tab's life only.
        }
    }, 0);
};

/** The results forgotten, of the module and of the tab: for the tests. */
export const resetConfigValidations = () => {
    cache = null;
    asked.clear();
    clearTimeout(saving);
    saving = null;
    try {
        sessionStorage.removeItem(STORAGE_KEY);
    } catch {
        // Nothing kept.
    }
};

/** A result good still for `stamp`: of this visit (since `since`), or of an earlier one young enough. */
const fresh = (entry, stamp, since, now) =>
    entry?.stamp === stamp && (entry.at >= since || now - entry.at < MAX_AGE_MS);

/** The levels of the results good still, of the objects of `wanted`. */
const levelsOf = (results, wanted, since) => {
    const now = Date.now();
    const levels = new Map();
    for (const {name, stamp} of wanted) {
        const entry = results.get(name);
        if (fresh(entry, stamp, since, now) && entry.level != null) levels.set(name, entry.level);
    }
    return levels;
};

/** What a validation found: an error, else a warning, else valid; undefined, none known. */
export const validationLevel = (alerts) => {
    if (!Array.isArray(alerts)) return undefined;
    if (alerts.some((a) => a.level === "error")) return "error";
    if (alerts.some((a) => a.level === "warning")) return "warning";
    return "valid";
};

/** The node an object is validated on: the first by name of those it has an instance or a configuration on. */
const nodeOf = (instances, configs) => [...new Set([...Object.keys(instances ?? {}), ...Object.keys(configs ?? {})])].sort()[0];

/** The lists shown, told each answer: one come after the list that asked it left, to the one shown since. */
const listeners = new Set();

/** A level set, or dropped (undefined, null), in `prev`; the same map when unchanged. */
const withLevel = (prev, name, level) => {
    if ((level ?? undefined) === prev.get(name)) return prev;
    const next = new Map(prev);
    if (level == null) next.delete(name); else next.set(name, level);
    return next;
};

/**
 * The validation of the configuration of each object of `names`, by its name, as
 * validationLevel says it, read while `enabled`: one validated not yet, or that could
 * not be, has none. `instances` and `configs`, the instance statuses and the
 * configurations of the objects by name and node, as the event store holds them.
 */
export function useConfigValidations(names, {instances, configs, enabled = true}) {
    // The results of this visit are good while their configuration is the same; of an earlier one, for a while.
    const since = useRef(Date.now());

    // What to validate: each object its node, and the stamp of its configuration there.
    const wanted = useMemo(() => {
        if (!enabled) return [];
        return names.map((name) => {
            const node = nodeOf(instances?.[name], configs?.[name]);
            return node && {name, node, stamp: `${node}@${configs?.[name]?.[node]?.csum ?? ""}`};
        }).filter(Boolean);
    }, [names, instances, configs, enabled]);

    // Those known already, shown at once: the list come back to, its Config filter counted from the start.
    const [levels, setLevels] = useState(() =>
        levelsOf(load(whoOf(localStorage.getItem("authToken") ?? "")), wanted, since.current));

    useEffect(() => {
        const listener = (name, level) => setLevels((prev) => withLevel(prev, name, level));
        listeners.add(listener);
        return () => {
            listeners.delete(listener);
        };
    }, []);

    useEffect(() => {
        let live = true;
        const who = whoOf(localStorage.getItem("authToken") ?? "");
        const results = load(who);
        const now = Date.now();
        const queue = [];
        const known = [];
        for (const want of wanted) {
            const entry = results.get(want.name);
            if (fresh(entry, want.stamp, since.current, now)) known.push([want.name, entry.level]);
            else if (!asked.has(`${want.name}#${want.stamp}`)) queue.push(want);
        }
        if (known.length > 0) setLevels((prev) => known.reduce((acc, [name, level]) => withLevel(acc, name, level), prev));
        const validate = async ({name, node, stamp}) => {
            const key = `${name}#${stamp}`;
            asked.add(key);
            const {namespace, kind, name: short} = parseObjectPath(name);
            let level;
            let refused = false;
            try {
                const response = await pacedFetch(
                    `${URL_NODE}/${encodeURIComponent(node)}/instance/path/${namespace}/${kind}/${short}/config/validate`,
                    {headers: authHeaders(), cache: "no-cache"},
                    {background: true},
                );
                // Still refused for asking too often, once asked again: not validated, nor failed.
                refused = response.status === 429;
                if (response.ok) level = validationLevel((await response.json())?.items);
            } catch {
                // Not known: no validation for it.
            }
            asked.delete(key);
            // Another signed in meanwhile: not theirs, neither kept nor shown.
            if (refused || cache?.who !== who) return;
            // Kept for who asked it, even once the list left: come back to, it is not asked again.
            cache.results.set(name, {stamp, level: level ?? null, at: Date.now()});
            save();
            listeners.forEach((listener) => listener(name, level));
        };
        const run = async () => {
            while (live && queue.length > 0) await validate(queue.shift());
        };
        for (let i = 0; i < PARALLEL; i++) void run();
        // Those not asked yet, left to the next run; those asked, answered still.
        return () => {
            live = false;
        };
    }, [wanted]);

    return levels;
}
