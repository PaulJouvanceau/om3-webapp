import {useTranslation} from "react-i18next";
import {MenuButton} from "../ui/components/MenuButton";
import {INSTANCE_ACTIONS} from "../constants/actions";
import {useClusterNodeOrder} from "../hooks/useClusterNodeOrder";
import {parseObjectPath} from "../utils/objectUtils.jsx";
import {useActionRunner} from "./InstanceActions";

const ACTION = "key install";
/** The datastores whose keys a node installs in its volumes: cfg, sec and usr. */
const INSTALLED = INSTANCE_ACTIONS.find((a) => a.name === ACTION)?.kinds ?? [];

/**
 * The keys of a datastore installed again in the volumes of a node projecting
 * them, as `om <path> key install [<key>]` does there: the keys checked, all of
 * them when none, on a node of the cluster or on all of them. Confirmed, then
 * followed in the actions tray, a request a key and a node. Nothing for a
 * datastore no volume installs (registry, store).
 */
export function KeysInstall({path, picked = [], disabled = false}) {
    const {t} = useTranslation();
    const installed = INSTALLED.includes(parseObjectPath(path).kind);
    const nodes = useClusterNodeOrder(installed) ?? [];
    const {ask, running, dialogs} = useActionRunner(path);
    if (!installed) return null;

    const keys = picked.length > 0 ? picked : [undefined];
    const on = (where) => ask(ACTION, {
        targets: where.flatMap((node) => keys.map((key) => ({node, key}))),
        subject: picked.length > 0
            ? t("keys.install.subjectPicked", {count: picked.length, path, nodes: where.join(", ")})
            : t("keys.install.subjectAll", {path, nodes: where.join(", ")}),
        names: picked.length > 0 ? picked : undefined,
    });
    const items = [
        {
            key: "*",
            label: t("keys.install.everyNode", {count: nodes.length}),
            heading: picked.length > 0 ? t("keys.install.picked", {count: picked.length}) : t("keys.install.all"),
            onSelect: () => on(nodes),
        },
        ...nodes.map((node, i) => ({key: node, label: node, separatorBefore: i === 0, onSelect: () => on([node])})),
    ];
    return (
        <>
            <MenuButton
                label={t("keys.install.menu")}
                align="end"
                disabled={disabled || running || nodes.length === 0}
                items={items}
            />
            {dialogs}
        </>
    );
}
