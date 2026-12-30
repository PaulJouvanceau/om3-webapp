import {afterEach, beforeEach, describe, expect, test, vi} from "vitest";
import {postNodeAction} from "../node-actions";
import {EVICT_FOLLOW_MS} from "../evict-follow";
import {useActionTracker} from "../action-tracker";
import {forgetSession} from "../session";
import {useMenuState} from "../../hooks/useSidebarAlerts";
import {resetPacing} from "../../services/paced-fetch.js";

const {sources} = vi.hoisted(() => ({sources: []}));

vi.mock("event-source-polyfill", () => ({
    EventSourcePolyfill: class {
        constructor(url) {
            this.url = url;
            this.listeners = {};
            this.close = vi.fn();
            sources.push(this);
        }
        addEventListener(type, fn) {
            this.listeners[type] = fn;
        }
        say(type, data) {
            this.listeners[type]({data: typeof data === "string" ? data : JSON.stringify(data)});
        }
    },
}));

const answer = (status, body) => new Response(JSON.stringify(body), {status, headers: {"Content-Type": "application/json"}});
const accept = () => answer(200, {status: 200, title: "background cluster leave has been called"});
const tracked = () => useActionTracker.getState().tracked;
const nodes = (...names) => useMenuState.setState({clusterConfig: {nodes: names}});

beforeEach(() => {
    sources.length = 0;
    resetPacing();
    localStorage.setItem("authToken", "token");
    useActionTracker.setState({tracked: []});
    nodes("n1", "n2", "n3");
    globalThis.fetch = vi.fn(() => Promise.resolve(accept()));
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
    useActionTracker.setState({tracked: []});
    useMenuState.setState({clusterConfig: null});
});

describe("an evict", () => {
    test("accepted, running still; succeeded once the cluster names the node no more", async () => {
        await postNodeAction("n3", "evict");
        expect(tracked()).toHaveLength(1);
        expect(tracked()[0]).toMatchObject({action: "evict", subject: "n3", state: "running"});
        // The configuration read again, the node in it still, or none read.
        nodes("n1", "n2", "n3");
        useMenuState.setState({clusterConfig: null});
        expect(tracked()[0].state).toBe("running");
        nodes("n1", "n2");
        expect(tracked()[0].state).toBe("succeeded");
        expect(sources[0].close).toHaveBeenCalled();
    });

    test("failed, with its reason, by the peer the node asks: the first other of the cluster", async () => {
        await postNodeAction("n1", "evict");
        expect(sources).toHaveLength(1);
        const url = new URL(sources[0].url, "https://n3");
        expect(url.pathname).toBe("/api/node/name/n2/daemon/event");
        expect(url.searchParams.getAll("filter")).toEqual([
            "LeaveSuccess,removed_node=n1", "LeaveError,candidate_node=n1", "LeaveIgnored,candidate_node=n1",
        ]);
        sources[0].say("LeaveError", {candidate_node: "n1", Reason: "nodes n3 run another data format level"});
        expect(tracked()[0]).toMatchObject({state: "failed", error: "nodes n3 run another data format level"});
        expect(sources[0].close).toHaveBeenCalled();
        // Its end said once.
        nodes("n2", "n3");
        expect(tracked()[0].state).toBe("failed");
    });

    test("failed with no reason read: said failed all the same", async () => {
        await postNodeAction("n3", "evict");
        sources[0].say("LeaveError", "not json");
        expect(tracked()[0]).toMatchObject({state: "failed", error: expect.stringContaining("n3")});
    });

    test("the peer answering before the daemon does: its word kept", async () => {
        let reply;
        globalThis.fetch = vi.fn(() => new Promise((resolve) => {
            reply = resolve;
        }));
        const posted = postNodeAction("n3", "evict");
        await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
        sources[0].say("LeaveError", {Reason: "nope"});
        reply(accept());
        await posted;
        expect(tracked()[0]).toMatchObject({state: "failed", error: "nope"});
    });

    test.each(["LeaveSuccess", "LeaveIgnored"])("%s: succeeded", async (type) => {
        await postNodeAction("n3", "evict");
        sources[0].say(type, {});
        expect(tracked()[0].state).toBe("succeeded");
    });

    test("nothing said of it: unknown past its wait", async () => {
        vi.useFakeTimers();
        const posted = postNodeAction("n3", "evict");
        await vi.advanceTimersByTimeAsync(100);
        await posted;
        await vi.advanceTimersByTimeAsync(EVICT_FOLLOW_MS - 200);
        expect(tracked()[0].state).toBe("running");
        await vi.advanceTimersByTimeAsync(200);
        expect(tracked()[0]).toMatchObject({state: "unknown", error: expect.stringContaining("n3")});
        expect(sources[0].close).toHaveBeenCalled();
    });

    test("not drained: refused with the reason of the daemon, followed no more", async () => {
        globalThis.fetch = vi.fn(() => Promise.resolve(answer(409, {detail: "node 'n3' is not drained"})));
        await postNodeAction("n3", "evict");
        expect(tracked()).toHaveLength(1);
        expect(tracked()[0]).toMatchObject({state: "refused", error: expect.stringContaining("not drained")});
        expect(sources[0].close).toHaveBeenCalled();
    });

    test("dismissed, or the session ended: its stream closed", async () => {
        await postNodeAction("n3", "evict");
        useActionTracker.getState().dismiss(tracked()[0].id);
        expect(sources[0].close).toHaveBeenCalled();
        await postNodeAction("n3", "evict");
        expect(sources[1].close).not.toHaveBeenCalled();
        forgetSession();
        expect(sources[1].close).toHaveBeenCalled();
    });
});
