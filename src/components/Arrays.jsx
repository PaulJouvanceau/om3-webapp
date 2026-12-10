import React, {useEffect, useMemo, useState} from "react";
import {useTranslation} from "react-i18next";
import {URL_ARRAY} from "../config/apiPath.js";
import {usePanelSearch, usePeek} from "../app/panel-search";
import {useIsRoot} from "../hooks/useGrants";
import {Alert} from "../ui/components/Alert";
import {Button} from "../ui/components/Button";
import {Spinner} from "../ui/components/Spinner";
import {Table, HeaderRow, HeaderCell, SortHeaderCell, Row, Cell, EmptyRow} from "../ui/components/Table";
import {CrossLink} from "../app/CrossLink";
import {useColumnChoice} from "./ColumnPicker";
import {PlusIcon} from "../ui/icons";
import {ArrayDetailPanel} from "./RecordPanels";
import {ArrayWizard, arrayFacts, useArrays} from "./ArrayPanel";
import {read, readNodes} from "./SectionConfig";
import {useSettle} from "../hooks/useSettle";
import {clusterSection, useObjectSelection} from "./ObjectSelection";

/**
 * The columns of the list, the name fixed: a row is never left without what it is.
 * Where it is defined (`object`): its object, or none, a section of the cluster
 * configuration; what it is, where the nodes reach it, as whom, the pools on it.
 */
const COLUMNS = [
    {key: "name", labelKey: "common.name", fixed: true},
    {key: "object", labelKey: "objects.columns.object"},
    {key: "type", labelKey: "common.type"},
    {key: "endpoint", labelKey: "arrays.facts.endpoint"},
    {key: "user", labelKey: "arrays.facts.user"},
    {key: "pools", labelKey: "arrays.facts.pools"},
];

/** The value of an array's facts a column sorts by. */
const SORT_VALUES = {
    name: (f) => f.name,
    object: (f) => f.path ?? "",
    type: (f) => f.type ?? "",
    endpoint: (f) => f.endpoint ?? "",
    user: (f) => f.user ?? "",
    pools: (f) => f.pools.length,
};

/**
 * The storage arrays of the cluster configuration and of the array objects (GET
 * /api/array), root only: a row each, as the pools are listed, its columns chosen
 * (COLUMNS). An array an object defines, a row of the object, as the Objects page
 * lists it: its box selecting it, the Actions menu acting on those selected; opened,
 * its object. One of a section, its box selecting it, deleted with the others
 * selected; opened, its panel. One added, its wizard.
 */
export default function Arrays() {
    const {t} = useTranslation();
    const isRoot = useIsRoot();
    // Read by root alone, once known to be: its grants not read, nothing asked.
    const {data, error, reload} = useArrays(isRoot === true);
    const {sel, select, tab, setTab} = usePanelSearch();
    const [adding, setAdding] = useState(null);
    const items = useMemo(() => data?.items ?? [], [data]);

    // Their facts, sorted by a column, the name at first.
    const [sortColumn, setSortColumn] = useState("name");
    const [sortDirection, setSortDirection] = useState("asc");
    const facts = useMemo(() => {
        const value = SORT_VALUES[sortColumn] ?? SORT_VALUES.name;
        const all = items.map((item) => arrayFacts(item, data.config, data.objects));
        return all.sort((a, b) => {
            const x = value(a);
            const y = value(b);
            const diff = (typeof x === "number" ? x - y : String(x).localeCompare(String(y))) || a.name.localeCompare(b.name);
            return sortDirection === "asc" ? diff : -diff;
        });
    }, [items, data, sortColumn, sortDirection]);
    const handleSort = (column) => {
        if (sortColumn === column) setSortDirection((d) => (d === "asc" ? "desc" : "asc"));
        else {
            setSortColumn(column);
            setSortDirection("asc");
        }
    };

    // The columns chosen, of all the list has; the column sorted on hidden, sorted on the name again.
    const allColumns = useMemo(() => COLUMNS.map((c) => ({...c, label: t(c.labelKey)})), [t]);
    const {hidden, shown: showsColumn, picker} = useColumnChoice("arrays", allColumns);
    const columns = COLUMNS.filter((c) => showsColumn(c.key));
    useEffect(() => {
        if (hidden.includes(sortColumn)) {
            setSortColumn("name");
            setSortDirection("asc");
        }
    }, [hidden, sortColumn]);

    // The arrays an object defines, as the Objects page lists them: a box each,
    // selected, acted on together; opened, their object. Those of a section a box
    // too, selected, deleted together; opened, their panel.
    const peek = usePeek();
    const objectPaths = useMemo(() => facts.map((f) => f.path).filter(Boolean), [facts]);
    const sections = useMemo(() => facts.filter((f) => !f.path).map((f) => clusterSection("array", f.name, "arrays.panel")), [facts]);
    const objects = useObjectSelection(objectPaths, sections, {onSectionsDeleted: (gone) => sectionsDeleted(gone.map((s) => s.name))});
    const boxes = objects.selectAll !== null;

    /** The cell of a column of an array. */
    const cell = (key, f) => {
        switch (key) {
            case "object":
                return f.path ? <CrossLink kind="object" id={f.path}>{f.path}</CrossLink>
                    : <span className="text-ink-muted" title={t("arrays.card.cluster")}>–</span>;
            case "type":
                return f.type || "–";
            case "endpoint":
                return <span className="font-mono text-data">{f.endpoint ?? t("arrays.noEndpoint")}</span>;
            case "user":
                return f.user || "–";
            case "pools":
                return f.pools.length === 0 ? <span className="text-ink-muted">{t("arrays.noPool")}</span> : (
                    <span className="flex flex-wrap gap-1.5">
                        {f.pools.map((pool) => <CrossLink key={pool} kind="pool" id={pool}>{pool}</CrossLink>)}
                    </span>
                );
            default:
                return null;
        }
    };

    /**
     * The list read until `settled` says the array is there, or gone, no more once the
     * page is left; the page read again then.
     */
    const settleList = useSettle();
    const settle = async (settled) => {
        try {
            return await settleList(async () => (await read(URL_ARRAY)).items ?? [], settled);
        } catch {
            return false;
        } finally {
            reload();
        }
    };
    const added = async (name) => {
        setAdding(null);
        if (await settle((now) => now.some((a) => a.name === name))) select(name);
    };
    const deleted = async (name) => {
        select(undefined);
        await settle((now) => !now.some((a) => a.name === name));
    };
    // Those of the selection deleted: the panel of one closed, the list read until none is there.
    const sectionsDeleted = async (names) => {
        if (names.includes(sel)) select(undefined);
        await settle((now) => !now.some((a) => names.includes(a.name)));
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

    // The grants not read yet: neither the arrays nor that they are root's.
    if (isRoot === undefined) {
        return <div className="flex justify-center p-4"><Spinner label={t("arrays.loading")}/></div>;
    }
    if (!isRoot) {
        return <div className="p-4"><Alert tone="info">{t("arrays.rootOnly")}</Alert></div>;
    }
    return (
        <div className="p-4 space-y-3">
            {/* The columns chosen, the objects selected and their actions; the new array at the end of the line. */}
            <div className="flex flex-wrap items-center gap-3">
                {picker}
                {objects.tools}
                <Button className="ml-auto" size="sm" variant="create" icon={<PlusIcon className="h-4 w-4"/>} onClick={startAdding}>
                    {t("arrays.add")}
                </Button>
            </div>
            {objects.feedback}
            {error && (
                <Alert action={<Button size="sm" onClick={reload}>{t("common.retry")}</Button>}>
                    {t("arrays.loadError", {message: error})}
                </Alert>
            )}
            {data === undefined ? (
                <div className="flex justify-center py-8"><Spinner label={t("arrays.loading")}/></div>
            ) : (
                <Table sticky cards aria-label={t("arrays.caption")}>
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
                        {facts.map((f) => (
                            <Row
                                key={f.name}
                                data-array={f.name}
                                onActivate={f.path ? () => peek("object", f.path) : () => select(f.name)}
                                selected={f.path ? objects.selected.includes(f.path)
                                    : sel === f.name || objects.selectedSections.some((s) => s.name === f.name)}
                            >
                                {boxes && <Cell className="w-8">{objects.checkbox(f.path ?? clusterSection("array", f.name).id)}</Cell>}
                                <Cell className="font-medium whitespace-nowrap">{f.name}</Cell>
                                {columns.slice(1).map(({key}) => (
                                    <Cell key={key} numeric={false} className={key === "endpoint" ? "break-all" : "whitespace-nowrap"}>
                                        {cell(key, f)}
                                    </Cell>
                                ))}
                            </Row>
                        ))}
                        {facts.length === 0 && <EmptyRow colSpan={columns.length + (boxes ? 1 : 0)}>{t("arrays.empty")}</EmptyRow>}
                    </tbody>
                </Table>
            )}
            {objects.dialog}
            <ArrayDetailPanel name={sel} tab={tab} onTabChange={setTab} onClose={() => select(undefined)} onDeleted={deleted}/>
            {adding && <ArrayWizard arrays={items} nodes={adding.nodes} onClose={() => setAdding(null)} onSaved={added}/>}
        </div>
    );
}
