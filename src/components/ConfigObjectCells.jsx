import {createContext, useCallback, useContext, useEffect, useRef, useState} from "react";
import {useTranslation} from "react-i18next";
import {URL_NETWORK, URL_POOL} from "../config/apiPath.js";
import {authFetch} from "../services/auth-fetch.js";
import logger from "../utils/logger.js";
import {usePoolChanges} from "../hooks/useLiveChanges";
import {useIsRoot} from "../hooks/useGrants";
import {useNetworkChanges} from "./NetworkPanel";
import {arrayFacts, useArrays} from "./ArrayPanel";
import {DatastoreCells} from "./ObjectCells";
import {Cell} from "../ui/components/Table";
import {UsageBar} from "../ui/components/UsageBar";
import {parseObjectPath} from "../utils/objectUtils.jsx";

/*
 * The lists of the objects defining a pool, a network or an array of the cluster
 * (system/pool/<name>, system/network/<name>, system/array/<name>): configuration
 * only, no status, no resource, no placement. What tells them apart, their type, how
 * much of them is used, where an array is reached, is in no object status: read from
 * the lists of the pools, the networks and the arrays, as their pages read them,
 * while such a list is shown. The keys of an array, from its status, as a cfg's.
 */

/** The lists of the objects defining a pool, a network or an array. */
export const CONFIG_LISTS = ["pools", "networks", "arrays"];

/** The columns of each list, past the object: as the Pools, Network and Arrays pages show them. */
const CONFIG_COLUMNS = {
    pools: ["type", "volumeCount", "usage", "head"],
    networks: ["type", "network", "usage"],
    arrays: ["type", "endpoint", "user", "pools", "keys"],
};
export const configColumnsOf = (list) => CONFIG_COLUMNS[list] ?? [];

/** The title of each column, the keys of the Pools and Network pages. */
const LABEL_KEYS = {
    pools: {type: "common.type", volumeCount: "pools.columns.volumeCount", usage: "pools.columns.usage", head: "pools.columns.head"},
    networks: {type: "common.type", network: "networks.columns.network", usage: "networks.columns.usage"},
    arrays: {type: "common.type", endpoint: "arrays.facts.endpoint", user: "objects.columns.username", pools: "objects.lists.pools", keys: "objects.columns.keys"},
};
export const configColumnLabel = (t, list, column) => t(LABEL_KEYS[list]?.[column] ?? column);

/** The columns of numbers, right-aligned. */
const NUMERIC_COLUMNS = ["volumeCount", "usage"];

const LIST_URL = {pools: URL_POOL, networks: URL_NETWORK};
const KIND_OF_LIST = {pools: "pool", networks: "network", arrays: "array"};

/**
 * The items of a list by the path of the object defining each: its `path`; an older
 * daemon naming none, the path an object of its name has, system/<kind>/<name>.
 */
export const itemsByPath = (list, items) => {
    const byPath = new Map();
    for (const item of items ?? []) {
        if (item?.name) byPath.set(`system/${KIND_OF_LIST[list]}/${item.name}`, item);
    }
    for (const item of items ?? []) {
        if (item?.path) byPath.set(item.path, item);
    }
    return byPath;
};

/**
 * The list read once, then again on each change `changes` counts; a failure to read
 * again keeps what was read, a first one leaves none (an empty map: dashes).
 */
function useListRead(list, changes, onRead) {
    const read = useRef(false);
    useEffect(() => {
        let live = true;
        authFetch(LIST_URL[list])
            .then((response) => {
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                return response.json();
            })
            .then((body) => {
                if (!live) return;
                read.current = true;
                onRead(list, itemsByPath(list, Array.isArray(body?.items) ? body.items : []));
            })
            .catch((err) => {
                logger.error(`Error retrieving ${list}`, err);
                if (live && !read.current) onRead(list, new Map());
            });
        return () => {
            live = false;
        };
        // `onRead` sets a state, the same function every render.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [list, changes]);
}

/** The pools read, again as their usage changes, a vol created or deleted (usePoolChanges). */
const PoolsReader = ({onRead}) => {
    useListRead("pools", usePoolChanges(), onRead);
    return null;
};

/** The networks read, again as they, the cluster configuration or the addresses change (useNetworkChanges). */
const NetworksReader = ({onRead}) => {
    useListRead("networks", useNetworkChanges(), onRead);
    return null;
};

/**
 * The arrays read (useArrays), root only, their facts (arrayFacts) by path. Another
 * user, the array API refusing it: none, dashes; the grants not read yet, nothing.
 */
const ArraysReader = ({onRead}) => {
    const isRoot = useIsRoot();
    const {data} = useArrays(isRoot === true);
    useEffect(() => {
        if (isRoot === false) {
            onRead("arrays", new Map());
        } else if (isRoot && data) {
            const byPath = itemsByPath("arrays", data.items);
            onRead("arrays", new Map([...byPath].map(([path, item]) => [path, arrayFacts(item, data.config, data.objects)])));
        }
    }, [isRoot, data, onRead]);
    return null;
};

/**
 * The figures of the objects of `list`, a pool, a network or an array list, by their
 * path: null while read, or for another list. `reader`, to render, reads them while
 * rendered: on another list, none, nothing read.
 */
export function useConfigFigures(list) {
    const [read, setRead] = useState({list: null, byPath: null});
    const onRead = useCallback((of, byPath) => setRead({list: of, byPath}), []);
    const reader = list === "pools" ? <PoolsReader onRead={onRead}/>
        : list === "networks" ? <NetworksReader onRead={onRead}/>
        : list === "arrays" ? <ArraysReader onRead={onRead}/>
        : null;
    return {figures: read.list === list ? read.byPath : null, reader};
}

/** The figures of the objects of the list shown, for its cells: null while read. */
export const ConfigFiguresContext = createContext(null);

/**
 * The cells of an object defining a pool, a network or an array, `columns` of
 * configColumnsOf: its type, its volumes, its range, its usage as a bar, its head,
 * where an array is reached, as whom, the pools on it, as the lists of the pools, the
 * networks and the arrays say them; the keys of an array, from its status
 * (DatastoreCells). Nothing while read; a dash for what they do not say, or an
 * object they do not hold.
 */
export const ConfigObjectCells = ({objectName, list, columns}) => {
    const {t} = useTranslation();
    const figures = useContext(ConfigFiguresContext);
    const item = figures?.get(objectName);
    const dash = <span className="text-ink-muted">–</span>;
    const text = (value) => (value === undefined || value === null || value === "" ? dash : value);
    const cell = (column) => {
        if (figures === null) return "";
        switch (column) {
            case "type":
                return text(item?.type);
            case "volumeCount":
                return text(item?.volume_count);
            case "head":
                return text(item?.head);
            case "network":
                return text(item?.network);
            case "endpoint":
                return item?.endpoint ? <span className="font-mono text-data">{item.endpoint}</span> : dash;
            case "user":
                return text(item?.user);
            case "pools":
                return item?.pools?.length ? item.pools.join(", ") : dash;
            case "usage":
                return (
                    <UsageBar
                        value={item?.size > 0 && item.used >= 0 ? (item.used / item.size) * 100 : undefined}
                        missing={t("common.notAvailable")}
                        label={t(list === "pools" ? "pools.usageOf" : "networks.usageOf", {name: parseObjectPath(objectName).name})}
                    />
                );
            default:
                return null;
        }
    };
    return (
        <>
            {columns.map((column) => column === "keys" ? <DatastoreCells key={column} objectName={objectName} columns={["keys"]}/> : (
                <Cell key={column} numeric={NUMERIC_COLUMNS.includes(column)} className="whitespace-nowrap tabular-nums" data-column={column}>
                    {cell(column)}
                </Cell>
            ))}
        </>
    );
};
