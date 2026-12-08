import {afterEach, describe, expect, test, vi} from "vitest";
import {loadSearchIndex} from "../searchIndex";
import useEventStore from "../../hooks/useEventStore.js";

const answers = (objects) => ({
    "/api/object/path?path=**": objects,
    "/api/cluster/status?selector=cluster": {cluster: {node: {dev3n1: {status: {agent: "v3.0.0-rc61"}}}}},
    "/api/network": {kind: "NetworkList", items: [{name: "default", type: "bridge", network: "10.22.0.0/16"}]},
});

const serve = (byUrl) => {
    global.fetch = vi.fn((url) => Promise.resolve({
        ok: true,
        status: 200,
        headers: {get: (key) => (key === "content-type" ? "application/json" : null)},
        json: () => Promise.resolve(byUrl[decodeURIComponent(url)]),
        text: () => Promise.resolve(JSON.stringify(byUrl[decodeURIComponent(url)])),
    }));
};

afterEach(() => {
    vi.restoreAllMocks();
});

describe("loadSearchIndex", () => {
    test.each([
        ["{kind, items}, as om3 answers every list since rc61", {kind: "ObjectPathList", items: ["ns1/svc/web", "system/cfg/dns"]}],
        ["a bare array, as before", ["ns1/svc/web", "system/cfg/dns"]],
    ])("the objects and their namespaces indexed, the paths read as %s", async (_label, objects) => {
        serve(answers(objects));
        const {entries, failed} = await loadSearchIndex();
        expect(failed).toEqual([]);
        expect(entries.filter((e) => e.kind === "object").map((e) => e.id)).toEqual(["ns1/svc/web", "system/cfg/dns"]);
        expect(entries.filter((e) => e.kind === "namespace").map((e) => e.id)).toEqual(["ns1", "system"]);
        expect(entries.filter((e) => e.kind === "node").map((e) => e.id)).toEqual(["dev3n1"]);
        expect(entries.filter((e) => e.kind === "network").map((e) => e.id)).toEqual(["default"]);
    });

    test("an answer that is no list, the objects said not read", async () => {
        serve(answers({kind: "Problem", detail: "no list"}));
        const {failed} = await loadSearchIndex();
        expect(failed).toEqual(["object", "namespace"]);
    });

    test("the nodes or the networks not read: said so, the objects searched all the same", async () => {
        const byUrl = answers(["ns1/svc/web"]);
        global.fetch = vi.fn((url) => {
            const path = decodeURIComponent(url);
            if (path === "/api/cluster/status?selector=cluster" || path === "/api/network") {
                return Promise.reject(new Error("network down"));
            }
            return Promise.resolve({
                ok: true,
                status: 200,
                headers: {get: (key) => (key === "content-type" ? "application/json" : null)},
                json: () => Promise.resolve(byUrl[path]),
                text: () => Promise.resolve(JSON.stringify(byUrl[path])),
            });
        });
        const {entries, failed} = await loadSearchIndex();
        expect(failed).toEqual(["node", "network"]);
        expect(entries.map((e) => e.id)).toEqual(["ns1/svc/web", "ns1"]);
    });

    test("the objects not read: said so, their namespaces too", async () => {
        const byUrl = answers([]);
        global.fetch = vi.fn((url) => {
            const path = decodeURIComponent(url);
            if (path === "/api/object/path?path=**") return Promise.reject(new Error("network down"));
            return Promise.resolve({
                ok: true,
                status: 200,
                headers: {get: (key) => (key === "content-type" ? "application/json" : null)},
                json: () => Promise.resolve(byUrl[path]),
                text: () => Promise.resolve(JSON.stringify(byUrl[path])),
            });
        });
        const {entries, failed} = await loadSearchIndex();
        expect(failed).toEqual(["object", "namespace"]);
        expect(entries.map((e) => e.kind)).toEqual(["node", "network"]);
    });

    test("an object with the status the event stream knows of it", async () => {
        const previous = useEventStore.getState().objectStatus;
        useEventStore.setState({objectStatus: {"ns1/svc/web": {avail: "up"}}});
        try {
            serve(answers(["ns1/svc/web", "ns1/svc/db"]));
            const {entries} = await loadSearchIndex();
            const objects = entries.filter((e) => e.kind === "object");
            expect(objects.map((e) => [e.id, e.status])).toEqual([["ns1/svc/web", "up"], ["ns1/svc/db", undefined]]);
        } finally {
            useEventStore.setState({objectStatus: previous});
        }
    });

    test("a node telling no agent, a cluster without nodes, networks without a list: nothing invented", async () => {
        serve({...answers([]), "/api/cluster/status?selector=cluster": {cluster: {node: {dev3n2: {}}}}, "/api/network": {}});
        let {entries, failed} = await loadSearchIndex();
        expect(failed).toEqual([]);
        expect(entries).toEqual([{kind: "node", id: "dev3n2", label: "dev3n2", context: []}]);
        serve({...answers([]), "/api/cluster/status?selector=cluster": {}});
        ({entries} = await loadSearchIndex());
        expect(entries.map((e) => e.kind)).toEqual(["network"]);
    });
});
