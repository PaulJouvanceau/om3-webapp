import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {useTranslation} from "react-i18next";
import {Checkbox} from "../ui/components/Field";
import {buttonClass} from "../ui/components/Button";
import {cn} from "../ui/cn";
import {ColumnsIcon, ResetIcon, SearchIcon} from "../ui/icons";
import {setHiddenColumns, useHiddenColumns} from "../ui/components/column-choice";

/*
 * The columns of a list the user chooses to see, as oc3's column picker: a popover of
 * checkboxes among the tools of the list, its button "Columns (shown/total)", a field
 * filtering them; a column unticked hidden, its cells with it, kept in the browser for that
 * list (column-choice). A column `fixed`, the one naming the row, ticked for good: a
 * row is never left without what it is. The last column shown neither unticked.
 *
 * The columns offered are those `columns` gives: a list may offer those of its width
 * alone (a layout step), the choice of a column not offered now kept as stored, a
 * reset clearing all.
 */

/**
 * The columns hidden of `list` (`hidden`), whether one is shown (`shown(key)`) and its
 * picker (`picker`). `columns`, every column the list can show: {key, label, fixed}.
 */
export function useColumnChoice(list, columns) {
    const {t} = useTranslation();
    const stored = useHiddenColumns(list);
    // A key kept of a column gone, or of one now fixed: not hidden.
    const hidden = useMemo(
        () => stored.filter((key) => columns.some((c) => c.key === key && !c.fixed)),
        [stored, columns]
    );
    const shown = useCallback((key) => !hidden.includes(key), [hidden]);
    const shownCount = columns.length - hidden.length;
    // Kept as stored, those of columns not offered now (of another width) with them.
    const others = stored.filter((key) => !columns.some((c) => c.key === key));
    const onToggle = (key) => {
        const column = columns.find((c) => c.key === key);
        if (!column || column.fixed) return;
        if (hidden.includes(key)) setHiddenColumns(list, [...others, ...hidden.filter((k) => k !== key)]);
        else if (shownCount > 1) setHiddenColumns(list, [...others, ...hidden, key]);
    };
    // Beside it, the place of the Select of its table, in a narrow window (Table).
    const picker = (
        <>
        <ColumnPicker
            columns={columns}
            hidden={hidden}
            onToggle={onToggle}
            onReset={() => setHiddenColumns(list, [])}
            label={t("common.columns.label")}
            summary={t("common.columns.shown", {shown: shownCount, total: columns.length})}
            resetText={t("common.columns.reset")}
            fixedText={t("common.columns.fixed")}
            filterText={t("common.columns.filter")}
        />
        <span data-select-slot="" className="contents"/>
        </>
    );
    return {hidden, shown, picker};
}

/**
 * The popover of the columns, as oc3's: a button, its icon and how many are shown of
 * how many; opened, a field filtering them by name, each a checkbox, ticked when
 * shown, and the reset to the default, every column shown. Escape or a click outside
 * closes it, the focus back on its button.
 */
export function ColumnPicker({columns, hidden, onToggle, onReset, label, summary, resetText, fixedText, filterText}) {
    const ref = useRef(null);
    const search = useRef(null);
    const [filter, setFilter] = useState("");
    const shownCount = columns.length - hidden.length;
    const needle = filter.trim().toLowerCase();
    const listed = needle === "" ? columns : columns.filter((c) => String(c.label).toLowerCase().includes(needle));

    useEffect(() => {
        const onPointerDown = (event) => {
            const details = ref.current;
            if (details?.open && !details.contains(event.target)) details.open = false;
        };
        document.addEventListener("pointerdown", onPointerDown);
        return () => document.removeEventListener("pointerdown", onPointerDown);
    }, []);
    const onKeyDown = (event) => {
        const details = ref.current;
        if (event.key !== "Escape" || !details?.open) return;
        event.preventDefault();
        event.stopPropagation();
        details.open = false;
        details.querySelector("summary")?.focus();
    };
    // Opened, to find a column: the field takes the focus, but on a touch screen, its keyboard not raised.
    const onOpen = (event) => {
        if (!event.currentTarget.open) {
            setFilter("");
            return;
        }
        if (window.matchMedia?.("(pointer: fine)").matches) search.current?.focus();
    };

    return (
        <details ref={ref} data-column-picker="" className="relative" onKeyDown={onKeyDown} onToggle={onOpen}>
            {/* A button of the tools of its list as the others, the filters', the symbols':
                the accent border while columns are hidden. */}
            <summary className={cn(buttonClass("secondary", "sm"), "cursor-pointer list-none [&::-webkit-details-marker]:hidden", hidden.length > 0 && "border-accent")}>
                <ColumnsIcon className="h-4 w-4"/>
                {summary}
            </summary>
            <div role="group" aria-label={label} className="absolute top-full left-0 z-30 mt-1 w-72 max-w-[calc(100vw-2rem)] rounded-(--radius-panel) border border-line bg-surface-raised p-2 shadow-lg">
                <div className="mb-2 flex h-7 items-center gap-1.5 rounded-(--radius-control) border border-line bg-surface px-2 text-ink-muted">
                    <SearchIcon className="h-3.5 w-3.5 shrink-0"/>
                    <input
                        ref={search}
                        type="search"
                        value={filter}
                        onChange={(e) => setFilter(e.target.value)}
                        placeholder={filterText}
                        aria-label={filterText}
                        className="w-full min-w-0 bg-transparent text-ink outline-none placeholder:text-ink-muted"
                    />
                </div>
                <ul className="max-h-80 overflow-y-auto">
                    {listed.map((c) => {
                        const checked = !hidden.includes(c.key);
                        return (
                            <li key={c.key} className="py-0.5">
                                <Checkbox
                                    checked={checked}
                                    // The fixed one, and the last one shown, kept: a table of no column says nothing.
                                    disabled={c.fixed || (checked && shownCount === 1)}
                                    onChange={() => onToggle(c.key)}
                                    label={c.fixed ? <span title={fixedText}>{c.label}</span> : c.label}
                                />
                            </li>
                        );
                    })}
                </ul>
                <button
                    type="button"
                    onClick={onReset}
                    disabled={hidden.length === 0}
                    className="mt-2 flex h-7 w-full items-center justify-center gap-1.5 rounded-(--radius-control) border border-line px-2 text-ink-muted hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
                >
                    <ResetIcon className="h-3.5 w-3.5"/>
                    {resetText}
                </button>
            </div>
        </details>
    );
}
