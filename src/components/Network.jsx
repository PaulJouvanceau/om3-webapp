import React, {useCallback, useEffect, useState, useRef, useMemo} from "react";
import {useTranslation} from "react-i18next";
import {URL_NETWORK} from "../config/apiPath.js";
import {authFetch} from "../services/auth-fetch.js";
import logger from '../utils/logger.js';
import {Table, HeaderRow, HeaderCell, SortHeaderCell, Row, Cell, EmptyRow} from "../ui/components/Table";
import {UsageBar} from "../ui/components/UsageBar";
import {usePanelSearch, usePeek} from "../app/panel-search";
import {NetworkDetailPanel} from "./RecordPanels";
import {NetworkWizard} from "./NetworkWizard";
import {useNetworkChanges} from "./NetworkPanel";
import {Button} from "../ui/components/Button";
import {PlusIcon} from "../ui/icons";
import {useGrants} from "../hooks/useGrants";
import {useClusterNodes} from "../hooks/usePgUsage";
import {useSettle} from "../hooks/useSettle";
import {useColumnChoice} from "./ColumnPicker";
import {CrossLink} from "../app/CrossLink";
import {clusterSection, useObjectSelection} from "./ObjectSelection";

// The name of a network, fixed: a row is never left without what it is.
const COLUMNS = [
    {key: "name", labelKey: "common.name", fixed: true},
    // The object defining it, system/network/<name>; none, a section of the cluster configuration.
    {key: "object", labelKey: "networks.columns.object"},
    {key: "type", labelKey: "common.type"},
    {key: "network", labelKey: "networks.columns.network"},
    {key: "usage", labelKey: "networks.columns.usage"},
];

/** The usage percentage, a small bar beside it: the row keeps one line. */
const Usage = ({network}) => {
    const {t} = useTranslation();
    return (
        <UsageBar
            value={network.size ? (network.used / network.size) * 100 : undefined}
            missing={t("common.notAvailable")}
            label={t("networks.usageOf", {name: network.name})}
        />
    );
};

const Network = () => {
    const {t} = useTranslation();
    const [networks, setNetworks] = useState([]);
    const [sortColumn, setSortColumn] = useState("name");
    const [sortDirection, setSortDirection] = useState("asc");
    // The network whose panel is open, in the URL.
    const {sel, select, tab, setTab} = usePanelSearch();
    const containerRef = useRef(null);
    // Root writes the cluster configuration: a network added from a wizard.
    const isRoot = Object.prototype.hasOwnProperty.call(useGrants(), "root");
    const nodes = useClusterNodes();
    const [adding, setAdding] = useState(false);

    // Scroll to top on component mount
    useEffect(() => {
        window.scrollTo(0, 0);
        if (containerRef.current) {
            containerRef.current.scrollTop = 0;
        }
    }, []);

    /** The networks read, set and answered; null on an error, logged, not an empty list: a network deleted not taken for gone. */
    const fetchNetworks = useCallback(async () => {
        try {
            const response = await authFetch(URL_NETWORK);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const items = (await response.json())?.items || [];
            setNetworks(items);
            return items;
        } catch (err) {
            logger.error("Error retrieving networks", err);
            return null;
        }
    }, []);

    // Read at first, then again as the networks or the cluster configuration change.
    const changes = useNetworkChanges();
    useEffect(() => {
        void fetchNetworks();
    }, [fetchNetworks, changes]);

    // The list read until the network is there, or gone: no more once the page is left.
    const settle = useSettle();

    /** A network deleted: its panel closed, the list read until it no longer has it. */
    const deleted = async (name) => {
        select(undefined);
        await settle(fetchNetworks, (items) => !items.some((n) => n.name === name));
    };

    /** Those of the selection deleted: the panel of one closed, the list read until none is there. */
    const sectionsDeleted = async (names) => {
        if (names.includes(sel)) select(undefined);
        await settle(fetchNetworks, (items) => !items.some((n) => names.includes(n.name)));
    };

    /** A network written: the list read until it has it, then its panel opened. */
    const added = async (name) => {
        setAdding(false);
        if (await settle(fetchNetworks, (items) => items.some((n) => n.name === name))) select(name);
    };

    const sortedNetworks = useMemo(() => {
        return [...networks].sort((a, b) => {
            let diff = 0;
            if (sortColumn === "name") {
                diff = a.name.localeCompare(b.name);
            } else if (sortColumn === "object") {
                diff = (a.path || "").localeCompare(b.path || "");
            } else if (sortColumn === "type") {
                diff = a.type.localeCompare(b.type);
            } else if (sortColumn === "network") {
                diff = a.network.localeCompare(b.network);
            } else if (sortColumn === "usage") {
                const usedPercentageA = a.size ? (a.used / a.size) * 100 : 0;
                const usedPercentageB = b.size ? (b.used / b.size) * 100 : 0;
                diff = usedPercentageA - usedPercentageB;
            }
            return sortDirection === "asc" ? diff : -diff;
        });
    }, [networks, sortColumn, sortDirection]);

    // The columns chosen, of all the list has.
    const allColumns = useMemo(() => COLUMNS.map((c) => ({...c, label: t(c.labelKey)})), [t]);
    const {hidden, shown: showsColumn, picker} = useColumnChoice("networks", allColumns);
    const columns = COLUMNS.filter((c) => showsColumn(c.key));
    // The column sorted on hidden: sorted on the name again, not by what is not seen.
    useEffect(() => {
        if (hidden.includes(sortColumn)) {
            setSortColumn("name");
            setSortDirection("asc");
        }
    }, [hidden, sortColumn]);

    const handleSort = (column) => {
        if (sortColumn === column) {
            setSortDirection(sortDirection === "asc" ? "desc" : "asc");
        } else {
            setSortColumn(column);
            setSortDirection("asc");
        }
    };

    // The networks an object defines, as the Objects page lists them: selected, acted on
    // together; opened, their object. Those of a section, root's, selected, deleted
    // together; opened, their panel.
    const peek = usePeek();
    const objectPaths = useMemo(() => sortedNetworks.map((n) => n.path).filter(Boolean), [sortedNetworks]);
    const sections = useMemo(() => (isRoot ? sortedNetworks.filter((n) => !n.path).map((n) => clusterSection("network", n.name, "networks.panel")) : []), [sortedNetworks, isRoot]);
    const objects = useObjectSelection(objectPaths, sections, {onSectionsDeleted: (gone) => sectionsDeleted(gone.map((g) => g.name))});
    const sectionOf = (network) => (network.path ? undefined : sections.find((s) => s.name === network.name));
    const boxes = objects.selectAll !== null;

    return (
        <div ref={containerRef} className="p-4 space-y-3">
            {/* The columns chosen, the objects selected and their actions; for root, the new network at the end of the line. */}
            <div className="flex flex-wrap items-center gap-3">
                {picker}
                {objects.tools}
                {isRoot && (
                    <Button className="ml-auto" size="sm" variant="create" icon={<PlusIcon className="h-4 w-4"/>} onClick={() => setAdding(true)}>
                        {t("networks.add")}
                    </Button>
                )}
            </div>
            {objects.feedback}
            {/* A card a network on a phone, as the pools: its four columns wider than the
                window, its usage cut off at the edge, scrolled to with nothing saying so. */}
            <Table sticky cards>
                <caption className="sr-only">{t("networks.caption")}</caption>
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
                    {sortedNetworks.map((network) => (
                        <Row
                            key={network.name}
                            onActivate={network.path ? () => peek("object", network.path) : () => select(network.name)}
                            selected={network.path ? objects.selected.includes(network.path)
                                : sel === network.name || objects.selectedSections.some((s) => s.name === network.name)}
                        >
                            {boxes && <Cell className="w-8">{network.path ? objects.checkbox(network.path) : sectionOf(network) && objects.checkbox(sectionOf(network).id)}</Cell>}
                            <Cell className="font-medium">{network.name}</Cell>
                            {showsColumn("object") && <Cell className="whitespace-nowrap">{network.path
                                    ? <CrossLink kind="object" id={network.path}>{network.path}</CrossLink>
                                    : <span className="text-ink-muted" title={t("networks.sectionOnly")}>–</span>}</Cell>}
                            {showsColumn("type") && <Cell>{network.type}</Cell>}
                            {showsColumn("network") && <Cell>{network.network}</Cell>}
                            {showsColumn("usage") && <Cell numeric><Usage network={network}/></Cell>}
                        </Row>
                    ))}
                    {sortedNetworks.length === 0 && (
                        <EmptyRow colSpan={columns.length + (boxes ? 1 : 0)}>{t("networks.empty")}</EmptyRow>
                    )}
                </tbody>
            </Table>

            {objects.dialog}
            <NetworkDetailPanel name={sel} tab={tab} onTabChange={setTab} onClose={() => select(undefined)} onDeleted={deleted}/>
            {adding && <NetworkWizard networks={networks} nodes={nodes} onClose={() => setAdding(false)} onSaved={added}/>}
        </div>
    );
};

export default Network;
