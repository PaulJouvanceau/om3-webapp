import {useCallback, useMemo} from "react";
import {useTranslation} from "react-i18next";
import {FilterPopover} from "./FilterRail";
import {setHiddenColumns, useHiddenColumns} from "../ui/components/column-choice";

/*
 * The columns of a list the user chooses to see, as oc3's column picker: a popover of
 * checkboxes among the tools of the list, said "Columns" and how many are shown of
 * how many; a column unticked hidden, its cells with it, kept in the browser for that
 * list (column-choice). A column `fixed`, the one naming the row, ticked for good: a
 * row is never left without what it is. The last column shown neither unticked.
 *
 * The columns offered are all those the list has, whatever its room: those it drops
 * when the room lacks (a layout step) are still chosen of, shown back once it has it.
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
    const onToggle = (key) => {
        const column = columns.find((c) => c.key === key);
        if (!column || column.fixed) return;
        if (hidden.includes(key)) setHiddenColumns(list, hidden.filter((k) => k !== key));
        else if (shownCount > 1) setHiddenColumns(list, [...hidden, key]);
    };
    const picker = (
        <ColumnPicker
            columns={columns}
            hidden={hidden}
            onToggle={onToggle}
            onReset={() => setHiddenColumns(list, [])}
            label={t("common.columns.label")}
            summary={hidden.length === 0 ? t("common.all") : t("common.columns.shown", {shown: shownCount, total: columns.length})}
            resetText={t("common.columns.reset")}
            fixedText={t("common.columns.fixed")}
        />
    );
    return {hidden, shown, picker};
}

/** The popover of the columns: each a checkbox, ticked when shown; a reset once one is hidden. */
export function ColumnPicker({columns, hidden, onToggle, onReset, label, summary, resetText, fixedText}) {
    const shownCount = columns.length - hidden.length;
    const options = columns.map((c) => ({
        value: c.key,
        text: c.fixed ? <span title={fixedText}>{c.label}</span> : c.label,
        // The last one shown, to keep: a table of no column says nothing.
        disabled: c.fixed || (shownCount === 1 && !hidden.includes(c.key)),
    }));
    return (
        <span data-column-picker="" className="contents">
            <FilterPopover
                label={label}
                options={options}
                selected={columns.filter((c) => !hidden.includes(c.key)).map((c) => c.key)}
                onToggle={onToggle}
                onClear={onReset}
                changed={hidden.length > 0}
                clearText={resetText}
                summary={summary}
            />
        </span>
    );
}
