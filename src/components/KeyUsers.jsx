import React from "react";
import {useTranslation} from "react-i18next";
import {CrossLink} from "../app/CrossLink";
import {unmatchedUses, usersOfKey} from "../app/key-users";

/** The kinds whose keys a service reads: installed in its volumes, or in its environment. */
export const READ_KINDS = ["cfg", "sec", "usr"];

/**
 * The services reading a key, each a way to its panel, with the resources reading
 * it; none, said so. While the lines are read, nothing yet.
 */
export function KeyUsersCell({uses, keyName, loading}) {
    const {t} = useTranslation();
    const users = usersOfKey(uses, keyName);
    if (users.length === 0) {
        return <span className="text-ink-muted">{loading ? "" : t("keys.users.none")}</span>;
    }
    return (
        <ul className="space-y-0.5" aria-label={t("keys.users.of", {key: keyName})}>
            {users.map(({object, rids}) => (
                <li key={object} className="flex flex-wrap items-baseline gap-x-1.5">
                    <CrossLink kind="object" id={object}>{object}</CrossLink>
                    <span className="text-xs text-ink-muted">{rids.join(", ")}</span>
                </li>
            ))}
        </ul>
    );
}

/**
 * What the column does not say: the lines reading a key the datastore does not
 * hold, or a pattern matching none of its keys; the services whose lines could not
 * be read, their keys not known.
 */
export function KeyUsersNotes({uses, unknown, keyNames}) {
    const {t} = useTranslation();
    const unmatched = unmatchedUses(uses, keyNames);
    if (unmatched.length === 0 && unknown.length === 0) return null;
    return (
        <div className="space-y-1 border-t border-line px-3 py-2 text-sm text-ink-muted">
            {unmatched.length > 0 && (
                <div>
                    <p>{t("keys.users.unmatched")}</p>
                    <ul className="ml-4 list-disc">
                        {unmatched.map((use) => (
                            <li key={`${use.object}#${use.rid}#${use.keyword}#${use.key}`}>
                                <CrossLink kind="object" id={use.object}>{use.object}</CrossLink>
                                {" "}
                                {t("keys.users.line", {rid: use.rid, keyword: use.keyword, key: use.key})}
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            {unknown.length > 0 && (
                <p>
                    {t("keys.users.unknown", {count: unknown.length})}{" "}
                    {unknown.map((object, i) => (
                        <React.Fragment key={object}>
                            {i > 0 && ", "}
                            <CrossLink kind="object" id={object}>{object}</CrossLink>
                        </React.Fragment>
                    ))}
                </p>
            )}
        </div>
    );
}
