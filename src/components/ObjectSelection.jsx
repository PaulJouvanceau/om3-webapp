import {useCallback, useMemo, useState} from "react";
import {useTranslation} from "react-i18next";
import {URL_CLUSTER, URL_OBJECT} from "../config/apiPath.js";
import {authFetch} from "../services/auth-fetch.js";
import {getResponseErrorMessage} from "../services/api.jsx";
import {trackRefused, trackWrite} from "../app/action-tracker";
import {opsQuery} from "../app/namespace-claims";
import {sectionHeaders} from "../app/ini";
import {Checkbox} from "../ui/components/Field";
import {MenuButton} from "../ui/components/MenuButton";
import {Button} from "../ui/components/Button";
import {Dialog} from "../ui/components/Dialog";
import {BoltIcon, TrashIcon} from "../ui/icons";
import {menuColumns, menuFilter} from "../app/action-menu";
import {actionLabel} from "../constants/actions";
import {useObjectBulkActions} from "./useObjectBulkActions";
import {refusalReason} from "./objectActions";
import {read} from "./SectionConfig";

/*
 * What a page listing what the cluster offers (its pools, networks, arrays, stores)
 * selects: the objects defining some, each a checkbox, the Actions menu acting on the
 * ones selected, as on the Objects page (useObjectBulkActions); the sections defining
 * the others, of the cluster configuration or of a sec, each a checkbox too, the menu
 * then deleting them, their objects with them.
 */

/** A click on a checkbox of a row or a card: the row or the card not opened. */
export const stopPropagation = (e) => e.stopPropagation();

/**
 * A section of the cluster configuration, `[<section>#<name>]`, as a selection holds
 * it: `prefix`, the keys of the texts of its panel (its `tray`).
 */
export const clusterSection = (section, name, prefix) => ({
    id: `[${section}#${name}]`,
    name,
    op: `${section}#${name}`,
    url: `${URL_CLUSTER}/config`,
    cluster: true,
    prefix,
});

/** A section of the sec `sec`, `[<section>#<name>]`, as a selection holds it. */
export const secSection = (sec, section, name, prefix) => ({
    id: `${sec} [${section}#${name}]`,
    name: `${sec} ${section}#${name}`,
    op: `${section}#${name}`,
    url: `${URL_OBJECT}/${sec}/config`,
    path: sec,
    cluster: false,
    prefix,
});

/** The sections of the cluster configuration there are, the built-in ones none. */
const clusterSections = async () => new Set(sectionHeaders((await read(`${URL_CLUSTER}/config/file?redact-secrets=true`, "text")).split("\n")).filter(Boolean));

/**
 * The selection of the objects `paths` and of the sections `sections` (clusterSection,
 * secSection) of a page: `checkbox(key)`, the box of one, a path or the id of a
 * section; `selectAll`, the box of them all, null when there is none; `tools`, how
 * many are selected and the Actions menu, or how to select, null when there is none;
 * `feedback` and `dialog`, of the actions, to show. One gone, deleted say, is no
 * longer selected. Sections selected, the menu deletes, `onSectionsDeleted` then.
 */
export function useObjectSelection(paths, sections = [], {onSectionsDeleted} = {}) {
    const {t} = useTranslation();
    const [picked, setPicked] = useState([]);
    const keys = useMemo(() => [...paths, ...sections.map((s) => s.id)], [paths, sections]);
    const selected = useMemo(() => picked.filter((key) => paths.includes(key)), [picked, paths]);
    const selectedSections = useMemo(() => sections.filter((s) => picked.includes(s.id)), [picked, sections]);
    const count = selected.length + selectedSections.length;
    const clear = useCallback(() => setPicked([]), []);
    const {items: objectItems, feedback, dialog: objectDialog, run} = useObjectBulkActions({selectedObjects: selected, onDone: clear});
    const [confirming, setConfirming] = useState(null);

    const toggle = (key, checked) => setPicked((prev) => (checked ? [...new Set([...prev, key])] : prev.filter((p) => p !== key)));
    const checkbox = (key) => {
        const section = sections.find((s) => s.id === key);
        return (
            <Checkbox
                checked={picked.includes(key) && keys.includes(key)}
                onChange={(e) => toggle(key, e.target.checked)}
                onClick={stopPropagation}
                aria-label={section ? t("objects.selectSection", {name: section.name}) : t("objects.selectObject", {name: key})}
            />
        );
    };
    const none = keys.length === 0;
    const selectAll = none ? null : (
        <Checkbox
            checked={count === keys.length}
            onChange={(e) => setPicked(e.target.checked ? keys : [])}
            aria-label={t("objects.selectAll")}
        />
    );

    /** One section deleted from the configuration defining it, said in the actions tray. */
    const deleteSection = async (section, existing) => {
        const write = {action: "config", label: t(`${section.prefix}.tray`, {name: section.name}), subject: section.name, path: section.path};
        if (section.cluster && existing && !existing.has(section.op)) {
            trackRefused({...write, reason: t("actionTray.reasons.builtIn")});
            return false;
        }
        try {
            const response = await authFetch(`${section.url}?${opsQuery({delete: [section.op]})}`, {method: "PATCH"});
            return await trackWrite(response, write, async (r) => refusalReason({status: r.status, detail: await getResponseErrorMessage(r)}));
        } catch (err) {
            trackRefused({...write, reason: err.message});
            return false;
        }
    };

    // The sections and the objects selected deleted: the sections one after the other,
    // each a write of the configuration holding it, a built-in one said so.
    const confirmDelete = async () => {
        const {sections: doomed, objects} = confirming;
        setConfirming(null);
        clear();
        let existing = null;
        if (doomed.some((s) => s.cluster)) {
            try {
                existing = await clusterSections();
            } catch {
                // Unread, each deleted all the same, a built-in one refused by the daemon or left as it was.
            }
        }
        const results = [];
        for (const section of doomed) results.push(await deleteSection(section, existing));
        if (results.some(Boolean)) onSectionsDeleted?.(doomed.filter((_, i) => results[i]));
        if (objects.length > 0) await run("delete", objects);
    };

    // Sections selected: deleted, with the objects selected beside them; else the actions on the objects.
    const items = selectedSections.length === 0 ? objectItems : [{
        key: "delete",
        label: actionLabel("delete"),
        icon: <span aria-hidden="true" className="flex h-4 w-4 items-center justify-center text-state-down [&>svg]:h-4! [&>svg]:w-4!"><TrashIcon/></span>,
        onSelect: () => setConfirming({sections: selectedSections, objects: selected}),
    }];

    // Nothing selected, nothing to act on: how to select, in the place of the actions.
    const tools = none ? null : count > 0 ? (
        <span data-object-actions="" className="flex items-center gap-3">
            <span className="whitespace-nowrap text-ink-muted">{t("common.selected", {count})}</span>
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

    const dialog = (
        <>
            {objectDialog}
            <Dialog
                open={confirming !== null}
                size="sm"
                title={t("objects.deleteSelection.title", {count: (confirming?.sections.length ?? 0) + (confirming?.objects.length ?? 0)})}
                onClose={() => setConfirming(null)}
                footer={(
                    <>
                        <Button variant="secondary" onClick={() => setConfirming(null)}>{t("common.cancel")}</Button>
                        <Button variant="delete" onClick={confirmDelete}>{actionLabel("delete")}</Button>
                    </>
                )}
            >
                {confirming && (
                    <div className="space-y-3">
                        <p>{t("objects.deleteSelection.sections", {names: confirming.sections.map((s) => s.name).join(", ")})}</p>
                        {confirming.objects.length > 0 && <p>{t("objects.deleteSelection.objects", {names: confirming.objects.join(", ")})}</p>}
                        <p className="text-ink-muted">{t("objects.deleteSelection.kept")}</p>
                    </div>
                )}
            </Dialog>
        </>
    );
    return {selected, selectedSections, checkbox, selectAll, tools, feedback, dialog};
}
