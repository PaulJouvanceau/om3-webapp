import React, {useEffect, useMemo, useState} from "react";
import {useTranslation} from "react-i18next";
import {URL_ARRAY, URL_CLUSTER, URL_OBJECT} from "../config/apiPath.js";
import {ARRAY_RULES, arrayEndpoint, arraySections, poolsOfArray} from "../app/array-config";
import {CrossLink} from "../app/CrossLink";
import {Alert} from "../ui/components/Alert";
import {Spinner} from "../ui/components/Spinner";
import {SectionConfig, read, useDefiningObject} from "./SectionConfig";
import {sectionValues} from "../app/heartbeat-config";
import {extractSection} from "../utils/configSections.js";
import {SectionWizard} from "./SectionWizard";
import {anyOf, useChangeCount, useClusterConfigChanges} from "../hooks/useLiveChanges";
import useEventStore from "../hooks/useEventStore.js";
import {useMenuState} from "../hooks/useSidebarAlerts";

/**
 * The keywords of the arrays an object defines (system/array/<name>), by name: the
 * DEFAULT section of each, its secrets redacted; one unread, none.
 */
const readObjectSections = async (items) => Object.fromEntries(await Promise.all(items.filter((a) => a.path).map(async (a) => {
    try {
        return [a.name, extractSection(await read(`${URL_OBJECT}/${a.path}/config/file?redact-secrets=true`, "text"), "DEFAULT")];
    } catch {
        return [a.name, null];
    }
})));

/**
 * The arrays of the cluster (GET /api/array, root only), and its configuration, its
 * secrets redacted: the sections of the arrays and of the pools naming them; and of
 * the arrays an object defines, the DEFAULT section of their object (`objects`, by
 * name). `data` undefined while read; `reload`, read again. Not `enabled`, nothing read.
 */
export function useArrays(enabled = true) {
    const [state, setState] = useState({data: undefined, error: null});
    const [version, setVersion] = useState(0);
    // The arrays and the pools on them, sections of the cluster configuration or objects:
    // read again as it changes, or as an object of an array comes, goes or changes.
    const arrayObjects = useMenuState((s) => Object.keys(s.objects ?? {}).filter((p) => p.startsWith("system/array/")).sort().join());
    const instanceConfig = useEventStore((s) => Object.keys(s.instanceConfig ?? {}).filter((p) => p.startsWith("system/array/"))
        .map((p) => Object.values(s.instanceConfig[p] ?? {}).map((c) => c?.csum).join("+")).join());
    const changes = anyOf(useClusterConfigChanges(), useChangeCount(arrayObjects), useChangeCount(instanceConfig));
    useEffect(() => {
        if (!enabled) return undefined;
        let live = true;
        Promise.all([read(URL_ARRAY), read(`${URL_CLUSTER}/config/file?redact-secrets=true`, "text")]).then(
            async ([list, config]) => {
                const items = list.items ?? [];
                const objects = await readObjectSections(items);
                if (live) setState({data: {items, config, objects}, error: null});
            },
            // A failure keeps what was read, said only when nothing was.
            (err) => live && setState((s) => (s.data && !s.error ? s : {data: s.data ?? {items: [], config: "", objects: {}}, error: err.message})),
        );
        return () => {
            live = false;
        };
    }, [enabled, version, changes]);
    return {...state, reload: () => setVersion((v) => v + 1)};
}

/**
 * An array as the page and its panel show it: its type, where it is reached, as whom,
 * the pools on it; `path`, its object when one defines it, its keywords then those of
 * its object (`objects`, by name, as useArrays reads them).
 */
export function arrayFacts(item, config, objects = {}) {
    const values = item.path ? sectionValues(objects[item.name] ?? null) : arraySections(config)[item.name] ?? {};
    return {
        name: item.name,
        path: item.path,
        type: item.type,
        endpoint: arrayEndpoint(values),
        user: values.username || values.client_id,
        pools: poolsOfArray(config, item.name),
    };
}

/** A fact: its label in the column of the labels, its value beside. */
const Fact = ({label, children}) => (
    <>
        <dt className="text-ink-muted">{label}</dt>
        <dd className="min-w-0 break-words">{children}</dd>
    </>
);

/**
 * What an array is: its type, where the nodes reach it and as whom, and the pools
 * making their disks on it, each opening its panel.
 */
export function ArrayOverview({name}) {
    const {t} = useTranslation();
    const {data, error} = useArrays();
    const item = data?.items.find((a) => a.name === name);
    const facts = useMemo(() => (item ? arrayFacts(item, data.config, data.objects) : null), [item, data]);
    if (data === undefined) return <Spinner label={t("arrays.panel.loading")}/>;
    if (error) return <Alert>{t("arrays.loadError", {message: error})}</Alert>;
    if (!facts) return <p className="text-ink-muted">{t("arrays.panel.none", {name})}</p>;
    return (
        <dl className="grid grid-cols-[minmax(0,11rem)_minmax(0,1fr)] items-baseline gap-x-6 gap-y-1 max-md:grid-cols-[minmax(0,8rem)_minmax(0,1fr)] max-md:gap-x-3">
            <Fact label={t("common.type")}>{facts.type || "–"}</Fact>
            {/* Where it is defined: its object, or a section of the cluster configuration. */}
            <Fact label={t("arrays.facts.definedIn")}>
                {facts.path ? <CrossLink kind="object" id={facts.path}>{facts.path}</CrossLink> : t("arrays.card.cluster")}
            </Fact>
            <Fact label={t("arrays.facts.endpoint")}><span className="font-mono text-data">{facts.endpoint || "–"}</span></Fact>
            <Fact label={t("arrays.facts.user")}>{facts.user || "–"}</Fact>
            <Fact label={t("arrays.facts.pools")}>
                {facts.pools.length === 0 ? (
                    <span className="text-ink-muted">{t("arrays.noPool")}</span>
                ) : (
                    <span className="flex flex-wrap gap-1.5">
                        {facts.pools.map((pool) => <CrossLink key={pool} kind="pool" id={pool}>{pool}</CrossLink>)}
                    </span>
                )}
            </Fact>
        </dl>
    );
}

/**
 * The wizard of an array of the cluster configuration (`SectionWizard`): its name and
 * type, then the keys of its type. `arrays`, those there are, their names taken; `edit`,
 * one to modify.
 */
export function ArrayWizard({arrays, nodes, edit, onClose, onSaved}) {
    return (
        <SectionWizard
            section="array"
            rules={ARRAY_RULES}
            prefix="arrays.wizard"
            items={arrays.map((a) => ({name: a.name}))}
            nodes={nodes}
            edit={edit}
            onClose={onClose}
            onSaved={onSaved}
        />
    );
}

/** The pools still naming an array, said before it is deleted. */
const poolsInUse = async (name) => poolsOfArray(await read(`${URL_CLUSTER}/config/file?redact-secrets=true`, "text"), name).length;

/**
 * The section of an array in the cluster configuration (`SectionConfig`): root edits
 * it, modifies it in the array wizard, deletes it (`onDeleted`, then). An array an
 * object defines, system/array/<name>: its object, configured there, its keys too.
 */
export function ArrayConfig({name, onDeleted}) {
    const {t} = useTranslation();
    const object = useDefiningObject("array", name);
    if (object !== null) {
        return (
            <p className="text-ink-muted">
                {t("arrays.panel.ofObject")}{" "}
                <CrossLink kind="object" id={object} tab="config">{object}</CrossLink>
            </p>
        );
    }
    return (
        <SectionConfig
            section="array"
            name={name}
            prefix="arrays.panel"
            listUrl={URL_ARRAY}
            inUse={poolsInUse}
            onDeleted={onDeleted}
            renderWizard={({items, ...props}) => <ArrayWizard arrays={items} {...props}/>}
        />
    );
}
