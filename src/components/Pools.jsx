import React, {useCallback, useEffect, useRef, useState, useMemo} from "react";
import {useTranslation} from "react-i18next";
import {URL_POOL} from "../config/apiPath.js";
import {authFetch} from "../services/auth-fetch.js";
import logger from '../utils/logger.js';
import {Table, HeaderRow, HeaderCell, SortHeaderCell, Row, Cell, EmptyRow} from "../ui/components/Table";
import {Alert} from "../ui/components/Alert";
import {Button} from "../ui/components/Button";
import {Spinner} from "../ui/components/Spinner";
import {UsageBar} from "../ui/components/UsageBar";
import {PlusIcon} from "../ui/icons";
import {usePanelSearch, usePeek} from "../app/panel-search";
import {useGrants} from "../hooks/useGrants";
import {usePoolChanges} from "../hooks/useLiveChanges";
import {PoolDetailPanel} from "./RecordPanels";
import {PoolWizard} from "./PoolWizard";
import {readNodes} from "./SectionConfig";
import {useSettle} from "../hooks/useSettle";
import {useColumnChoice} from "./ColumnPicker";
import {CrossLink} from "../app/CrossLink";
import {clusterSection, useObjectSelection} from "./ObjectSelection";

/**
 * @typedef {Object} Pool
 * @property {string} [name]
 * @property {string} [type]
 * @property {number} [volume_count]
 * @property {number} [size]
 * @property {number} [used]
 * @property {string} [head]
 * @property {string} [path] its object, system/pool/<name>, when one defines it rather than a section of the cluster configuration
 */

// The name of a pool, fixed: a row is never left without what it is.
const COLUMNS = [
    {key: "name", labelKey: "common.name", fixed: true},
    // The object defining it, system/pool/<name>; none, a section of the cluster configuration.
    {key: "object", labelKey: "pools.columns.object"},
    {key: "type", labelKey: "common.type"},
    {key: "volume_count", labelKey: "pools.columns.volumeCount"},
    {key: "usage", labelKey: "pools.columns.usage"},
    {key: "head", labelKey: "pools.columns.head"},
];

/** The usage percentage, a small bar beside it: the row keeps one line. */
const Usage = ({pool}) => {
    const {t} = useTranslation();
    return (
        <UsageBar
            value={pool.size && pool.used >= 0 ? (pool.used / pool.size) * 100 : undefined}
            missing={t("common.notAvailable")}
            label={t("pools.usageOf", {name: pool.name || t("common.notAvailable")})}
        />
    );
};

/** The pools of the cluster; throws on a refusal. */
const readPools = async () => {
    const response = await authFetch(URL_POOL);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = await response.json();
    return Array.isArray(body?.items) ? body.items : [];
};

const Pools = () => {
    const {t} = useTranslation();
    /** @type {[Pool[], function]} */
    const [pools, setPools] = useState([]);
    const [loading, setLoading] = useState(true);
    /** @type {[boolean, function]} Whether the pools failed to load. */
    const [error, setError] = useState(false);
    const [sortColumn, setSortColumn] = useState("name");
    const [sortDirection, setSortDirection] = useState("asc");
    // The pool whose panel is open, and its tab, in the URL.
    const {sel, select, tab, setTab} = usePanelSearch();
    // Root writes the cluster configuration: a pool added from a wizard.
    const isRoot = Object.prototype.hasOwnProperty.call(useGrants(), "root");
    const [adding, setAdding] = useState(null);

    /** The pools read again, quietly, and answered; null on an error, not an empty list: a pool deleted not taken for gone. */
    const refresh = useCallback(async () => {
        try {
            const items = await readPools();
            setPools(items);
            return items;
        } catch (err) {
            logger.error("Error retrieving pools", err);
            return null;
        }
    }, []);

    // The list read until the pool is there, or gone: no more once the page is left.
    const settle = useSettle();
    const added = async (name) => {
        setAdding(null);
        if (await settle(refresh, (items) => items.some((p) => p.name === name))) select(name);
    };
    const deleted = async (name) => {
        select(undefined);
        await settle(refresh, (items) => !items.some((p) => p.name === name));
    };
    // Those of the selection deleted: the panel of one closed, the list read until none is there.
    const sectionsDeleted = async (names) => {
        if (names.includes(sel)) select(undefined);
        await settle(refresh, (items) => !items.some((p) => names.includes(p.name)));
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

    // Read again as the usage changes, a vol created or deleted.
    const changes = usePoolChanges();
    const shown = useRef(false);
    useEffect(() => {
        let isMounted = true;
        // Read again, a list shown: a failure keeps it.
        const again = changes > 0 && shown.current;

        const fetchPools = async () => {
            try {
                if (!again) {
                    setLoading(true);
                    setError(false);
                }
                const items = await readPools();
                if (isMounted) {
                    shown.current = true;
                    setPools(items);
                    setError(false);
                    setLoading(false);
                }
            } catch (err) {
                if (isMounted && !again) {
                    setPools([]);
                    setError(true);
                    setLoading(false);
                }
                logger.error("Error retrieving pools", err);
            }
        };

        void fetchPools();
        return () => {
            isMounted = false;
        };
    }, [changes]);

    // Memoize sorted pools to optimize performance
    /** @type {Pool[]} */
    const sortedPools = useMemo(() => {
        return [...pools].sort((a, b) => {
            let diff = 0;
            if (sortColumn === "name") {
                diff = (a.name || '').localeCompare(b.name || '');
            } else if (sortColumn === "object") {
                diff = (a.path || '').localeCompare(b.path || '');
            } else if (sortColumn === "type") {
                diff = (a.type || '').localeCompare(b.type || '');
            } else if (sortColumn === "volume_count") {
                diff = (a.volume_count ?? 0) - (b.volume_count ?? 0);
            } else if (sortColumn === "usage") {
                const usedPercentageA = a.size && a.used >= 0 ? (a.used / a.size) * 100 : 0;
                const usedPercentageB = b.size && b.used >= 0 ? (b.used / b.size) * 100 : 0;
                diff = usedPercentageA - usedPercentageB;
            } else if (sortColumn === "head") {
                diff = (a.head || '').localeCompare(b.head || '');
            }
            return sortDirection === "asc" ? diff : -diff;
        });
    }, [pools, sortColumn, sortDirection]);

    const handleRetry = () => {
        setLoading(true);
        setError(false);
        setPools([]);
        const fetchPools = async () => {
            try {
                setPools(await readPools());
                setLoading(false);
            } catch (err) {
                setPools([]);
                setError(true);
                setLoading(false);
                logger.error("Error retrieving pools", err);
            }
        };
        void fetchPools();
    };

    const handleSort = (column) => {
        if (sortColumn === column) {
            setSortDirection(sortDirection === "asc" ? "desc" : "asc");
        } else {
            setSortColumn(column);
            setSortDirection("asc");
        }
    };

    // The columns chosen, of all the list has.
    const allColumns = useMemo(() => COLUMNS.map((c) => ({...c, label: t(c.labelKey)})), [t]);
    const {hidden, shown: showsColumn, picker} = useColumnChoice("pools", allColumns);
    const columns = COLUMNS.filter((c) => showsColumn(c.key));
    // The column sorted on hidden: sorted on the name again, not by what is not seen.
    useEffect(() => {
        if (hidden.includes(sortColumn)) {
            setSortColumn("name");
            setSortDirection("asc");
        }
    }, [hidden, sortColumn]);

    const notAvailable = t("common.notAvailable");

    // The pools an object defines, as the Objects page lists them: selected, acted on
    // together; opened, their object. Those of a section, root's, selected, deleted
    // together; opened, their panel.
    const peek = usePeek();
    const objectPaths = useMemo(() => sortedPools.map((p) => p.path).filter(Boolean), [sortedPools]);
    const sections = useMemo(() => (isRoot ? sortedPools.filter((p) => !p.path && p.name).map((p) => clusterSection("pool", p.name, "pools.panel")) : []), [sortedPools, isRoot]);
    const objects = useObjectSelection(objectPaths, sections, {onSectionsDeleted: (gone) => sectionsDeleted(gone.map((g) => g.name))});
    const sectionOf = (pool) => (pool.path ? undefined : sections.find((s) => s.name === pool.name));
    const boxes = objects.selectAll !== null;
    const open = (pool) => (pool.path ? () => peek("object", pool.path) : pool.name ? () => select(pool.name) : undefined);

    return (
        <div className="p-4 space-y-3">
            {/* The columns chosen, the objects selected and their actions; for root, the new pool at the end of the line. */}
            <div className="flex flex-wrap items-center gap-3">
                {picker}
                {objects.tools}
                {isRoot && (
                    <Button className="ml-auto" size="sm" variant="create" icon={<PlusIcon className="h-4 w-4"/>} onClick={startAdding}>
                        {t("pools.add")}
                    </Button>
                )}
            </div>
            {objects.feedback}
            {loading ? (
                <div className="flex justify-center py-8">
                    <Spinner label={t("pools.loading")}/>
                </div>
            ) : error ? (
                <Alert
                    action={
                        <Button size="sm" onClick={handleRetry}>
                            {t("common.retry")}
                        </Button>
                    }
                >
                    {t("pools.loadError")}
                </Alert>
            ) : (
                <Table sticky cards>
                    <caption className="sr-only">{t("pools.caption")}</caption>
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
                        {sortedPools.length === 0 ? (
                            <EmptyRow colSpan={columns.length + (boxes ? 1 : 0)}>{t("pools.empty")}</EmptyRow>
                        ) : (
                            sortedPools.map((pool) => (
                                <Row
                                    key={pool.name || Math.random()}
                                    onActivate={open(pool)}
                                    selected={pool.path ? objects.selected.includes(pool.path)
                                        : Boolean(pool.name) && (sel === pool.name || objects.selectedSections.some((s) => s.name === pool.name))}
                                >
                                    {boxes && <Cell className="w-8">{pool.path ? objects.checkbox(pool.path) : sectionOf(pool) && objects.checkbox(sectionOf(pool).id)}</Cell>}
                                    <Cell className="font-medium">{pool.name || notAvailable}</Cell>
                                    {showsColumn("object") && <Cell className="whitespace-nowrap">{pool.path
                                        ? <CrossLink kind="object" id={pool.path}>{pool.path}</CrossLink>
                                        : <span className="text-ink-muted" title={t("pools.sectionOnly")}>–</span>}</Cell>}
                                    {showsColumn("type") && <Cell>{pool.type || notAvailable}</Cell>}
                                    {showsColumn("volume_count") && <Cell numeric>{pool.volume_count ?? notAvailable}</Cell>}
                                    {showsColumn("usage") && <Cell numeric><Usage pool={pool}/></Cell>}
                                    {showsColumn("head") && <Cell>{pool.head || notAvailable}</Cell>}
                                </Row>
                            ))
                        )}
                    </tbody>
                </Table>
            )}
            {objects.dialog}
            <PoolDetailPanel name={sel} tab={tab} onTabChange={setTab} onClose={() => select(undefined)} onDeleted={deleted}/>
            {adding && <PoolWizard pools={pools} nodes={adding.nodes} onClose={() => setAdding(null)} onSaved={added}/>}
        </div>
    );
};

export default Pools;
