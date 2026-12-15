import React from "react";
import {useTranslation} from "react-i18next";
import useEventStore from "../hooks/useEventStore.js";
import {useObjectData} from "../hooks/useObjectData";
import {useDatastore, useKeyStats} from "../hooks/useKeyStats";
import {Cell} from "../ui/components/Table";
import {NotProvisionedMark as PMark} from "../ui/components/StateMarks";
import {FrozenMark} from "../ui/components/FrozenMark";
import {formatBytes} from "../ui/lib/format";
import {UsageBar} from "../ui/components/UsageBar";
import {AlertTriangleIcon} from "../ui/icons";
import {parseObjectPath} from "../utils/objectUtils.jsx";
import {SymbolHelp} from "../app/SymbolHelp";
import {useVolumeSize} from "../hooks/useVolumeSizes";

/*
 * The cells of an object row, shared by the objects table and the object lists of
 * a namespace panel: its status, its orchestrate and topology, its keys.
 */

/** An availability as a mark state: n/a, or none, is "/", anything else unknown. */
const MARK_STATE = {up: "up", down: "down", warn: "warn", "n/a": "na", "": "na"};
export const markState = (avail) => MARK_STATE[avail ?? ""] ?? "unknown";

/** The not-provisioned mark: an icon in the down colour, named for screen readers. */
export const NotProvisionedMark = () => {
    const {t} = useTranslation();
    return (
        <PMark label={t("objects.notProvisioned")}/>
    );
};

/** Small muted text on one line: a global expect, a monitor state. */
export const SideText = ({children}) => (
    <span className="text-[0.75rem] whitespace-nowrap text-ink-muted">{children}</span>
);

/** The tint of an availability as text: n/a muted, an unknown value in the unknown tint. */
const AVAIL_INK = {up: "text-state-up", down: "text-state-down", warn: "text-state-warn", na: "text-ink-muted", unknown: "text-state-unknown"};

/** The degraded mark: the overall state of the object is warn, whatever its availability. */
const DegradedMark = () => {
    const {t} = useTranslation();
    return (
        <span role="img" aria-label={t("objects.degraded")}
              className="inline-flex text-state-warn">
            <AlertTriangleIcon className="h-3.5 w-3.5"/>
        </span>
    );
};

/**
 * The availability of the object as a bold word in its tint, the degraded mark when
 * its overall state is warn, then its frozen and not-provisioned marks and global expect.
 */
export const StatusMarks = React.memo(({avail, isDegraded, isNotProvisioned, frozen, globalExpect}) => {
    const {t} = useTranslation();
    const state = markState(avail);
    // Each mark said on hover, or a long press on a touch screen, as the legend of the
    // symbols says it; clicked by a mouse, at once, the row not opened; a tap the row's.
    return (
        <span className="inline-flex items-center gap-1.5">
            <span data-state={state} className={`font-semibold ${AVAIL_INK[state]}`}>{avail || "n/a"}</span>
            {isDegraded && <SymbolHelp inert meaning={t("legend.marks.overallWarn")}><DegradedMark/></SymbolHelp>}
            {frozen === "frozen" && <SymbolHelp inert meaning={t("legend.marks.frozen")}><FrozenMark frozen/></SymbolHelp>}
            {isNotProvisioned && <SymbolHelp inert meaning={t("legend.marks.notProvisioned")}><NotProvisionedMark/></SymbolHelp>}
            {globalExpect && <SideText>{globalExpect}</SideText>}
        </span>
    );
}, (prev, next) => prev.avail === next.avail && prev.isDegraded === next.isDegraded &&
    prev.isNotProvisioned === next.isNotProvisioned && prev.frozen === next.frozen &&
    prev.globalExpect === next.globalExpect);

/**
 * The flex parameters of an object in a badge, min-max then the target.
 */
export const FlexBadge = ({min, max, target}) => {
    const {t} = useTranslation();
    const hasTarget = target !== undefined && target !== null;
    return (
        <span data-flex="" className="inline-flex rounded-(--radius-control) border border-line px-1 text-data tabular-nums leading-tight text-ink-muted">
            {hasTarget ? `${min}-${max} · ${target}` : `${min}-${max}`}
        </span>

    );
};

/** The property cells of an object row, each read on its own from the store. */
/** The look of the small badge over a path, or over the name of a namespace. */
export const BADGE = "inline-flex h-4 shrink-0 items-center rounded-sm border border-line-strong px-0.5 text-[0.6875rem] leading-none font-medium text-ink-muted";

/** The kinds of the objects holding keys others use: install from, pull with, back up to. */
const DATASTORE_KINDS = ["cfg", "sec", "registry", "store"];

/**
 * The kinds of the objects defining a pool, a network, an array or a switch of the
 * cluster: configuration only, never orchestrated nor placed.
 */
export const CONFIG_KINDS = ["pool", "network", "array", "switch"];

/**
 * The orchestrate and the topology of an object as one small badge over its path,
 * where the narrow list has no column for them: "ha · failover", "start · flex"; the
 * topology alone for "no" orchestrate; the flex sizes left out. A cfg or a sec,
 * which has neither, "datastore"; a pool, a network or an array object, its kind. None else.
 */
export const OrchestrateBadge = ({objectName}) => {
    const {t} = useTranslation();
    const orchestrate = useEventStore((s) => s.objectStatus?.[objectName]?.orchestrate);
    const topology = useEventStore((s) => s.objectStatus?.[objectName]?.topology);
    const kind = parseObjectPath(objectName).kind;
    // What it defines, whatever its status says: not a service.
    if (CONFIG_KINDS.includes(kind)) return <span data-mark="kind" className={BADGE}>{kind}</span>;
    const parts = [
        (orchestrate === "ha" || orchestrate === "start") && [t("objects.columns.orchestrate"), orchestrate],
        topology && [t("objects.columns.topology"), topology],
    ].filter(Boolean);
    if (parts.length === 0) {
        if (!DATASTORE_KINDS.includes(kind)) return null;
        const datastore = t("objects.badges.datastore");
        return (
            <span data-mark="datastore" className={BADGE}>{datastore}</span>
        );
    }
    const label = parts.map(([name, value]) => `${name}: ${value}`).join(", ");
    return (
        <span
            role="img"
            aria-label={label}
            data-mark="orchestrate"
            className={BADGE}
        >
            <span aria-hidden="true">{parts.map(([, value]) => value).join(" · ")}</span>
        </span>
    );
};

/**
 * The instances of an object up out of its target: "1/1" for a failover, "2/3" for a
 * flex of target 3, its count alone without a target. Short of it, in the warn tint.
 */
export const UpCell = ({objectName}) => {
    const status = (s) => s.objectStatus?.[objectName];
    const up = useEventStore((s) => status(s)?.up_instances_count);
    const topology = useEventStore((s) => status(s)?.topology);
    const flexTarget = useEventStore((s) => status(s)?.flex?.target);
    const target = topology === "failover" ? 1 : topology === "flex" ? flexTarget : undefined;
    const short = up !== undefined && target !== undefined && up < target;
    return (
        <Cell className={short ? "whitespace-nowrap tabular-nums text-state-warn" : "whitespace-nowrap tabular-nums"}>
            {up === undefined ? "" : target === undefined ? up : `${up}/${target}`}
        </Cell>
    );
};

/**
 * The property cells of an object row. `narrow`, the orchestrate and the topology in
 * the badge by the path: the instances up out of the target alone in their place.
 */
/** The size a volume was made with; unknown, nothing. */
const SizeCell = ({objectName}) => {
    const {i18n} = useTranslation();
    const size = useVolumeSize(objectName);
    return <Cell numeric className="whitespace-nowrap">{size === undefined ? "" : formatBytes(size, i18n.language)}</Cell>;
};

/**
 * What a volume uses, as its instances measure it (`usage` of their status): of the
 * node using the most, a volume of several nodes holding a copy on each. None
 * measured, absent: not up, no filesystem, or not measured yet.
 */
export const volumeUsage = (instances) => Object.values(instances ?? {})
    .map((instance) => instance?.usage)
    .filter((usage) => Number.isFinite(usage?.used))
    .reduce((most, usage) => (most === undefined || usage.used > most.used ? usage : most), undefined);

/** The space a volume uses, and its part of what it can hold. */
const UsedCell = ({objectName}) => {
    const {t, i18n} = useTranslation();
    const used = useEventStore((s) => volumeUsage(s.objectInstanceStatus?.[objectName])?.used);
    const size = useEventStore((s) => volumeUsage(s.objectInstanceStatus?.[objectName])?.size);
    if (used === undefined) return <Cell numeric/>;
    return (
        <Cell numeric className="whitespace-nowrap">
            {/* The amount right-aligned in a slot of its own, the bars of the rows lined up after it; none used, 0. */}
            <span className="inline-flex items-center gap-2">
                <span className="inline-block w-[9ch] text-right tabular-nums">{used > 0 ? formatBytes(used, i18n.language) : "0 B"}</span>
                {size > 0 && <UsageBar value={(used / size) * 100} label={t("objects.columns.usedOf", {name: objectName})}/>}
            </span>
        </Cell>
    );
};

export const PropertyCells = ({objectName, narrow = false, columns = ["orchestrate", "topology"]}) => {
    // A pool, a network or an array object, neither orchestrated nor placed: its cells empty.
    const none = CONFIG_KINDS.includes(parseObjectPath(objectName).kind);
    const status = (s) => (none ? undefined : s.objectStatus?.[objectName]);
    const orchestrate = useEventStore((s) => status(s)?.orchestrate);
    const topology = useEventStore((s) => status(s)?.topology);
    const flexMin = useEventStore((s) => status(s)?.flex?.min);
    const flexMax = useEventStore((s) => status(s)?.flex?.max);
    const flexTarget = useEventStore((s) => status(s)?.flex?.target);
    const isFlex = topology === "flex" && flexMin !== undefined && flexMax !== undefined;

    // Narrow, the instances up alone, as the column of the nodes gone says them.
    const shown = narrow ? ["up"] : columns;
    return (
        <>
            {shown.map((column) => column === "up" ? (none ? <Cell key={column}/> : <UpCell key={column} objectName={objectName}/>)
                : column === "orchestrate" ? <Cell key={column} className="whitespace-nowrap">{orchestrate}</Cell>
                : column === "size" ? <SizeCell key={column} objectName={objectName}/>
                : column === "used" ? <UsedCell key={column} objectName={objectName}/>
                : (
                    <Cell key={column} className="whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                            {topology}
                            {isFlex && <FlexBadge min={flexMin} max={flexMax} target={flexTarget}/>}
                        </span>
                    </Cell>
                ))}
        </>
    );
};

/**
 * The columns of the lists of the objects holding keys, which have no status, as
 * `om <kind> ls` shows them: their keys, how many and their size as stored, and
 * the namespaces they are shared with; first, the server of a registry and the
 * user its pulls log in as, the type of a store and where it keeps the backups.
 */
const KEY_COLUMNS = ["keys", "keysSize", "share"];
const DATASTORE_COLUMNS = {
    registries: ["server", "username", ...KEY_COLUMNS],
    stores: ["storeType", "url", ...KEY_COLUMNS],
};
export const datastoreColumnsOf = (list) => DATASTORE_COLUMNS[list] ?? KEY_COLUMNS;

/** The columns of numbers, right-aligned. */
const NUMERIC_COLUMNS = ["keys", "keysSize"];
export const isNumericDatastoreColumn = (column) => NUMERIC_COLUMNS.includes(column);

/** The share of an object holding keys: "*" every namespace, the namespaces named, or none but its own. */
export const ShareText = ({share}) => {
    const {t} = useTranslation();
    if (!share?.length) return <span className="text-ink-muted">–</span>;
    if (share.includes("*")) return t("objects.share.all");
    return share.join(", ");
};

/**
 * The cells of an object holding keys, `columns` of datastoreColumnsOf: its keys,
 * how many and their size as stored, as its status publishes them (useKeyStats;
 * from an older daemon, read for the rows shown only, nothing while read), the
 * namespaces it is shared with, the server and user of a registry, the type and
 * url of a store. A dash for what the object has none of: the keys of the cluster
 * object, a registry with no user.
 */
export const DatastoreCells = ({objectName, columns = KEY_COLUMNS}) => {
    const {i18n} = useTranslation();
    const stats = useKeyStats(objectName);
    const share = useDatastore(objectName)?.share;
    const registry = useEventStore((s) => s.objectStatus?.[objectName]?.registry);
    const store = useEventStore((s) => s.objectStatus?.[objectName]?.store);
    const dash = <span className="text-ink-muted">–</span>;
    const text = (value) => (value ? value : dash);
    const cell = (column) => {
        switch (column) {
            case "keys":
                return stats === null ? "" : stats === undefined ? dash : stats.count;
            case "keysSize":
                return stats === null ? "" : stats === undefined ? dash : stats.size > 0 ? formatBytes(stats.size, i18n.language) : "0 B";
            case "share":
                return <ShareText share={share}/>;
            case "server":
                return text(registry?.server);
            case "username":
                return text(registry?.username);
            case "storeType":
                return text(store?.type);
            case "url":
                return text(store?.url);
            default:
                return null;
        }
    };
    return (
        <>
            {columns.map((column) => (
                <Cell
                    key={column}
                    numeric={isNumericDatastoreColumn(column)}
                    className={column === "url" ? "break-all" : "whitespace-nowrap tabular-nums"}
                    data-column={column}
                >
                    {cell(column)}
                </Cell>
            ))}
        </>
    );
};

/** The keys of an object, how many and their size: the first two cells of DatastoreCells. */
export const KeyCells = ({objectName}) => <DatastoreCells objectName={objectName} columns={["keys", "keysSize"]}/>;

/** The status of an object, read on its own from the store: its availability and marks. */
export const ObjectStatusMarks = ({objectName}) => {
    const objectData = useObjectData(objectName);
    const isDegraded = useEventStore((s) => s.objectStatus?.[objectName]?.overall === "warn");
    return (
        <StatusMarks
            avail={objectData.avail}
            isDegraded={isDegraded}
            isNotProvisioned={objectData.isNotProvisioned}
            frozen={objectData.frozen}
            globalExpect={objectData.globalExpect}
        />
    );
};

/** The status cell of an object row (ObjectStatusMarks). */
export const ObjectStatusCell = ({objectName}) => (
    <Cell className="whitespace-nowrap">
        <ObjectStatusMarks objectName={objectName}/>
    </Cell>
);
