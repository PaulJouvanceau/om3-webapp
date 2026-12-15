import React, {useRef, useState} from "react";
import {useTranslation} from "react-i18next";
import {getResponseErrorMessage} from "../services/api.jsx";
import {readClusterStatus} from "../hooks/clusterStatusOnce";
import {usePagePoll} from "../hooks/usePagePoll";
import {RELAY_POLL_MS, relayClock, servedSlots} from "../app/heartbeat-relays";
import {Alert} from "../ui/components/Alert";
import {Button} from "../ui/components/Button";
import {StatusBadge} from "../ui/components/StatusBadge";
import {RelativeTime} from "../ui/components/RelativeTime";
import {Table, HeaderRow, HeaderCell, Row, Cell, EmptyRow} from "../ui/components/Table";
import {RefreshIcon} from "../ui/icons";
import {authFetch} from "../services/auth-fetch.js";

export {RELAY_POLL_MS};

const URL_RELAY_STATUS = "/api/relay/status";

/** The state of a slot held, as its badge shows it: written lately, or not. */
const SERVED_MARK = {active: "up", stale: "warn"};

/**
 * The slots the node answering holds as a relay, aged once, at its answer, on its own
 * clock: shown until the next read, not aged again at each render. A refusal thrown
 * with its status.
 */
export async function readServedSlots() {
    const response = await authFetch(URL_RELAY_STATUS, {cache: "no-cache"});
    if (!response.ok) {
        const error = new Error((await getResponseErrorMessage(response)) || `HTTP ${response.status}`);
        error.status = response.status;
        throw error;
    }
    const now = relayClock(response.headers?.get("Date"), Date.now());
    return servedSlots((await response.json())?.items ?? [], now);
}

/**
 * A read the daemon refused the user (401, 403): the configuration needs the root or
 * join grant, the relays the heartbeat or root one. Not a failure to say: the box is
 * not the user's to see.
 */
export const isRefused = (error) => error?.status === 401 || error?.status === 403;

/**
 * The slots the node answering holds as a relay, read again and again, and its name
 * for the title.
 */
async function readRelays() {
    const status = await readClusterStatus();
    const served = await readServedSlots();
    return {served, node: status?.daemon?.nodename ?? ""};
}

/**
 * The relay page, as `om node relay status` shows it: the slots the node answering
 * holds when it is a relay, the clusters writing to it, each slot active or stale;
 * not a relay, said plainly, the usual case, a site having one relay cluster. Read
 * again every while; a user the daemon refuses the read told so, never asked again.
 */
export default function HeartbeatRelays() {
    const {t, i18n} = useTranslation();
    const [state, setState] = useState({data: null, error: null, loading: true});
    const [reads, setReads] = useState(0);
    // Refused once, never asked again while the page shows: the grants of a user stay.
    const [refused, setRefused] = useState(false);
    const refusedRef = useRef(false);

    usePagePoll(async (live) => {
        if (refusedRef.current) return;
        setState((s) => ({...s, loading: true}));
        try {
            const data = await readRelays();
            if (live()) setState({data, error: null, loading: false});
        } catch (err) {
            if (!live()) return;
            if (isRefused(err)) {
                refusedRef.current = true;
                setRefused(true);
                return;
            }
            setState((s) => ({...s, error: err.message, loading: false}));
        }
    }, RELAY_POLL_MS, [reads]);

    const {data, error, loading} = state;

    // Laid out as the other pages of the menu: titled by the top bar, the width of the
    // view, its tools in a bar over the table, the table itself the page.
    return (
        <div className="p-4 space-y-3" data-box="relays">
            {!refused && (
                <div className="flex items-center justify-between gap-2">
                    <p className="text-ink-muted" data-relay-node="">{data ? t("heartbeats.relays.served", {node: data.node}) : ""}</p>
                    <Button
                        size="sm"
                        icon={<RefreshIcon className={loading ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"}/>}
                        onClick={() => setReads((n) => n + 1)}
                        disabled={loading}
                    >
                        {t("heartbeats.relays.refresh")}
                    </Button>
                </div>
            )}
            {refused && <p className="text-ink-muted">{t("heartbeats.relays.refused")}</p>}
            {error && <Alert tone="error">{t("heartbeats.relays.readError", {message: error})}</Alert>}

            {/* The slots this node holds as a relay: not one, the usual case, nothing wrong. */}
            {data && (
                <Table sticky cards data-relay-served="">
                    <caption className="sr-only">{t("heartbeats.relays.served", {node: data.node})}</caption>
                    <thead>
                    <HeaderRow>
                        <HeaderCell>{t("heartbeats.relays.columns.cluster")}</HeaderCell>
                        <HeaderCell>{t("common.node")}</HeaderCell>
                        <HeaderCell>{t("heartbeats.relays.columns.state")}</HeaderCell>
                        <HeaderCell>{t("heartbeats.relays.columns.addr")}</HeaderCell>
                        <HeaderCell>{t("heartbeats.relays.columns.written")}</HeaderCell>
                    </HeaderRow>
                    </thead>
                    <tbody>
                    {data.served.length === 0 ? (
                        <EmptyRow colSpan={5}>{t("heartbeats.relays.notRelay")}</EmptyRow>
                    ) : data.served.map((slot) => (
                        <Row key={`${slot.cluster} ${slot.node} ${slot.addr}`} data-served={`${slot.cluster}/${slot.node}`} data-state={slot.state}>
                            <Cell>{slot.cluster}</Cell>
                            <Cell className="font-medium">{slot.node}</Cell>
                            <Cell>
                                <StatusBadge state={SERVED_MARK[slot.state]} label={t(`heartbeats.relays.served_state.${slot.state}`)} className="w-auto"/>
                            </Cell>
                            <Cell className="font-mono text-data text-ink-muted">{slot.addr}</Cell>
                            <Cell>{slot.updatedAt ? <RelativeTime value={slot.updatedAt} locale={i18n.language}/> : ""}</Cell>
                        </Row>
                    ))}
                    </tbody>
                </Table>
            )}
        </div>
    );
}
