import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  hideIntro,
  introPage,
  reloadHiddenIntros,
  setIntrosEnabled,
  showAllIntros,
  useHiddenIntros,
  useIntrosEnabled,
} from "../page-intro";

const refuse = () => {
  throw new Error("storage refused");
};

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  reloadHiddenIntros();
});

describe("introPage", () => {
  test("names the page of an address, the list of the objects included", () => {
    expect(introPage("/nodes/", "")).toBe("nodes");
    expect(introPage("/network", "")).toBe("networks");
    expect(introPage("/objects", "?list=volumes")).toBe("objects-volumes");
    expect(introPage("/objects", "")).toBe("objects-services");
    expect(introPage("/objects", "?list=weird")).toBeNull();
    expect(introPage("/", "")).toBeNull();
  });
});

describe("the intros hidden", () => {
  test("read from the storage again, a value unreadable or not a list hides none", () => {
    localStorage.setItem("om3-webapp.hiddenIntros", "{not json");
    reloadHiddenIntros();
    expect(renderHook(() => useHiddenIntros()).result.current).toEqual([]);
    localStorage.setItem("om3-webapp.hiddenIntros", JSON.stringify({ nodes: true }));
    reloadHiddenIntros();
    expect(renderHook(() => useHiddenIntros()).result.current).toEqual([]);
    localStorage.setItem("om3-webapp.hiddenIntros", JSON.stringify(["nodes", 3]));
    reloadHiddenIntros();
    expect(renderHook(() => useHiddenIntros()).result.current).toEqual(["nodes"]);
  });

  test("a storage that refuses to be read hides none and keeps the intros on", () => {
    localStorage.setItem("om3-webapp.hiddenIntros", JSON.stringify(["nodes"]));
    localStorage.setItem("om3-webapp.introsOff", "true");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
    reloadHiddenIntros();
    expect(renderHook(() => useHiddenIntros()).result.current).toEqual([]);
    expect(renderHook(() => useIntrosEnabled()).result.current).toBe(true);
  });

  test("a storage that refuses the change still hides the intro for the visit", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
    const { result } = renderHook(() => useHiddenIntros());
    act(() => hideIntro("nodes"));
    expect(result.current).toEqual(["nodes"]);
    expect(localStorage.getItem("om3-webapp.hiddenIntros")).toBeNull();
  });

  test("hidden once only, shown again all at once", () => {
    const { result } = renderHook(() => useHiddenIntros());
    act(() => hideIntro("nodes"));
    act(() => hideIntro("nodes"));
    expect(result.current).toEqual(["nodes"]);
    expect(JSON.parse(localStorage.getItem("om3-webapp.hiddenIntros") ?? "")).toEqual(["nodes"]);
    act(() => showAllIntros());
    expect(result.current).toEqual([]);
    expect(localStorage.getItem("om3-webapp.hiddenIntros")).toBeNull();
  });
});

describe("the intros of every page off", () => {
  test("turned off and on again, kept in the storage", () => {
    const { result } = renderHook(() => useIntrosEnabled());
    act(() => setIntrosEnabled(false));
    expect(result.current).toBe(false);
    expect(localStorage.getItem("om3-webapp.introsOff")).toBe("true");
    act(() => setIntrosEnabled(true));
    expect(result.current).toBe(true);
    expect(localStorage.getItem("om3-webapp.introsOff")).toBeNull();
  });

  test("a storage that refuses the change still turns them off for the visit", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
    const { result } = renderHook(() => useIntrosEnabled());
    act(() => setIntrosEnabled(false));
    expect(result.current).toBe(false);
    expect(localStorage.getItem("om3-webapp.introsOff")).toBeNull();
  });
});
