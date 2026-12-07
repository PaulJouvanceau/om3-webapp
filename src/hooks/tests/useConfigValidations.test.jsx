import {afterEach, beforeEach, describe, expect, test, vi} from "vitest";
import {renderHook, waitFor} from "@testing-library/react";
import {MAX_AGE_MS, resetConfigValidations, useConfigValidations, validationLevel} from "../useConfigValidations.js";

// The pacing itself tested of its own (paced-fetch): here, sent through it, in the background.
const {paced} = vi.hoisted(() => ({paced: []}));
vi.mock("../../services/paced-fetch.js", () => ({
    pacedFetch: (url, init, options) => {
        paced.push(options);
        return global.fetch(url, init);
    },
}));

const alerts = (...levels) => ({ok: true, json: async () => ({items: levels.map((level) => ({level}))})});

describe("validationLevel", () => {
    test("an error first, then a warning, else valid; no answer, none", () => {
        expect(validationLevel([{level: "warning"}, {level: "error"}])).toBe("error");
        expect(validationLevel([{level: "warning"}])).toBe("warning");
        expect(validationLevel([])).toBe("valid");
        expect(validationLevel(undefined)).toBeUndefined();
    });
});

// A token of the user `sub`, as the daemon signs them: only its claims read.
const tokenOf = (sub) => `x.${btoa(JSON.stringify({iss: "dev3n1", sub})).replace(/=+$/, "")}.y`;

describe("useConfigValidations", () => {
    beforeEach(() => {
        resetConfigValidations();
        localStorage.setItem("authToken", tokenOf("root"));
    });
    afterEach(() => {
        vi.restoreAllMocks();
        paced.length = 0;
        localStorage.removeItem("authToken");
    });

    const instances = {"ns/svc/a": {n2: {}, n1: {}}, "ns/svc/b": {n1: {}}};

    test("each object validated on its first node, a request each; its result by its name", async () => {
        const fetch = vi.spyOn(global, "fetch").mockImplementation(async (url) => (url.includes("/svc/a/") ? alerts("warning") : alerts()));
        const {result} = renderHook(() => useConfigValidations(["ns/svc/a", "ns/svc/b"], {instances, configs: {}}));
        await waitFor(() => expect(result.current).toEqual(new Map([["ns/svc/a", "warning"], ["ns/svc/b", "valid"]])));
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(fetch.mock.calls.map(([url]) => url)).toContain("/api/node/name/n1/instance/path/ns/svc/a/config/validate");
        // Paced, after the requests of the page and the actions: not using up the throttle of the daemon.
        expect(paced).toEqual([{background: true}, {background: true}]);
    });

    test("still refused for asking too often: not taken for failed, validated again at the next turn", async () => {
        const fetch = vi.spyOn(global, "fetch").mockResolvedValue({ok: false, status: 429});
        const configs = {"ns/svc/b": {n1: {csum: "one"}}};
        const {result, rerender} = renderHook(({names}) => useConfigValidations(names, {instances, configs}),
            {initialProps: {names: ["ns/svc/b"]}});
        await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
        expect(result.current.has("ns/svc/b")).toBe(false);
        // Its configuration the same, the list asked again: asked again, not taken as done.
        fetch.mockResolvedValue(alerts("warning"));
        rerender({names: ["ns/svc/b"]});
        await waitFor(() => expect(result.current.get("ns/svc/b")).toBe("warning"));
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    test("validated again once its configuration changed, not before; none when disabled or failed", async () => {
        const fetch = vi.spyOn(global, "fetch").mockResolvedValue(alerts());
        const names = ["ns/svc/b"];
        const {result, rerender} = renderHook(({configs, enabled}) => useConfigValidations(names, {instances, configs, enabled}),
            {initialProps: {configs: {"ns/svc/b": {n1: {csum: "one"}}}, enabled: true}});
        await waitFor(() => expect(result.current.get("ns/svc/b")).toBe("valid"));
        rerender({configs: {"ns/svc/b": {n1: {csum: "one"}}}, enabled: true});
        expect(fetch).toHaveBeenCalledTimes(1);
        fetch.mockResolvedValue(alerts("error"));
        rerender({configs: {"ns/svc/b": {n1: {csum: "two"}}}, enabled: true});
        await waitFor(() => expect(result.current.get("ns/svc/b")).toBe("error"));
        fetch.mockResolvedValue({ok: false, status: 500});
        rerender({configs: {"ns/svc/b": {n1: {csum: "three"}}}, enabled: true});
        await waitFor(() => expect(result.current.has("ns/svc/b")).toBe(false));
        rerender({configs: {"ns/svc/b": {n1: {csum: "four"}}}, enabled: false});
        expect(fetch).toHaveBeenCalledTimes(3);
    });

    const configs = {"ns/svc/a": {n1: {csum: "one"}}, "ns/svc/b": {n1: {csum: "one"}}};
    const names = ["ns/svc/a", "ns/svc/b"];
    const answers = async (url) => (url.includes("/svc/a/") ? alerts("error") : alerts());
    const expected = new Map([["ns/svc/a", "error"], ["ns/svc/b", "valid"]]);

    test("the list left and come back to: its results shown at once, nothing asked again", async () => {
        const fetch = vi.spyOn(global, "fetch").mockImplementation(answers);
        const first = renderHook(() => useConfigValidations(names, {instances, configs}));
        await waitFor(() => expect(first.result.current).toEqual(expected));
        first.unmount();
        const again = renderHook(() => useConfigValidations(names, {instances, configs}));
        // From the first render: the Config filter counted, not empty a while.
        expect(again.result.current).toEqual(expected);
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(fetch).toHaveBeenCalledTimes(2);
        // Its configuration changed meanwhile: that one validated again, only.
        again.unmount();
        const changed = {...configs, "ns/svc/b": {n1: {csum: "two"}}};
        const third = renderHook(() => useConfigValidations(names, {instances, configs: changed}));
        await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
        expect(fetch.mock.calls[2][0]).toContain("/svc/b/");
        await waitFor(() => expect(third.result.current).toEqual(expected));
    });

    test("an answer come after the list left: kept, and shown by the list come back to", async () => {
        let answer;
        const fetch = vi.spyOn(global, "fetch").mockImplementation(() => new Promise((resolve) => {
            answer = resolve;
        }));
        const first = renderHook(() => useConfigValidations(["ns/svc/b"], {instances, configs}));
        await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
        first.unmount();
        const again = renderHook(() => useConfigValidations(["ns/svc/b"], {instances, configs}));
        // Asked already, not asked twice.
        expect(fetch).toHaveBeenCalledTimes(1);
        answer(alerts("warning"));
        await waitFor(() => expect(again.result.current.get("ns/svc/b")).toBe("warning"));
    });

    test("the page reloaded: the results of the tab read back, nothing asked again", async () => {
        const fetch = vi.spyOn(global, "fetch").mockImplementation(answers);
        const first = renderHook(() => useConfigValidations(names, {instances, configs}));
        await waitFor(() => expect(first.result.current).toEqual(expected));
        await waitFor(() => expect(sessionStorage.getItem("om3-webapp.configValidations")).toContain("ns/svc/a"));
        first.unmount();
        // A reload: the module loaded again, its cache empty, the storage of the tab kept.
        vi.resetModules();
        const reloaded = await import("../useConfigValidations.js");
        const again = renderHook(() => reloaded.useConfigValidations(names, {instances, configs}));
        expect(again.result.current).toEqual(expected);
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    test("a result of an earlier visit too old: asked again; one of this visit, kept however old", async () => {
        const fetch = vi.spyOn(global, "fetch").mockImplementation(answers);
        let now = 1_000_000;
        vi.spyOn(Date, "now").mockImplementation(() => now);
        const first = renderHook(({configs: c}) => useConfigValidations(["ns/svc/b"], {instances, configs: c}),
            {initialProps: {configs}});
        await waitFor(() => expect(first.result.current.get("ns/svc/b")).toBe("valid"));
        // The page left open past the age: its list asks nothing, the configuration the same.
        now += MAX_AGE_MS + 1;
        first.rerender({configs: {...configs}});
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(fetch).toHaveBeenCalledTimes(1);
        first.unmount();
        // Come back to: the result, of an earlier visit now, too old, asked again.
        const again = renderHook(() => useConfigValidations(["ns/svc/b"], {instances, configs}));
        await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(again.result.current.get("ns/svc/b")).toBe("valid"));
        again.unmount();
        // Young enough: not asked.
        now += MAX_AGE_MS - 1;
        renderHook(() => useConfigValidations(["ns/svc/b"], {instances, configs}));
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    test("another user signed in on the tab: told none of the results, asked for theirs", async () => {
        const fetch = vi.spyOn(global, "fetch").mockImplementation(answers);
        const first = renderHook(() => useConfigValidations(names, {instances, configs}));
        await waitFor(() => expect(first.result.current).toEqual(expected));
        first.unmount();
        localStorage.setItem("authToken", tokenOf("guest"));
        fetch.mockImplementation(async () => ({ok: false, status: 403}));
        const theirs = renderHook(() => useConfigValidations(names, {instances, configs}));
        expect(theirs.result.current.size).toBe(0);
        await waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
        expect(theirs.result.current.size).toBe(0);
    });
    test("a token of no issuer: its user another than the same name signed by a node", async () => {
        const fetch = vi.spyOn(global, "fetch").mockImplementation(answers);
        localStorage.setItem("authToken", `x.${btoa(JSON.stringify({sub: "root"})).replace(/=+$/, "")}.y`);
        const first = renderHook(() => useConfigValidations(names, {instances, configs}));
        await waitFor(() => expect(first.result.current).toEqual(expected));
        first.unmount();
        localStorage.setItem("authToken", tokenOf("root"));
        const signed = renderHook(() => useConfigValidations(names, {instances, configs}));
        expect(signed.result.current.size).toBe(0);
        await waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
    });

    test("an object configured on a node it has no instance on yet: validated there", async () => {
        const fetch = vi.spyOn(global, "fetch").mockImplementation(async () => alerts());
        const {result} = renderHook(() => useConfigValidations(["ns/svc/c"], {instances: {}, configs: {"ns/svc/c": {n3: {csum: "x"}}}}));
        await waitFor(() => expect(result.current.get("ns/svc/c")).toBe("valid"));
        expect(fetch.mock.calls[0][0]).toBe("/api/node/name/n3/instance/path/ns/svc/c/config/validate");
    });

    test("the storage of the tab unreadable: taken for none kept, validated again", async () => {
        sessionStorage.setItem("om3-webapp.configValidations", "{not json");
        const fetch = vi.spyOn(global, "fetch").mockImplementation(answers);
        const {result} = renderHook(() => useConfigValidations(names, {instances, configs}));
        expect(result.current.size).toBe(0);
        await waitFor(() => expect(result.current).toEqual(expected));
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    test("no storage of the tab: the results kept for the tab's life only, not asked again meanwhile", async () => {
        vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
            throw new Error("QuotaExceededError");
        });
        const fetch = vi.spyOn(global, "fetch").mockImplementation(answers);
        const first = renderHook(() => useConfigValidations(names, {instances, configs}));
        await waitFor(() => expect(first.result.current).toEqual(expected));
        // The save attempted, refused, nothing thrown.
        await waitFor(() => expect(Storage.prototype.setItem).toHaveBeenCalled());
        expect(sessionStorage.getItem("om3-webapp.configValidations")).toBeNull();
        first.unmount();
        const again = renderHook(() => useConfigValidations(names, {instances, configs}));
        expect(again.result.current).toEqual(expected);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    test("forgotten, the storage of the tab refusing it: nothing thrown, what the tab kept read back", async () => {
        const fetch = vi.spyOn(global, "fetch").mockImplementation(answers);
        const first = renderHook(() => useConfigValidations(names, {instances, configs}));
        await waitFor(() => expect(first.result.current).toEqual(expected));
        await waitFor(() => expect(sessionStorage.getItem("om3-webapp.configValidations")).toContain("ns/svc/a"));
        first.unmount();
        vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
            throw new Error("SecurityError");
        });
        expect(() => resetConfigValidations()).not.toThrow();
        const again = renderHook(() => useConfigValidations(names, {instances, configs}));
        expect(again.result.current).toEqual(expected);
        expect(fetch).toHaveBeenCalledTimes(2);
        vi.mocked(Storage.prototype.removeItem).mockRestore();
    });
});
