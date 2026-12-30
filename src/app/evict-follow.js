/*
 * An evict followed to its end, as `om cluster evict --wait` follows it: the daemon
 * answers once the node took the order to leave, naming no exec nor orchestration;
 * the node then asks a peer to drop it, in the background.
 *
 * - It left: the configuration of the cluster names it no more.
 * - It could not: said by a LeaveError on the peer it asked, on no other node.
 * - It gave up before it asked a peer: nothing says so, unknown past EVICT_FOLLOW_MS.
 */

import {EventSourcePolyfill} from "event-source-polyfill";
import {URL_NODE} from "../config/apiPath.js";
import {EVENT_STREAM_HEARTBEAT_TIMEOUT} from "../config/eventStream.js";
import {useMenuState} from "../hooks/useSidebarAlerts";
import i18n from "../i18n";
import {trackPending, useActionTracker} from "./action-tracker";
import {onSessionEnd} from "./session-end";

/** How long the node is waited for to leave, drained already, before its outcome is said unknown. */
export const EVICT_FOLLOW_MS = 5 * 60 * 1000;

/** The peer a node leaving asks to drop it, as om3 chooses it: the first other node of the configuration. */
const askedPeer = (node) => useMenuState.getState().clusterConfig?.nodes?.find((name) => name !== node);

/** The url of what the peer asked says of the leave of `node`. */
export function leaveEventsUrl(peer, node) {
    const filters = [`LeaveSuccess,removed_node=${node}`, `LeaveError,candidate_node=${node}`, `LeaveIgnored,candidate_node=${node}`];
    return `${URL_NODE}/${encodeURIComponent(peer)}/daemon/event?${filters.map((f) => `filter=${encodeURIComponent(f)}`).join("&")}`;
}

/**
 * Follows the evict of `info.node`, in the tray from now on: called before the
 * request, the peer able to answer the node before the daemon answers us. `accepted`
 * starts the wait, `refused` ends it with the reason of the daemon.
 */
export function trackEvict(info) {
    const {node} = info;
    const pending = trackPending(info);
    const stops = [];
    let over = false;
    const stop = () => {
        over = true;
        stops.splice(0).forEach((fn) => fn());
    };
    const end = (say) => {
        if (over) return;
        stop();
        say();
    };
    // Dismissed, or its session ended: followed no more.
    stops.push(useActionTracker.subscribe(() => {
        if (!pending.live()) stop();
    }));
    stops.push(onSessionEnd(stop));

    const peer = askedPeer(node);
    const token = localStorage.getItem("authToken");
    if (peer && token) {
        const source = new EventSourcePolyfill(leaveEventsUrl(peer, node), {
            headers: {Authorization: `Bearer ${token}`},
            withCredentials: true,
            heartbeatTimeout: EVENT_STREAM_HEARTBEAT_TIMEOUT,
        });
        stops.push(() => source.close());
        source.addEventListener("LeaveSuccess", () => end(pending.ended));
        // Not of the cluster already: what was asked, as om takes it.
        source.addEventListener("LeaveIgnored", () => end(pending.ended));
        source.addEventListener("LeaveError", (event) => {
            let reason;
            try {
                // "Reason": om3 gives this field no json name.
                const data = JSON.parse(event.data);
                reason = data?.Reason ?? data?.reason;
            } catch {
                // The failure said all the same.
            }
            end(() => pending.refused(reason || i18n.t("nodeActions.evict.failed", {node})));
        });
    }

    return {
        accepted: () => {
            if (over) return;
            const timer = setTimeout(() => end(() => pending.lost(i18n.t("nodeActions.evict.lost", {node}))), EVICT_FOLLOW_MS);
            stops.push(() => clearTimeout(timer));
            const check = ({clusterConfig}) => {
                const nodes = clusterConfig?.nodes;
                if (Array.isArray(nodes) && nodes.length > 0 && !nodes.includes(node)) end(pending.ended);
            };
            stops.push(useMenuState.subscribe(check));
            check(useMenuState.getState());
        },
        refused: (reason, status) => end(() => pending.refused(reason, status)),
    };
}
