import {useCallback, useMemo, useState} from "react";
import {useTranslation} from "react-i18next";
import {Checkbox} from "../ui/components/Field";
import {MenuButton} from "../ui/components/MenuButton";
import {BoltIcon} from "../ui/icons";
import {menuColumns, menuFilter} from "../app/action-menu";
import {useObjectBulkActions} from "./useObjectBulkActions";

/*
 * The objects of a page listing what the cluster offers (its pools, networks, arrays,
 * stores), those an object defines: each a checkbox selecting it, the Actions menu
 * acting on the ones selected, as on the Objects page (useObjectBulkActions). Those a
 * section of the cluster configuration defines, no object, none.
 */

/** A click on a checkbox of a row or a card: the row or the card not opened. */
export const stopPropagation = (e) => e.stopPropagation();

/**
 * The selection of the objects `paths` of a page: `checkbox(path, label)`, the box of
 * one; `selectAll`, the box of them all, null when there is none; `tools`, how many
 * are selected and the Actions menu, or how to select, null when there is none;
 * `feedback` and `dialog`, of the actions, to show. An object gone, deleted say, is no
 * longer selected.
 */
export function useObjectSelection(paths) {
    const {t} = useTranslation();
    const [picked, setPicked] = useState([]);
    const selected = useMemo(() => picked.filter((path) => paths.includes(path)), [picked, paths]);
    const clear = useCallback(() => setPicked([]), []);
    const {items, feedback, dialog} = useObjectBulkActions({selectedObjects: selected, onDone: clear});
    const toggle = (path, checked) => setPicked((prev) => (checked ? [...new Set([...prev, path])] : prev.filter((p) => p !== path)));
    const checkbox = (path) => (
        <Checkbox
            checked={selected.includes(path)}
            onChange={(e) => toggle(path, e.target.checked)}
            onClick={stopPropagation}
            aria-label={t("objects.selectObject", {name: path})}
        />
    );
    const none = paths.length === 0;
    const selectAll = none ? null : (
        <Checkbox
            checked={selected.length === paths.length}
            onChange={(e) => setPicked(e.target.checked ? paths : [])}
            aria-label={t("objects.selectAll")}
        />
    );
    // Nothing selected, nothing to act on: how to select, in the place of the actions.
    const tools = none ? null : selected.length > 0 ? (
        <span data-object-actions="" className="flex items-center gap-3">
            <span className="whitespace-nowrap text-ink-muted">{t("common.selected", {count: selected.length})}</span>
            <MenuButton
                prominent
                icon={<BoltIcon className="h-3.5 w-3.5"/>}
                label={t("objects.actionsMenu")}
                align="end"
                items={items}
                columns={menuColumns(items)}
                {...menuFilter(t, items)}
            />
        </span>
    ) : (
        <span data-object-actions="" className="whitespace-nowrap text-ink-muted">{t("objects.selectHint")}</span>
    );
    return {selected, checkbox, selectAll, tools, feedback, dialog};
}
