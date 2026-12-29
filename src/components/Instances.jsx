import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {useTranslation} from "react-i18next";
import {useSearchParams} from "react-router-dom";
import useEventStore from "../hooks/useEventStore.js";
import {useMenuState} from "../hooks/useSidebarAlerts";
import {retainEventReception} from "../eventSourceManager";
import {Table, HeaderRow, HeaderCell, SortHeaderCell, Row, Cell, EmptyRow, LIST_PAGE, LIST_RAIL_QUERY} from "../ui/components/Table";
import {Button} from "../ui/components/Button";
import {Checkbox} from "../ui/components/Field";
import {MenuButton} from "../ui/components/MenuButton";
import {StatusMark} from "../ui/components/StatusMark";
import {RelativeTime} from "../ui/components/RelativeTime";
import {MoreRows, useRowsOnDemand} from "../ui/components/RowsOnDemand";
import {toObjectState} from "../ui/components/status";
import {BoltIcon} from "../ui/icons";
import {actionLabel, instanceActionsFor} from "../constants/actions";
import {actionDescription, explainedMenu} from "../app/action-menu";
import {CLEAR_ACTION} from "./objectActions";
import {actionIcon, useActionRunner} from "./InstanceActions";
import {CrossLink} from "../app/CrossLink";
import {instanceId} from "../app/peek";
import {usePeek} from "../app/panel-search";
import {exclusive, facetCounts, matches, toggled} from "../app/facets";
import {NARROW_QUERY, useMediaQuery} from "../ui/lib/media";
import {NarrowListTools} from "./NarrowListTools";
import {FilterRail, FilterToolbar} from "./FilterRail";
import {InstanceLink} from "./RecordLinks";
import {ObjectStatusMarks, SideText, StatusMarks} from "./ObjectCells";
import {rangeSelect, withShift} from "../app/range-select";
import {MARKS, groupedByObject, instanceLines, isProblem, objectGroups} from "../app/instance-lines";
import {useColumnChoice} from "./ColumnPicker";

/*
 * The instances of the cluster, every object on every node it has one on: a line
 * each, its object and its node each a link opening its record, a click elsewhere on
 * the line its instance panel, for the details of the instance (its resources, its
 * logs, its configuration as the node has it). The status of its object, as the
 * objects list draws it, once over its instances, as the object is. Its state as the objects list draws
 * one (availability, frozen, not provisioned, global expect), its overall state, the
 * status of each of its resource groups as its agent aggregates them, its monitor, its orchestration, when it last started. Filtered by words, by object
 * status, status, overall state, node, kind, monitor state and marks, several values of each kept at once, each counted: facets
 * beside the table on a wide screen, popovers over it narrower (FilterRail); in the
 * address too, for a link to open the list filtered. Live, from the event stream the
 * objects list reads too: no request of its own.
 * Selected, the instances are acted on together: an action every one of them takes.
 * The Problems filter keeps, with a problem, those down for no reason that is none (stopped on purpose, or
 * passive, their object up on another node), in warn, or whose monitor failed.
 * Its columns chosen (ColumnPicker), the object and the node ever shown: they say
 * which instance a line is.
 */

/** The events the list reads, as the objects list does. */
const EVENTS = ["ObjectStatusUpdated", "InstanceStatusUpdated", "ObjectDeleted", "InstanceMonitorUpdated", "InstanceConfigDeleted", "InstanceConfigUpdated"];

/** The words of why an instance down is no issue (quietReason). */
const QUIET_WORDS = {stopped: "statusBoard.marks.stopped", passive: "resources.passive"};

/**
 * Narrower, the orchestrate and the topology of an instance in one column, as the
 * objects list folds them (MOBILE_QUERY there); wider, a column each, as it shows them.
 */
const ORCHESTRATION_FOLDED_QUERY = "(max-width:899.95px)";

// How the object is orchestrated, right after its name: read with it, once over its instances.
const COLUMNS = [
    {key: "object", labelKey: "instances.columns.object"},
    {key: "orchestrate", labelKey: "instances.columns.orchestrate"},
    {key: "objectStatus", labelKey: "instances.columns.objectStatus"},
    {key: "node", labelKey: "common.node"},
    {key: "status", labelKey: "common.status"},
    // Named as the filter of the objects list names it.
    {key: "overall", labelKey: "objects.filters.fields.overall"},
    {key: "groups", labelKey: "instances.columns.groups"},
    {key: "monitor", labelKey: "instances.columns.monitor"},
    {key: "started", labelKey: "instances.columns.started"},
];

/** The columns with room for them: the orchestrate and the topology apart, named as the objects list names them. */
const SPLIT_COLUMNS = COLUMNS.flatMap((column) => column.key === "orchestrate"
    ? [{key: "orchestrate", labelKey: "objects.columns.orchestrate"}, {key: "topology", labelKey: "objects.columns.topology"}]
    : [column]);

/**
 * How each object is orchestrated and laid out, by its path: the values of all its
 * instances, shown or not, once each ("ha", "failover"); alike but for a configuration
 * not yet on every node, none there. Said once over its instances, and sorted by.
 */
const orchestrationOf = (lines) => {
    const values = new Map();
    for (const l of lines) {
        const object = values.get(l.object) ?? {orchestrate: new Set(), topology: new Set()};
        if (l.orchestrate) object.orchestrate.add(l.orchestrate);
        if (l.topology) object.topology.add(l.topology);
        values.set(l.object, object);
    }
    return new Map([...values].map(([path, {orchestrate, topology}]) => [path, {orchestrate: [...orchestrate].join(", "), topology: [...topology].join(", ")}]));
};

/** The groups of a line in a word, to sort by: "app:up fs:down". */
const groupsText = (l) => l.groups.map(([group, status]) => `${group}:${status}`).join(" ");
const byText = (key) => (a, b) => String(a[key]).localeCompare(String(b[key]));
/** By the value of `key` of the object of each line (orchestrationOf), not of the instance. */
const byObjectText = (key) => (a, b, perObject) =>
    (perObject.get(a.object)?.[key] ?? "").localeCompare(perObject.get(b.object)?.[key] ?? "");
const SORTS = {
    object: (a, b) => byText("object")(a, b) || byText("node")(a, b),
    node: (a, b) => byText("node")(a, b) || byText("object")(a, b),
    objectStatus: (a, b) => byText("objectAvail")(a, b) || SORTS.object(a, b),
    status: (a, b) => byText("avail")(a, b) || SORTS.object(a, b),
    overall: (a, b) => byText("overall")(a, b) || SORTS.object(a, b),
    groups: (a, b) => groupsText(a).localeCompare(groupsText(b)) || SORTS.object(a, b),
    monitor: (a, b) => byText("monitorState")(a, b) || SORTS.object(a, b),
    orchestrate: (a, b, perObject) => byObjectText("orchestrate")(a, b, perObject) || byObjectText("topology")(a, b, perObject) || SORTS.object(a, b),
    topology: (a, b, perObject) => byObjectText("topology")(a, b, perObject) || byObjectText("orchestrate")(a, b, perObject) || SORTS.object(a, b),
    started: (a, b) => byText("startedAt")(a, b) || SORTS.object(a, b),
};

/** The filters of closed choices of the list, and the values of a line for each. */
export const INSTANCE_FILTERS = ["objectStatus", "status", "overall", "node", "kind", "monitor", "marks", "problem"];
const INSTANCE_VALUES = {
    objectStatus: (l) => [l.objectAvail],
    status: (l) => (l.avail ? [l.avail] : []),
    overall: (l) => (l.overall ? [l.overall] : []),
    node: (l) => [l.node],
    kind: (l) => [l.kind],
    monitor: (l) => (l.monitorState ? [l.monitorState] : []),
    marks: (l) => l.marks,
    // A problem or not (isProblem): a filter as the others, its two values counted.
    problem: (l) => [isProblem(l) ? "yes" : "no"],
};

/** The instance actions of a line: the cluster's freeze and unfreeze its node (instanceActionsFor); clear where its monitor failed. */
const actionsOf = (l) => (l.kind === "ccfg"
    ? instanceActionsFor(l.kind)
    : [...(l.marks.includes("failed") ? [CLEAR_ACTION] : []), ...instanceActionsFor(l.kind)]);

/**
 * The hover of a group of rows, the instances of an object in a body of their own:
 * a row hovered, the object cell over its rows lit with it, as part of each; the
 * object cell hovered, all of its instances lit. Written out in full: Tailwind does
 * not see names built at runtime.
 */
const GROUP_HOVER = [
    "[&>tbody[data-object-group]:hover>tr>td[data-object-span]]:bg-row-hover",
    "[&>tbody[data-object-group]:has(>tr>td[data-object-span]:hover)>tr]:bg-row-hover",
    // The last group no line under it, the frame of the table there.
    "[&>tbody[data-object-group]:last-child>tr:last-child]:border-b-0",
].join(" ");

/**
 * The lines an action on a selection goes to: the cluster's, its freeze the freeze of
 * their node, only when they are the whole of it, never swept along with instances of
 * objects by a select all, as the Objects page keeps the cluster object (actedOn).
 */
export const actedOnLines = (lines) => (lines.some((l) => l.kind !== "ccfg") ? lines.filter((l) => l.kind !== "ccfg") : lines);

/** The actions every line takes, in the order of the first. */
export const commonInstanceActions = (lines) => {
    if (lines.length === 0) return [];
    const [first, ...rest] = lines.map(actionsOf);
    return first.filter((a) => rest.every((l) => l.some((b) => b.name === a.name)));
};

const Instances = () => {
    const {t, i18n} = useTranslation();
    const [filter, setFilter] = useState("");
    // The values kept of each filter, none keeping every line: from the address first.
    const [params, setParams] = useSearchParams();
    const fromAddress = (key) => (params.get(key) ?? "").split(",").filter(Boolean);
    // An address of before, "problems=1", the instances with a problem.
    const [chosen, setChosen] = useState(() => Object.fromEntries(INSTANCE_FILTERS.map((key) => [key,
        key === "problem" ? (params.get("problems") === "1" ? ["yes"] : fromAddress(key).slice(0, 1)) : fromAddress(key)])));
    // Then written back as they change, the other parameters kept: a panel open, say.
    useEffect(() => {
        setParams((prev) => {
            const next = new URLSearchParams(prev);
            for (const key of INSTANCE_FILTERS) {
                if (chosen[key].length > 0) next.set(key, chosen[key].join(","));
                else next.delete(key);
            }
            next.delete("problems");
            return next.toString() === prev.toString() ? prev : next;
        }, {replace: true});
    }, [chosen, setParams]);
    const hasRail = useMediaQuery(LIST_RAIL_QUERY);
    // A phone's width: the tools on two lines, the selection in a bar (NarrowListTools).
    const narrowTools = useMediaQuery(NARROW_QUERY);
    const orchestrationFolded = useMediaQuery(ORCHESTRATION_FOLDED_QUERY);
    const [sortColumn, setSortColumn] = useState("object");
    const [sortDirection, setSortDirection] = useState("asc");
    // The columns chosen, of all the list has: the orchestrate and the topology apart,
    // folded or not; the object and the node naming the instance, ever shown.
    const allColumns = useMemo(
        () => SPLIT_COLUMNS.map((c) => ({key: c.key, label: t(c.labelKey), fixed: c.key === "object" || c.key === "node"})),
        [t]
    );
    const {hidden, shown: showsColumn, picker} = useColumnChoice("instances", allColumns);
    // The column sorted on hidden: sorted on the object again, not by what is not seen.
    useEffect(() => {
        if (hidden.includes(sortColumn)) {
            setSortColumn("object");
            setSortDirection("asc");
        }
    }, [hidden, sortColumn]);
    // Folded, the one column of both while both are chosen; one hidden, the other alone in
    // it, named and sorted as itself; both, no column.
    const columns = orchestrationFolded
        ? COLUMNS.flatMap((column) => {
            if (column.key !== "orchestrate") return showsColumn(column.key) ? [column] : [];
            const parts = SPLIT_COLUMNS.filter((c) => (c.key === "orchestrate" || c.key === "topology") && showsColumn(c.key));
            return parts.length === 2 ? [column] : parts;
        })
        : SPLIT_COLUMNS.filter((c) => showsColumn(c.key));
    const peek = usePeek();

    useEffect(() => {
        const token = localStorage.getItem("authToken");
        const release = token ? retainEventReception(token, EVENTS) : null;
        return () => release?.();
    }, []);
    const statuses = useEventStore((s) => s.objectInstanceStatus);
    const monitors = useEventStore((s) => s.instanceMonitor);
    const configs = useEventStore((s) => s.instanceConfig);
    const objects = useMenuState((s) => s.objects);
    const lines = useMemo(() => instanceLines(statuses, monitors, configs, objects), [statuses, monitors, configs, objects]);
    const perObject = useMemo(() => orchestrationOf(lines), [lines]);

    // The values of each filter the lines have, and those kept still to untick.
    const options = useMemo(() => Object.fromEntries(INSTANCE_FILTERS.map((key) => {
        const values = new Set([...lines.flatMap(INSTANCE_VALUES[key]), ...chosen[key]]);
        // The marks in the order om mon draws them; a problem before none.
        const order = key === "marks" ? MARKS : key === "problem" ? ["yes", "no"] : null;
        return [key, order ? order.filter((m) => values.has(m)) : [...values].sort()];
    })), [lines, chosen]);
    const searched = useCallback(
        (l) => matches(filter, l.object, l.node, l.monitorState, l.globalExpect, l.orchestrate, l.topology),
        [filter],
    );
    const shown = useMemo(() => {
        const sort = SORTS[sortColumn] ?? SORTS.object;
        const keeps = (key, l) => chosen[key].length === 0 || INSTANCE_VALUES[key](l).some((v) => chosen[key].includes(v));
        // Sorted, then the instances of each object together, where its first one is.
        return groupedByObject(lines
            .filter((l) => INSTANCE_FILTERS.every((key) => keeps(key, l)) && searched(l))
            .sort((a, b) => (sortDirection === "asc" ? sort(a, b, perObject) : -sort(a, b, perObject))));
    }, [lines, perObject, chosen, searched, sortColumn, sortDirection]);
    const counts = useMemo(() => facetCounts(lines, {
        match: searched,
        facets: Object.fromEntries(INSTANCE_FILTERS.map((key) => [key, {selected: chosen[key], valuesOf: INSTANCE_VALUES[key]}])),
    }), [lines, searched, chosen]);
    const drawn = useRowsOnDemand(shown.length, [chosen, filter, sortColumn, sortDirection]);

    // The instances selected, by their line; one a filter hides, or gone, leaves the selection.
    const [selected, setSelected] = useState(() => new Set());
    useEffect(() => {
        const kept = new Set(shown.map((l) => l.key));
        setSelected((prev) => ([...prev].every((key) => kept.has(key)) ? prev : new Set([...prev].filter((key) => kept.has(key)))));
    }, [shown]);
    const selectedLines = useMemo(() => shown.filter((l) => selected.has(l.key)), [shown, selected]);
    const allSelected = shown.length > 0 && selectedLines.length === shown.length;
    const clearSelection = () => setSelected(new Set());
    const selectAll = (checked) => setSelected(checked ? new Set(shown.map((l) => l.key)) : new Set());
    // An instance ticked alone, or with Shift every one from the one ticked before, in the order shown.
    const anchor = useRef(null);
    const toggle = (key, event) => {
        const checked = event.target.checked;
        const shift = withShift(event);
        setSelected((prev) => {
            const next = rangeSelect(shown.map((l) => l.key), [...prev], anchor.current, key, checked, shift);
            anchor.current = next.anchor;
            return new Set(next.selected);
        });
    };
    const {ask, running, dialogs} = useActionRunner(undefined);
    // The cluster's lines among others left out, said so in the actions tray: their node not frozen with the instances.
    const actedLines = actedOnLines(selectedLines);
    const leftOut = selectedLines.filter((l) => !actedLines.includes(l));
    const actionItems = commonInstanceActions(actedLines).map((a) => ({
        key: a.name,
        label: actionLabel(a.name),
        icon: actionIcon(a),
        description: actionDescription(t, "instance", a.name),
        onSelect: () => ask(a.name, {
            targets: actedLines.map((l) => ({path: l.object, node: l.node})),
            subject: t("instances.selection.subject", {count: actedLines.length}),
            names: actedLines.map((l) => l.key),
            refused: leftOut.map((l) => ({subject: l.key, reason: t("actionTray.reasons.clusterInSelection")})),
            onDone: clearSelection,
        }),
    }));

    const sortBy = (column) => {
        if (sortColumn === column) setSortDirection((d) => (d === "asc" ? "desc" : "asc"));
        else {
            setSortColumn(column);
            setSortDirection("asc");
        }
    };
    const setFilterValues = (key) => (update) => setChosen((prev) => ({...prev, [key]: update(prev[key])}));
    const facet = (key, label, mark, text = (value) => value) => ({
        label,
        options: options[key].map((value) => ({value, text: text(value), mark: mark?.(value)})),
        selected: chosen[key],
        counts: counts[key] ?? {},
        // Problems, one value or none: both keep every line, no choice to make.
        onToggle: (value) => setFilterValues(key)((prev) => (key === "problem" ? exclusive(prev, value) : toggled(prev, value))),
        onClear: () => setFilterValues(key)(() => []),
    });
    const facets = [
        facet("objectStatus", t("instances.columns.objectStatus"), (value) => <StatusMark state={toObjectState(value)} label={value}/>),
        facet("status", t("common.status"), (value) => <StatusMark state={toObjectState(value)} label={value}/>),
        facet("overall", t("objects.filters.fields.overall"), (value) => <StatusMark state={toObjectState(value)} label={value}/>),
        facet("node", t("common.node")),
        facet("kind", t("instances.kind")),
        facet("monitor", t("instances.columns.monitor")),
        facet("marks", t("instances.marks.title"), undefined, (value) => t(`instances.marks.${value}`)),
        facet("problem", t("instances.problem.title"), undefined, (value) => t(`instances.problem.${value}`)),
    ];
    const count = <span className="text-ink-muted tabular-nums">{t("instances.count", {shown: shown.length, total: lines.length})}</span>;
    // The count, and beside it the columns chosen.
    const countLine = <div className="flex flex-wrap items-center gap-3">{count}{picker}</div>;
    const actionsMenu = (
        <MenuButton
            prominent
            worded
            text={t("common.actions")}
            icon={<BoltIcon className="h-3.5 w-3.5"/>}
            label={t("instances.selection.actions")}
            disabled={running || actionItems.length === 0}
            {...explainedMenu(t, "instance", actionItems)}
        />
    );
    const actions = selectedLines.length > 0 ? (
        <>
            <span className="whitespace-nowrap text-ink-muted">{t("common.selected", {count: selectedLines.length})}</span>
            <Button size="sm" onClick={clearSelection}>{t("instances.selection.clear")}</Button>
            {actionsMenu}
        </>
    ) : <span className="text-ink-muted">{t("instances.selection.hint")}</span>;
    const toolbar = (
        <FilterToolbar
            facets={facets}
            search={filter}
            onSearch={(e) => setFilter(e.target.value)}
            searchLabel={t("instances.filter")}
        />
    );

    return (
        <div className={`flex h-full gap-6 p-4 ${LIST_PAGE}`}>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
                {/* A phone: the filters on a line, the count, the columns and the Select on
                    the next, a bar of the selection in its place. */}
                {narrowTools && (
                    <NarrowListTools
                        filters={toolbar}
                        count={count}
                        picker={picker}
                        selected={selectedLines.length}
                        selectionActions={actionsMenu}
                    />
                )}
                {!hasRail && !narrowTools && (
                    <div data-list-tools="" data-selecting={selectedLines.length > 0 ? "" : undefined}
                         className="flex shrink-0 flex-wrap items-center gap-3">
                        {toolbar}
                        <span className="ml-auto flex items-center gap-3">{actions}</span>
                    </div>
                )}
                {!hasRail && !narrowTools && countLine}
                <Table sticky cards aria-label={t("instances.caption")} className="min-h-0 flex-1" tableClassName={GROUP_HOVER}>
                    <thead>
                    <HeaderRow>
                        <HeaderCell className="w-8">
                            <Checkbox checked={allSelected} onChange={(e) => selectAll(e.target.checked)} aria-label={t("instances.selection.all")}/>
                        </HeaderCell>
                        {columns.map(({key, labelKey}) => (
                            // Sorted by the topology, folded: the column of both says it.
                            <SortHeaderCell key={key} label={t(labelKey)}
                                            active={sortColumn === key || (orchestrationFolded && key === "orchestrate" && sortColumn === "topology")}
                                            direction={sortDirection} onSort={() => sortBy(key)}/>
                        ))}
                    </HeaderRow>
                    </thead>
                    {/* A body per object, its instances: hovered, its object cell lit with the row (GROUP_HOVER). */}
                    {objectGroups(drawn.rows(shown)).map((group) => {
                    // How the object is orchestrated and laid out, once over its instances, as its name.
                    const {orchestrate, topology} = perObject.get(group[0].object) ?? {orchestrate: "", topology: ""};
                    return (
                    <tbody key={group[0].object} data-object-group="">
                    {group.map((l, i) => {
                        const span = i === 0 ? group.length : 0;
                        // Once over the instances of the object, its cells across their rows; on a
                        // phone, a card each instance, its own copy, as the object's.
                        const objectCell = (props, children) => span > 0
                            ? <Cell rowSpan={span} data-object-span={span} className="whitespace-nowrap align-top text-ink-muted" {...props}>{children}</Cell>
                            : <Cell className="hidden whitespace-nowrap text-ink-muted max-md:flex">{children}</Cell>;
                        // Folded, the parts chosen in it; none, no cell.
                        const folded = [["orchestrate", orchestrate], ["topology", topology]].filter(([key]) => showsColumn(key));
                        const orchestration = orchestrationFolded
                            ? folded.length > 0 && objectCell({"data-orchestration": ""}, folded.map(([, value]) => value).filter(Boolean).join(" · ") || "–")
                            : (
                                <>
                                    {showsColumn("orchestrate") && objectCell({"data-orchestrate": ""}, orchestrate || "–")}
                                    {showsColumn("topology") && objectCell({"data-topology": ""}, topology || "–")}
                                </>
                            );
                        return (
                        // A click on the line opens its instance panel, the details of the instance.
                        <Row key={l.key} data-instance={l.key} onActivate={() => peek("instance", instanceId(l.object, l.node))}
                             selected={selected.has(l.key)} className="last:border-b">

                            <Cell className="w-8">
                                <Checkbox
                                    checked={selected.has(l.key)}
                                    onChange={(e) => toggle(l.key, e)}
                                    onClick={(e) => e.stopPropagation()}
                                    aria-label={t("instances.selection.one", {path: l.object, node: l.node})}
                                />
                            </Cell>
                            {/* The object once over its instances, its cell across their rows. Cards on a
                                phone, a card each instance: the others say it too, their cell shown
                                there alone, out of the table otherwise. */}
                            {span > 0 ? (
                                <>
                                    <Cell rowSpan={span} data-object-span={span} className="whitespace-nowrap align-top">
                                        <CrossLink kind="object" id={l.object}>{l.object}</CrossLink>
                                    </Cell>
                                    {orchestration}
                                    {/* The status of the object, as the objects list draws it, once over its instances. */}
                                    {showsColumn("objectStatus") && <Cell rowSpan={span} data-object-span={span} data-object-status="" className="whitespace-nowrap align-top">
                                        <ObjectStatusMarks objectName={l.object}/>
                                    </Cell>}
                                </>
                            ) : (
                                <>
                                    <Cell className="hidden whitespace-nowrap max-md:flex">
                                        <CrossLink kind="object" id={l.object}>{l.object}</CrossLink>
                                    </Cell>
                                    {orchestration}
                                    {showsColumn("objectStatus") && <Cell className="hidden whitespace-nowrap max-md:flex">
                                        <ObjectStatusMarks objectName={l.object}/>
                                    </Cell>}
                                </>
                            )}
                            <Cell className="whitespace-nowrap"><InstanceLink path={l.object} node={l.node} label={l.node}/></Cell>
                            {showsColumn("status") && <Cell className="whitespace-nowrap">
                                <span className="inline-flex items-center gap-1.5">
                                    {/* Its overall state in a column of its own: no degraded mark here. */}
                                    <StatusMarks
                                        avail={l.avail}
                                        isNotProvisioned={l.marks.includes("notProvisioned")}
                                        frozen={l.frozen ? "frozen" : ""}
                                        globalExpect={l.globalExpect}
                                    />
                                    {l.quiet && <span className="text-ink-muted">· {t(QUIET_WORDS[l.quiet])}</span>}
                                    {l.leader && <SideText>{t("instances.marks.leader")}</SideText>}
                                </span>
                            </Cell>}
                            {/* Its overall state: its availability with what else is wrong, its resources
                                in warn, its syncs, as the daemon adds them up. */}
                            {showsColumn("overall") && <Cell className="whitespace-nowrap" data-overall={l.overall}>
                                <span className="inline-flex items-center gap-1.5">
                                    <StatusMark state={toObjectState(l.overall)} label={l.overall || t("instance.unknown")}/>
                                    <span className={l.overall === "n/a" || !l.overall ? "text-ink-muted" : undefined}>{l.overall || "–"}</span>
                                </span>
                            </Cell>}
                            {/* The status of each of its resource groups, as its agent aggregates it: a cfg, a sec, none. */}
                            {showsColumn("groups") && <Cell className="whitespace-nowrap" data-groups="">
                                {l.groups.length > 0 ? (
                                    <ul aria-label={t("instances.columns.groups")} className="inline-flex flex-wrap gap-x-3 gap-y-1">
                                        {l.groups.map(([group, status]) => (
                                            <li key={group} className="inline-flex items-center gap-1" data-group={group} data-group-status={status}>
                                                {/* Its name, then its status, as the instance panel says them: "ip ✓" read "ip up". */}
                                                <span className="text-ink-muted">{group}</span>
                                                <StatusMark state={toObjectState(status)} label={status || t("instance.unknown")}/>
                                            </li>
                                        ))}
                                    </ul>
                                ) : <span className="text-ink-muted">–</span>}
                            </Cell>}
                            {showsColumn("monitor") && <Cell className="whitespace-nowrap">
                                <span className={l.marks.includes("failed") ? "text-state-down" : l.monitorState === "idle" ? "text-ink-muted" : undefined}>
                                    {l.monitorState || "–"}
                                </span>
                                {l.localExpect && <SideText> · {l.localExpect}</SideText>}
                            </Cell>}
                            {showsColumn("started") && <Cell className="whitespace-nowrap">
                                {l.startedAt ? <RelativeTime value={l.startedAt} locale={i18n.language}/> : <span className="text-ink-muted">–</span>}
                            </Cell>}
                        </Row>
                        );
                    })}
                    </tbody>
                    );
                    })}
                    {(drawn.shown < drawn.total || shown.length === 0) && (
                        <tbody>
                        <MoreRows rows={drawn} colSpan={columns.length + 1}/>
                        {shown.length === 0 && (
                            <EmptyRow colSpan={columns.length + 1}>{lines.length === 0 ? t("instances.empty") : t("instances.noMatch")}</EmptyRow>
                        )}
                        </tbody>
                    )}
                </Table>
            </div>
            {hasRail && (
                <FilterRail
                    label={t("instances.rail")}
                    head={(
                        <>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">{count}</div>
                            <div>{picker}</div>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">{actions}</div>
                        </>
                    )}
                    search={filter}
                    onSearch={(e) => setFilter(e.target.value)}
                    searchLabel={t("instances.filter")}
                    facets={facets}
                />
            )}
            {dialogs}
        </div>
    );
};

export default Instances;
