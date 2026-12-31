import {afterEach, describe, expect, test, vi} from "vitest";
import {act, renderHook, waitFor} from "@testing-library/react";
import {useNamespaceClaims} from "../useNamespaceUsage.js";
import useEventStore from "../useEventStore.js";

const json = (body) => ({ok: true, status: 200, json: async () => body});
const text = (body) => ({ok: true, status: 200, text: async () => body});

describe("useNamespaceClaims", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        act(() => useEventStore.setState({objectStatus: {}}));
    });

    test("lists answered without items: no pool, no network, nothing held", async () => {
        act(() => useEventStore.setState({objectStatus: {"ns1/": {}}}));
        vi.spyOn(global, "fetch").mockImplementation(async (url) => (String(url).includes("/config/file") ? text("") : json({})));
        const {result} = renderHook(() => useNamespaceClaims(["ns1"]));
        await waitFor(() => expect(result.current.loaded).toBe(true));
        expect(result.current.error).toBeNull();
        expect(result.current.pools).toEqual([]);
        expect(result.current.networks).toEqual([]);
        expect(result.current.poolsHeld.size).toBe(0);
        expect(result.current.networksHeld.size).toBe(0);
        expect(result.current.configured).toEqual({ns1: true});
    });

    test("a claims file not read again: said, the claims of the last read kept", async () => {
        act(() => useEventStore.setState({objectStatus: {"ns1/": {}}}));
        let refused = false;
        vi.spyOn(global, "fetch").mockImplementation(async (url) => {
            if (!String(url).includes("/config/file")) return json({items: []});
            return refused ? {ok: false, status: 503} : text("[claim#2]\ntype = cpu\nlimit = 200%\n");
        });
        const {result} = renderHook(() => useNamespaceClaims(["ns1"]));
        await waitFor(() => expect(result.current.sections).toEqual({ns1: ["claim#2"]}));
        const {claims} = result.current;
        expect(claims.ns1).toHaveLength(1);
        refused = true;
        act(() => result.current.reload());
        await waitFor(() => expect(result.current.unread).toEqual({ns1: "HTTP 503"}));
        expect(result.current.claims).toEqual(claims);
        expect(result.current.sections).toEqual({ns1: ["claim#2"]});
        expect(result.current.configured).toEqual({ns1: true});
    });

    test("the namespaces changed while reading: the read of the former ones not shown", async () => {
        act(() => useEventStore.setState({objectStatus: {"a/": {}, "b/": {}}}));
        let answerA;
        vi.spyOn(global, "fetch").mockImplementation((url) => {
            if (String(url).includes("/a/nscfg/")) return new Promise((resolve) => { answerA = resolve; });
            return Promise.resolve(String(url).includes("/config/file") ? text("") : json({items: []}));
        });
        const {result, rerender} = renderHook(({namespaces}) => useNamespaceClaims(namespaces), {initialProps: {namespaces: ["a"]}});
        await waitFor(() => expect(answerA).toBeDefined());
        rerender({namespaces: ["b"]});
        await waitFor(() => expect(result.current.loaded).toBe(true));
        expect(Object.keys(result.current.claims)).toEqual(["b"]);
        await act(async () => {
            answerA(text(""));
        });
        expect(Object.keys(result.current.claims)).toEqual(["b"]);
    });
});
