import React, {useId} from "react";
import {useTranslation} from "react-i18next";
import useEventStore from "../hooks/useEventStore.js";
import {useDatastore} from "../hooks/useKeyStats";
import {parseObjectPath} from "../utils/objectUtils.jsx";
import {ShareText} from "./ObjectCells";

/**
 * What the daemon publishes of an object holding keys, over its keys in its panel:
 * the server of a registry and the user its pulls log in as, the type of a store
 * and where it keeps the backups, then the namespaces it is shared with. Nothing
 * from a daemon publishing none of it.
 */
export function DatastoreFacts({path}) {
    const {t} = useTranslation();
    const id = useId();
    const {kind} = parseObjectPath(path);
    const datastore = useDatastore(path);
    const registry = useEventStore((s) => s.objectStatus?.[path]?.registry);
    const store = useEventStore((s) => s.objectStatus?.[path]?.store);
    const dash = <span className="text-ink-muted">–</span>;
    const facts = [
        ...(kind === "registry" && registry ? [
            ["server", registry.server || dash],
            ["username", registry.username || dash],
        ] : []),
        ...(kind === "store" && store ? [
            ["storeType", store.type || dash],
            ["url", store.url || dash],
        ] : []),
        ...(datastore ? [["share", <ShareText key="share" share={datastore.share}/>]] : []),
    ];
    if (facts.length === 0) return null;
    return (
        <section aria-labelledby={`${id}-facts`} className="space-y-2" data-datastore-facts="">
            <h3 id={`${id}-facts`} className="font-semibold">{t(`objectDetails.datastore.${kind}`, {defaultValue: t("objectDetails.datastore.heading")})}</h3>
            <dl className="grid grid-cols-[minmax(0,11rem)_minmax(0,1fr)] items-baseline gap-x-6 gap-y-1 max-md:grid-cols-[minmax(0,8rem)_minmax(0,1fr)] max-md:gap-x-3">
                {facts.map(([key, value]) => (
                    <React.Fragment key={key}>
                        <dt className="text-ink-muted">{t(`objects.columns.${key}`)}</dt>
                        <dd className="min-w-0 break-words" data-fact={key}>{value}</dd>
                    </React.Fragment>
                ))}
            </dl>
        </section>
    );
}
