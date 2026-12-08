import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { SlideOver } from "../components/SlideOver";
import { DEFAULT_WIDTH, setPanelWidth } from "../components/slide-over-width";

/*
 * The edge of the panel dragged with the pointer, and the panel widening by itself
 * for a content that does not fit. jsdom has no layout: the widths the panel reads
 * are given here.
 */

type Capturing = HTMLElement & {
  setPointerCapture?: (id: number) => void;
  releasePointerCapture?: (id: number) => void;
  checkVisibility?: () => boolean;
};
const proto = HTMLElement.prototype as Capturing;

/** jsdom has no PointerEvent: a mouse event carrying its pointer id. */
class PointerEventStub extends MouseEvent {
  pointerId: number;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 0;
  }
}

beforeEach(() => {
  vi.stubGlobal("PointerEvent", PointerEventStub);
  proto.setPointerCapture = vi.fn();
  proto.releasePointerCapture = vi.fn();
  proto.checkVisibility = () => true;
});

afterEach(() => {
  // jsdom has none of them: removed again, as they were.
  for (const name of ["setPointerCapture", "releasePointerCapture", "checkVisibility"]) Reflect.deleteProperty(proto, name);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setPanelWidth("default", undefined);
  localStorage.clear();
});

function Panel({ children }: { children?: React.ReactNode }) {
  return (
    <SlideOver open title="node-1" closeLabel="Close" onClose={() => {}} resizeLabel="Resize">
      {children ?? "Body"}
    </SlideOver>
  );
}

describe("SlideOver, resized", () => {
  test("its edge dragged: the panel follows the pointer, the width kept once released", () => {
    render(<Panel />);
    const handle = screen.getByRole("separator", { name: "Resize" });
    // Not dragging yet: a move changes nothing.
    fireEvent.pointerMove(handle, { clientX: 400 });
    expect(handle).toHaveAttribute("aria-valuenow", String(DEFAULT_WIDTH.default));
    // Another button than the main one does not take the edge.
    fireEvent.pointerDown(handle, { button: 2, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 400 });
    expect(handle).toHaveAttribute("aria-valuenow", String(DEFAULT_WIDTH.default));

    fireEvent.pointerDown(handle, { button: 0, pointerId: 1 });
    expect(proto.setPointerCapture).toHaveBeenCalledWith(1);
    // The window of jsdom is 1024 wide: the panel on the right reaches 1024 - 424.
    fireEvent.pointerMove(handle, { clientX: 424 });
    expect(handle).toHaveAttribute("aria-valuenow", "600");
    expect(screen.getByRole("dialog")).toHaveStyle({ "--panel-width": "600px" });
    // Not kept while dragged.
    expect(localStorage.getItem("oc3.panel-width")).toBeNull();

    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(proto.releasePointerCapture).toHaveBeenCalledWith(1);
    expect(localStorage.getItem("oc3.panel-width")).toBe(JSON.stringify({ default: 600 }));
    // Released: the pointer moving on does not move the edge.
    fireEvent.pointerMove(handle, { clientX: 300 });
    expect(handle).toHaveAttribute("aria-valuenow", "600");
  });

  test("a plain click on the edge keeps no width", () => {
    render(<Panel />);
    const handle = screen.getByRole("separator", { name: "Resize" });
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(localStorage.getItem("oc3.panel-width")).toBeNull();
    expect(handle).toHaveAttribute("aria-valuenow", String(DEFAULT_WIDTH.default));
  });

  test("a double-click on the edge gives the default width back; a content that fits asks for no width", () => {
    vi.useFakeTimers();
    setPanelWidth("default", 700);
    render(<Panel />);
    const handle = screen.getByRole("separator", { name: "Resize" });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(handle).toHaveAttribute("aria-valuenow", "700");
    fireEvent.doubleClick(handle);
    expect(handle).toHaveAttribute("aria-valuenow", String(DEFAULT_WIDTH.default));
    expect(localStorage.getItem("oc3.panel-width")).toBeNull();
  });

  test("a content that does not fit widens the panel, not kept; the edge then taken from that width", async () => {
    vi.useFakeTimers();
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute("data-wide") ? 700 : 0;
    });
    const { rerender } = render(
      <Panel>
        <pre data-wide="" style={{ overflowX: "auto" }}>
          a long line
        </pre>
      </Panel>,
    );
    const handle = screen.getByRole("separator", { name: "Resize" });
    expect(handle).toHaveAttribute("aria-valuenow", String(DEFAULT_WIDTH.default));
    act(() => {
      vi.advanceTimersByTime(300);
    });
    // What the line lacks, a pixel more: the zone measures 0 in jsdom.
    expect(handle).toHaveAttribute("aria-valuenow", "701");
    expect(localStorage.getItem("oc3.panel-width")).toBeNull();

    // More content, measured again: the width asked for already, the panel stays.
    rerender(
      <Panel>
        <pre data-wide="" style={{ overflowX: "auto" }}>
          a long line
        </pre>
        <p>more</p>
      </Panel>,
    );
    // The change seen by the panel's observer, a microtask later.
    await act(async () => {
      await Promise.resolve();
    });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(handle).toHaveAttribute("aria-valuenow", "701");

    // Taken in hand: the width asked for becomes the one chosen, the edge moving from it.
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1 });
    expect(handle).toHaveAttribute("aria-valuenow", "701");
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(localStorage.getItem("oc3.panel-width")).toBe(JSON.stringify({ default: 701 }));
  });
});
