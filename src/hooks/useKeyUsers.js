import {useEffect, useMemo, useState} from "react";
import useEventStore from "./useEventStore.js";
import {URL_OBJECT} from "../config/apiPath.js";
import {parseObjectPath} from "../utils/objectUtils.jsx";
import {pacedFetch} from "../services/paced-fetch.js";
import {datastoreReaders, keyUseQuery, keyUses} from "../app/key-users";

/*
 * The lines of the services reading the keys of the datastore `path`: who reads
 * it, from the instance configurations the daemon publishes (their resources'
 * `uses`), at no request; which keys, from the lines of those resources, evaluated
 * on a node of theirs, a request an object (app/key-users).
 *
 * The lines read kept by object, while its configuration is the same (its checksum
 * on each node): the datastore shown again, its readers are not asked again. An
 * object whose lines could not be read (a namespace the user may not read) is
 * told apart, its keys not known.
 */

/** The lines read, by `object#node#rids`: {stamp, uses}, the configuration they are of. */
const cache = new Map();
const pending = new Map();

/** Forgets what was read: at the end of a session (app/session), and for the tests. */
export const clearKeyUsers = () => {
    cache.clear();
    pending.clear();
};

/** The configuration of an object, as its nodes say it: read again once it changes. */
const stampOf = (configs) => Object.values(configs ?? {})
    .map((c) => c?.csum ?? "")
    .sort()
    .join(",");

/** The readers of `path`, with the stamp of their configuration, as a string: stable while none changes. */
const readersOf = (path) => (s) => JSON.stringify(datastoreReaders(s.instanceConfig, path)
    .map((r) => ({...r, stamp: stampOf(s.instanceConfig?.[r.object])})));

/** The keywords evaluated of a reader naming keys, null when they could not be read. */
async function readItems({object, node, rids, stamp}) {
    const key = `${object}#${node}#${rids.join(",")}`;
    const known = cache.get(key);
    if (known && known.stamp === stamp) return known.uses;
    if (pending.has(key)) return pending.get(key);
    const {namespace, kind, name} = parseObjectPath(object);
    const url = `${URL_OBJECT}/${encodeURIComponent(namespace)}/${encodeURIComponent(kind)}/${encodeURIComponent(name)}/config?${keyUseQuery(node, rids)}`;
    const read = pacedFetch(url, {cache: "no-cache"})
        .then(async (response) => {
            if (!response.ok) return null;
            const data = await response.json();
            // All the lines of the object, of every datastore: those of this one picked when shown.
            return Array.isArray(data?.items) ? data.items : [];
        })
        .catch(() => null)
        .then((items) => {
            pending.delete(key);
            if (items !== null) cache.set(key, {stamp, uses: items});
            return items;
        });
    pending.set(key, read);
    return read;
}

/**
 * The lines reading keys of the datastore `path` ({uses, unknown, loading}): `uses`,
 * a line each ({object, rid, keyword, key}); `unknown`, the readers whose lines
 * could not be read. While `enabled`.
 */
export function useKeyUsers(path, enabled = true) {
    const signature = useEventStore(enabled ? readersOf(path) : () => "[]");
    const readers = useMemo(() => JSON.parse(signature ?? "[]"), [signature]);
    const [state, setState] = useState({uses: [], unknown: [], loading: false});

    useEffect(() => {
        if (readers.length === 0) {
            setState({uses: [], unknown: [], loading: false});
            return undefined;
        }
        let live = true;
        setState((prev) => ({...prev, loading: true}));
        Promise.all(readers.map(readItems)).then((results) => {
            if (!live) return;
            const uses = [];
            const unknown = [];
            results.forEach((items, i) => {
                const reader = readers[i];
                if (items === null) unknown.push(reader.object);
                else uses.push(...keyUses(items, reader.object, path));
            });
            setState({uses, unknown, loading: false});
        });
        return () => {
            live = false;
        };
    }, [readers, path]);

    return state;
}
