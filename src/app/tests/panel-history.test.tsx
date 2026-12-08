import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { setHistoryGrouping, typeOf, useHistoryGrouping, usePanelHistory } from "../panel-history";
import { reloadRecordHistory, useRecordHistory } from "../record-history";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  reloadRecordHistory();
  setHistoryGrouping("time");
});

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

/** Records shown, the last one the most recent. */
function show(...steps: [string, string][]) {
  const { result } = renderHook(() => useRecordHistory());
  steps.forEach(([kind, id]) => {
    act(() => {
      result.current.record(kind, id);
    });
  });
}

describe("typeOf", () => {
  test.each([
    [{ kind: "object", id: "ns1/svc/web" }, "svc"],
    [{ kind: "object", id: "web" }, "svc"],
    [{ kind: "object", id: "vol/data" }, "vol"],
    [{ kind: "object", id: "ns1/sec/tls" }, "sec"],
    [{ kind: "object", id: "cluster" }, "ccfg"],
    [{ kind: "node", id: "dev3n1" }, "node"],
    [{ kind: "network", id: "lo" }, "network"],
    [{ kind: "namespace", id: "ns1" }, "namespace"],
  ])("%j is %s", (step, type) => {
    expect(typeOf(step)).toBe(type);
  });
});

describe("usePanelHistory", () => {
  const names = (groups: { key: string; entries: { label: string }[] }[]) =>
    groups.map((group) => [group.key, group.entries.map((entry) => entry.label)]);

  test("by time, the most recent first; by kind, the om3 kinds in order, the most recent first in each; the one on display said so", () => {
    show(["object", "ns1/sec/tls"], ["object", "ns1/svc/web"], ["network", "lo"], ["object", "ns1/svc/db"]);
    const byTime = renderHook(() => usePanelHistory("network:lo"));
    expect(names(byTime.result.current.groups)).toEqual([["time-now", ["ns1/svc/db", "lo", "ns1/svc/web", "ns1/sec/tls"]]]);
    expect(byTime.result.current.entries.filter((entry) => entry.current).map((entry) => entry.label)).toEqual(["lo"]);
    const byKind = renderHook(() => usePanelHistory("", "kind"));
    expect(names(byKind.result.current.groups)).toEqual([
      ["kind-svc", ["ns1/svc/db", "ns1/svc/web"]],
      ["kind-sec", ["ns1/sec/tls"]],
      ["kind-network", ["lo"]],
    ]);
  });

  test("a record kept by the tab of a kind no panel shows any longer is left out", () => {
    const at = Date.now();
    sessionStorage.setItem(
      "om3.history",
      JSON.stringify({ user: "", records: [{ kind: "report", id: "r1", at }, { kind: "node", id: "n1", at: at - 1 }] }),
    );
    reloadRecordHistory();
    const { result } = renderHook(() => usePanelHistory(""));
    expect(result.current.entries.map((entry) => entry.label)).toEqual(["n1"]);
  });

  test("removes one, clears them all", () => {
    show(["object", "ns1/svc/web"], ["network", "lo"]);
    const { result } = renderHook(() => usePanelHistory(""));
    act(() => {
      result.current.remove(result.current.entries[0]!);
    });
    expect(result.current.entries.map((entry) => entry.label)).toEqual(["ns1/svc/web"]);
    act(() => {
      result.current.clear();
    });
    expect(result.current.entries).toEqual([]);
  });
});

describe("the grouping of the history, and its sections in time", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  test("remembered in the browser, read back at load", async () => {
    const { result } = renderHook(() => useHistoryGrouping());
    act(() => result.current.set("kind"));
    expect(result.current.value).toBe("kind");
    expect(localStorage.getItem("om3.panelHistory.grouping")).toBe("kind");
    vi.resetModules();
    const fresh = await import("../panel-history");
    expect(renderHook(() => fresh.useHistoryGrouping()).result.current.value).toBe("kind");
  });

  test("a storage that refuses the choice still groups so until a reload", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage refused");
    });
    const { result } = renderHook(() => useHistoryGrouping());
    act(() => result.current.set("kind"));
    expect(result.current.value).toBe("kind");
    expect(localStorage.getItem("om3.panelHistory.grouping")).not.toBe("kind");
  });

  test("a storage that cannot be read groups by time", async () => {
    localStorage.setItem("om3.panelHistory.grouping", "kind");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage refused");
    });
    vi.resetModules();
    const fresh = await import("../panel-history");
    expect(renderHook(() => fresh.useHistoryGrouping()).result.current.value).toBe("time");
  });

  test("a record shown ages from a section to the next while the history is on screen", () => {
    vi.useFakeTimers();
    show(["node", "n1"]);
    const { result } = renderHook(() => usePanelHistory(""));
    expect(result.current.entries[0]?.section).toBe("now");
    act(() => {
      vi.advanceTimersByTime(6 * 60 * 1000);
    });
    expect(result.current.entries[0]?.section).toBe("hour");
  });
});
