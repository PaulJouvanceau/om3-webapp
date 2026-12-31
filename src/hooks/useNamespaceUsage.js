import {useCallback, useEffect, useMemo, useState} from "react";
import {URL_NETWORK, URL_NETWORK_IP, URL_OBJECT, URL_POOL} from "../config/apiPath.js";
import {claimSections, namespaceOf, networkHoldings, nscfgOf, parseClaims, poolHoldings} from "../app/namespace-usage";
import {namespacesUsage} from "../app/pg-usage";
import {useClusterNodes, usePgUsage} from "./usePgUsage";
import useEventStore from "./useEventStore";
import logger from "../utils/logger.js";
import {authFetch} from "../services/auth-fetch.js";

/** How often the pools, networks and claims are read again. */
export const USAGE_REFRESH_MS = 60000;


async function readJson(url) {
    const response = await authFetch(url, {cache: "no-cache"});
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return response.json();
}

/**
 * The configuration file of a namespace, which holds its claims: its claims, the
 * names of all its claim sections, and whether it exists; none when it has no nscfg. One the cluster status lists as
 * absent (`listed` false) not asked for: a 404 in the console of every page, every
 * minute, for nothing.
 */
export async function readClaims(namespace, listed) {
    if (listed === false) return {claims: [], sections: [], exists: false};
    const response = await authFetch(`${URL_OBJECT}/${encodeURIComponent(namespace)}/nscfg/namespace/config/file`, {cache: "no-cache"});
    if (response.status === 404) return {claims: [], sections: [], exists: false};
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    return {claims: parseClaims(text), sections: claimSections(text), exists: true};
}

/**
 * Whether the cluster status lists the configuration of each namespace, as a key
 * ("1" listed, "0" not, "?" the status not read yet: no object in it): a string,
 * the same from one event to the next while it says the same.
 */
const selectListed = (namespaces) => (state) => {
    const known = Object.keys(state.objectStatus ?? {}).length > 0;
    return namespaces.map((ns) => {
        if (!known) return "?";
        const {key} = nscfgOf(ns);
        return state.objectStatus[key] !== undefined || state.objectInstanceStatus?.[key] !== undefined ? "1" : "0";
    }).join("");
};

/**
 * The pools and networks of the cluster, what each namespace holds of them, and
 * the claims of each namespace of `namespaces`, read again every minute, and at
 * once on `reload`, after a change of the claims. `configured` says which have a
 * namespace configuration, where the claims are written: one the cluster status
 * lists as absent not read, read once it appears. One not read, such as refused to a
 * squatter of no role in the namespace, is no namespace claiming nothing: `unread`
 * says why, by namespace, its claims those of the last read, undefined without one.
 */
export function useNamespaceClaims(namespaces) {
    const [state, setState] = useState({pools: [], networks: [], poolsHeld: new Map(), networksHeld: new Map(), claims: {}, sections: {}, configured: {}, unread: {}, error: null, loaded: false});
    const [generation, setGeneration] = useState(0);
    const reload = useCallback(() => setGeneration((n) => n + 1), []);
    const key = namespaces.join(",");
    const select = useMemo(() => selectListed(namespaces), [key]); // eslint-disable-line react-hooks/exhaustive-deps
    const listed = useEventStore(select);
    useEffect(() => {
        let cancelled = false;
        const read = async () => {
            try {
                const [pools, volumes, networks, addresses] = await Promise.all(
                    [URL_POOL, `${URL_POOL}/volume`, URL_NETWORK, URL_NETWORK_IP].map(readJson)
                );
                const read = Object.fromEntries(await Promise.all(
                    namespaces.map(async (ns, i) => [ns, await readClaims(ns, {"1": true, "0": false}[listed[i]]).catch((error) => {
                        logger.warn("Failed to read the claims of", ns, error);
                        return {unread: error.message};
                    })])
                ));
                if (cancelled) return;
                // What was read of each namespace, or what was before.
                const kept = (field, before) => Object.fromEntries(
                    Object.entries(read).map(([ns, r]) => [ns, r.unread === undefined ? r[field] : before[ns]])
                );
                setState((previous) => ({
                    pools: pools.items ?? [],
                    networks: networks.items ?? [],
                    poolsHeld: poolHoldings(volumes.items ?? []),
                    networksHeld: networkHoldings(addresses.items ?? []),
                    claims: kept("claims", previous.claims),
                    sections: kept("sections", previous.sections),
                    configured: kept("exists", previous.configured),
                    unread: Object.fromEntries(Object.entries(read).filter(([, r]) => r.unread !== undefined).map(([ns, r]) => [ns, r.unread])),
                    error: null,
                    loaded: true,
                }));
            } catch (error) {
                if (!cancelled) setState((previous) => ({...previous, error: error.message, loaded: true}));
            }
        };
        void read();
        const timer = setInterval(read, USAGE_REFRESH_MS);
        return () => {
            cancelled = true;
            clearInterval(timer);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key, listed, generation]);
    return useMemo(() => ({...state, reload}), [state, reload]);
}

/**
 * The cpu and memory the objects of each namespace use, summed over their cgroups
 * on every node of the cluster (usePgUsage): the cpu in cpus, null until a second
 * reading tells it, the memory in bytes.
 */
export function useNamespacePg() {
    const nodes = useClusterNodes();
    const usage = usePgUsage(nodes);
    return useMemo(() => namespacesUsage(usage, namespaceOf), [usage]);
}
