import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { compareVersions, latestRelease, releaseCheckEnabled, releaseOf, setReleaseCheck, useReleaseCheck } from "../release-check";

describe("compareVersions", () => {
  test("orders the release candidates by their number, not as text", () => {
    expect(compareVersions("v1.0.0-rc9", "v1.0.0-rc17")).toBe(-1);
    expect(compareVersions("1.0.0-rc17", "v1.0.0-rc16")).toBe(1);
    expect(compareVersions("v1.0.0-rc17", "1.0.0-rc17")).toBe(0);
  });
  test("a pre-release before its release, a release before the next", () => {
    expect(compareVersions("1.0.0-rc17", "1.0.0")).toBe(-1);
    expect(compareVersions("1.0.0", "1.0.1-rc1")).toBe(-1);
    expect(compareVersions("1.10.0", "1.9.0")).toBe(1);
    expect(compareVersions("1.0", "1.0.0")).toBe(0);
  });
  test("one not a version before any that is", () => {
    expect(compareVersions("45177a638", "1.0.0")).toBe(-1);
    expect(compareVersions("1.0.0", "")).toBe(1);
  });
});

describe("releaseOf", () => {
  test("the release a build is of, or past", () => {
    expect(releaseOf("v1.0.0-rc16-39-g451770638-dirty")).toBe("v1.0.0-rc16");
    expect(releaseOf("v1.0.0-rc16-39-g451770638")).toBe("v1.0.0-rc16");
    expect(releaseOf("v1.0.0-rc17")).toBe("v1.0.0-rc17");
    expect(releaseOf("v1.0.0-rc17-dirty")).toBe("v1.0.0-rc17");
  });
});

describe("latestRelease", () => {
  test("the highest version published, without its v, drafts left out", () => {
    expect(latestRelease([{ tag_name: "v1.0.0-rc16" }, { tag_name: "v1.0.0-rc17" }, { tag_name: "v2.0.0", draft: true }])).toBe("1.0.0-rc17");
  });
  test("none from an answer that is no list, or lists none", () => {
    expect(latestRelease({ message: "API rate limit exceeded" })).toBe("");
    expect(latestRelease([])).toBe("");
    expect(latestRelease([{}])).toBe("");
  });
});

describe("compareVersions, pre-releases in words and numbers", () => {
  test("a numbered pre-release before a named one, named ones in alphabetical order", () => {
    expect(compareVersions("1.0.0-1", "1.0.0-rc")).toBe(-1);
    expect(compareVersions("1.0.0-rc", "1.0.0-1")).toBe(1);
    expect(compareVersions("1.0.0-alpha", "1.0.0-beta")).toBe(-1);
    expect(compareVersions("1.0.0-beta", "1.0.0-alpha")).toBe(1);
  });

  test("the fewer parts the earlier: a missing number a zero, a shorter pre-release before a longer one", () => {
    expect(compareVersions("1.0.0", "1.0")).toBe(0);
    expect(compareVersions("1.1.0", "1.0")).toBe(1);
    expect(compareVersions("1.0.0-rc", "1.0.0-rc.1")).toBe(-1);
    expect(compareVersions("1.0.0-rc.1", "1.0.0-rc")).toBe(1);
  });
});

describe("the opt-in to the release check", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  test("off when the storage cannot be read", () => {
    localStorage.setItem("om3.releaseCheck", "on");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(releaseCheckEnabled()).toBe(false);
  });

  test("still tells its listeners when the storage refuses the change", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    const { result } = renderHook(() => useReleaseCheck());
    expect(() => act(() => setReleaseCheck(true))).not.toThrow();
    expect(result.current).toBe(false);
  });

  test("follows a change made in another tab, and only of its own key", () => {
    const { result } = renderHook(() => useReleaseCheck());
    expect(result.current).toBe(false);
    localStorage.setItem("om3.releaseCheck", "on");
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "other" }));
    });
    expect(result.current).toBe(false);
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "om3.releaseCheck" }));
    });
    expect(result.current).toBe(true);
  });

  test("turned off, forgets the release told before", () => {
    localStorage.setItem("appVersion", "1.0.0");
    localStorage.setItem("appVersionTime", "1");
    setReleaseCheck(true);
    expect(releaseCheckEnabled()).toBe(true);
    setReleaseCheck(false);
    expect(releaseCheckEnabled()).toBe(false);
    expect(localStorage.getItem("appVersion")).toBeNull();
    expect(localStorage.getItem("appVersionTime")).toBeNull();
  });
});
