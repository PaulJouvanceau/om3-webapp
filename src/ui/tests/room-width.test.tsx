import { afterEach, describe, expect, test, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useRoomWidth } from "../lib/room-width";

/** An element of the given width, as drawn. */
const box = (width: number) => {
  const element = document.createElement("div");
  element.getBoundingClientRect = () => ({ width }) as DOMRect;
  return element;
};

describe("useRoomWidth", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("tells the width in steps of 8, again when it changes, and stops observing once unmounted", () => {
    let tell: () => void = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          tell = callback;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    const element = box(101);
    const { result, unmount } = renderHook(() => useRoomWidth());
    expect(result.current[1]).toBeUndefined();
    act(() => result.current[0](element));
    expect(result.current[1]).toBe(96);
    element.getBoundingClientRect = () => ({ width: 5 }) as DOMRect;
    act(() => tell());
    expect(result.current[1]).toBeUndefined();
    unmount();
    expect(disconnect).toHaveBeenCalled();
  });

  test("is unknown without a ResizeObserver", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    const { result } = renderHook(() => useRoomWidth());
    act(() => result.current[0](box(200)));
    expect(result.current[1]).toBeUndefined();
  });
});
