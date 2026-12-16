import React, {useCallback, useEffect, useMemo, useState} from "react";
import {useTranslation} from "react-i18next";
import {URL_STORE} from "../config/apiPath.js";
import {usePanelSearch, usePeek} from "../app/panel-search";
import {storeRef, storeSource} from "../app/store-config";
import {useGrants} from "../hooks/useGrants";
import {Alert} from "../ui/components/Alert";
import {Button} from "../ui/components/Button";
import {Spinner} from "../ui/components/Spinner";
import {Table, HeaderRow, HeaderCell, SortHeaderCell, Row, Cell, EmptyRow} from "../ui/components/Table";
import {CrossLink} from "../app/CrossLink";
import {useColumnChoice} from "./ColumnPicker";
import {AgeTime} from "./AgeTime";
import {useBytes, useStoreChanges} from "./StorePanel";
import {PlusIcon} from "../ui/icons";
import {StoreDetailPanel} from "./RecordPanels";
import {StoreWizard} from "./StoreWizard";
import {read, readNodes} from "./SectionConfig";
import {useSettle} from "../hooks/useSettle";
import {clusterSection, secSection, useObjectSelection} from "./ObjectSelection";

/**
 * The space a store has left: the backend's; on a store of each node's own, the least
 * a node has, the one to fill first. Undefined, none said.
 */
function freeOf(store) {
    if (store.stats?.free_bytes !== undefined) return {bytes: store.stats.free_bytes};
    const nodes = Object.entries(store.node_stats ?? {})
        .filter(([, s]) => s.free_bytes !== undefined)
        .sort(([a, x], [b, y]) => x.free_bytes - y.free_bytes || a.localeCompare(b));
    return nodes.length > 0 ? {bytes: nodes[0][1].free_bytes, node: nodes[0][0]} : undefined;
}

/** The section defining a store, of the cluster configuration or of a sec, as a selection holds it; undefined, an object. */
function sectionOf(store) {
    const ref = storeRef(store);
    const source = storeSource(ref);
    if (source.kind === "cluster") return {...clusterSection("store", source.name, "stores.panel"), ref};
    if (source.kind === "sec") return {...secSection(source.sec, "store", source.name, "stores.panel"), ref};
    return undefined;
}

/** The path of the object defining a store, a store object; undefined, a section. */
function objectPathOf(store) {
    const source = storeSource(storeRef(store));
    return source.kind === "object" ? source.path : undefined;
}

/**
 * The columns of the list, the name fixed: a row is never left without what it is.
 * Where it is defined (`object`): its object, the sec holding its section, or none, a
 * section of the cluster configuration. Its figures as the daemon sums them up, never
 * its snapshots: how many, of how many objects, the latest, the space left or saved,
 * the incomplete runs; whom it serves; whether it was reached.
 */
const COLUMNS = [
    {key: "name", labelKey: "common.name", fixed: true},
    {key: "object", labelKey: "objects.columns.object"},
    {key: "type", labelKey: "objects.columns.storeType"},
    {key: "url", labelKey: "objects.columns.url"},
    {key: "snapshots", labelKey: "stores.columns.snapshots"},
    {key: "objects", labelKey: "stores.columns.objects"},
    {key: "latest", labelKey: "stores.columns.latest"},
    {key: "free", labelKey: "stores.columns.free"},
    {key: "saved", labelKey: "stores.columns.saved"},
    {key: "incomplete", labelKey: "stores.columns.incomplete"},
    {key: "share", labelKey: "objects.columns.share"},
    {key: "state", labelKey: "common.state"},
];

/** The value of a store a column sorts by. */
const SORT_VALUES = {
    name: (s) => storeSource(storeRef(s)).name,
    object: (s) => {
        const source = storeSource(storeRef(s));
        return source.kind === "object" ? source.path : source.kind === "sec" ? source.sec : "";
    },
    type: (s) => s.type ?? "",
    url: (s) => s.url ?? "",
    snapshots: (s) => s.stats?.runs ?? -1,
    objects: (s) => s.stats?.objects ?? -1,
    latest: (s) => s.stats?.last_created_at ?? "",
    free: (s) => freeOf(s)?.bytes ?? -1,
    saved: (s) => s.stats?.logical_bytes ?? -1,
    incomplete: (s) => s.stats?.incomplete ?? -1,
    share: (s) => (s.share ?? []).join(","),
    state: (s) => (s.stats?.check_error ? 1 : 0),
};

/** Two values of a column, compared: numbers as numbers, the others as text. */
const compare = (a, b) => (typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b)));

/**
 * The stores the requester may use or read (GET /api/store), where the `sync.store`
 * resources keep their backups: a row each, as the pools are listed, its columns
 * chosen (COLUMNS). A store an object defines, a row of the object, as the Objects
 * page lists it: its box selecting it, the Actions menu acting on those selected;
 * opened, its object. The others, a section of the cluster configuration or of a sec,
 * root's box selecting them, deleted with the others selected; opened, their panel. Root adds one to the cluster configuration, its wizard.
 */
export default function Stores() {
    const {t} = useTranslation();
    const [stores, setStores] = useState(null);
    const [error, setError] = useState(null);
    const {sel, select, tab, setTab} = usePanelSearch();
    const isRoot = Object.prototype.hasOwnProperty.call(useGrants(), "root");
    const [adding, setAdding] = useState(null);
    /** The stores read, set and answered; none on an error, said. */
    const refresh = useCallback(async () => {
        try {
            const items = (await read(URL_STORE)).items ?? [];
            setStores(items);
            setError(null);
            return items;
        } catch (err) {
            setError(err.message);
            setStores((current) => current ?? []);
            // Not read: no store taken for gone (useSettle).
            return null;
        }
    }, []);

    useEffect(() => {
        void refresh();
    }, [refresh]);

    // Read again as runs and prunes change them: a failure keeps the rows shown.
    const changes = useStoreChanges();
    useEffect(() => {
        if (changes === 0) return undefined;
        let live = true;
        read(URL_STORE).then(
            (data) => live && (setStores(data.items ?? []), setError(null)),
            () => {},
        );
        return () => {
            live = false;
        };
    }, [changes]);

    // The list read until the store is there, or gone: no more once the page is left.
    const settle = useSettle();
    const added = async (name) => {
        setAdding(null);
        if (await settle(refresh, (items) => items.some((s) => storeRef(s) === name))) select(name);
    };
    const deleted = async (name) => {
        select(undefined);
        await settle(refresh, (items) => !items.some((s) => storeRef(s) === name));
    };
    // Those of the selection deleted: the panel of one closed, the list read until none is there.
    const sectionsDeleted = async (gone) => {
        const refs = gone.map((g) => g.ref);
        if (refs.includes(sel)) select(undefined);
        await settle(refresh, (items) => !items.some((s) => refs.includes(storeRef(s))));
    };
    const startAdding = async () => {
        let nodes = [];
        try {
            nodes = await readNodes();
        } catch {
            // Without the nodes, a per-node key is asked of none.
        }
        setAdding({nodes});
    };

    // Sorted by a column, the name at first, then by the reference of the store.
    const [sortColumn, setSortColumn] = useState("name");
    const [sortDirection, setSortDirection] = useState("asc");
    const sorted = useMemo(() => {
        const value = SORT_VALUES[sortColumn] ?? SORT_VALUES.name;
        return [...(stores ?? [])].sort((a, b) => {
            const diff = compare(value(a), value(b)) || storeRef(a).localeCompare(storeRef(b));
            return sortDirection === "asc" ? diff : -diff;
        });
    }, [stores, sortColumn, sortDirection]);
    const handleSort = (column) => {
        if (sortColumn === column) setSortDirection((d) => (d === "asc" ? "desc" : "asc"));
        else {
            setSortColumn(column);
            setSortDirection("asc");
        }
    };

    // The columns chosen, of all the list has; the column sorted on hidden, sorted on the name again.
    const allColumns = useMemo(() => COLUMNS.map((c) => ({...c, label: t(c.labelKey)})), [t]);
    const {hidden, shown: showsColumn, picker} = useColumnChoice("stores", allColumns);
    const columns = COLUMNS.filter((c) => showsColumn(c.key));
    useEffect(() => {
        if (hidden.includes(sortColumn)) {
            setSortColumn("name");
            setSortDirection("asc");
        }
    }, [hidden, sortColumn]);

    // The stores an object defines, as the Objects page lists them: a box each,
    // selected, acted on together; opened, their object. Those of a section, of the
    // cluster configuration or of a sec, their panel.
    const peek = usePeek();
    const objectPaths = useMemo(() => sorted.map(objectPathOf).filter(Boolean), [sorted]);
    // Those of a section, root's, selected too, deleted together.
    const sections = useMemo(() => (isRoot ? sorted.map(sectionOf).filter(Boolean) : []), [sorted, isRoot]);
    const objects = useObjectSelection(objectPaths, sections, {onSectionsDeleted: sectionsDeleted});
    const boxes = objects.selectAll !== null;
    const bytes = useBytes();
    const dash = "–";

    /** The cell of a column of a store. */
    const cell = (key, store) => {
        const stats = store.stats;
        const source = storeSource(storeRef(store));
        switch (key) {
            case "object":
                return source.kind === "object" ? <CrossLink kind="object" id={source.path}>{source.path}</CrossLink>
                    : source.kind === "sec" ? <CrossLink kind="object" id={source.sec}>{t("stores.card.sec", {sec: source.sec})}</CrossLink>
                    : <span className="text-ink-muted" title={t("stores.card.cluster")}>{dash}</span>;
            case "type":
                return store.type || dash;
            case "url":
                return <span className="font-mono text-data">{store.url || dash}</span>;
            case "snapshots":
                return stats?.runs ?? dash;
            case "objects":
                return stats?.objects ?? dash;
            case "latest":
                return stats?.last_created_at ? <AgeTime value={stats.last_created_at}/> : dash;
            case "free": {
                // A store of each node's own: the node with the least, the one to fill first.
                const free = freeOf(store);
                if (free === undefined) return dash;
                return free.node ? <>{bytes(free.bytes)} <span className="text-ink-muted">{free.node}</span></> : bytes(free.bytes);
            }
            case "saved":
                return stats?.logical_bytes > 0 ? bytes(stats.logical_bytes) : dash;
            case "incomplete":
                return stats?.incomplete > 0 ? <span className="text-state-warn">{stats.incomplete}</span> : stats ? 0 : dash;
            case "share": {
                const share = store.share?.includes("*") ? [t("stores.everyNamespace")] : (store.share ?? []);
                return share.length === 0 ? <span className="text-ink-muted">{t("stores.none")}</span> : share.join(", ");
            }
            case "state":
                return !stats ? <span className="text-ink-muted">{t("stores.panel.noStats")}</span>
                    : stats.check_error ? <span className="text-state-warn">{t("stores.check.unreached")}</span> : dash;
            default:
                return null;
        }
    };
    const NUMERIC = ["snapshots", "objects", "free", "saved", "incomplete"];

    return (
        <div className="p-4 space-y-3">
            {/* The columns chosen, the objects selected and their actions; for root, the new store at the end of the line. */}
            <div className="flex flex-wrap items-center gap-3">
                {picker}
                {objects.tools}
                {isRoot && (
                    <Button className="ml-auto" size="sm" variant="create" icon={<PlusIcon className="h-4 w-4"/>} onClick={startAdding}>
                        {t("stores.add")}
                    </Button>
                )}
            </div>
            {objects.feedback}
            {error && (
                <Alert action={<Button size="sm" onClick={() => void refresh()}>{t("common.retry")}</Button>}>
                    {t("stores.loadError", {message: error})}
                </Alert>
            )}
            {stores === null ? (
                <div className="flex justify-center py-8"><Spinner label={t("stores.loading")}/></div>
            ) : (
                <Table sticky cards aria-label={t("stores.caption")}>
                    <thead>
                        <HeaderRow>
                            {boxes && <HeaderCell className="w-8">{objects.selectAll}</HeaderCell>}
                            {columns.map(({key, labelKey}) => (
                                <SortHeaderCell
                                    key={key}
                                    label={t(labelKey)}
                                    active={sortColumn === key}
                                    direction={sortDirection}
                                    onSort={() => handleSort(key)}
                                />
                            ))}
                        </HeaderRow>
                    </thead>
                    <tbody>
                        {sorted.map((store) => {
                            const ref = storeRef(store);
                            const path = objectPathOf(store);
                            const section = sectionOf(store);
                            return (
                                <Row
                                    key={ref}
                                    data-store={ref}
                                    onActivate={path ? () => peek("object", path) : () => select(ref)}
                                    selected={path ? objects.selected.includes(path)
                                        : sel === ref || objects.selectedSections.some((s) => s.id === section?.id)}
                                >
                                    {boxes && <Cell className="w-8">{path ? objects.checkbox(path) : section && sections.length > 0 && objects.checkbox(section.id)}</Cell>}
                                    <Cell className="font-medium whitespace-nowrap">{storeSource(ref).name}</Cell>
                                    {columns.slice(1).map(({key}) => (
                                        <Cell key={key} numeric={NUMERIC.includes(key)} className={key === "url" ? "break-all" : "whitespace-nowrap"}>
                                            {cell(key, store)}
                                        </Cell>
                                    ))}
                                </Row>
                            );
                        })}
                        {sorted.length === 0 && <EmptyRow colSpan={columns.length + (boxes ? 1 : 0)}>{t("stores.empty")}</EmptyRow>}
                    </tbody>
                </Table>
            )}
            {objects.dialog}
            <StoreDetailPanel name={sel} tab={tab} onTabChange={setTab} onClose={() => select(undefined)} onDeleted={deleted}/>
            {adding && <StoreWizard stores={stores ?? []} nodes={adding.nodes} onClose={() => setAdding(null)} onSaved={added}/>}
        </div>
    );
}
