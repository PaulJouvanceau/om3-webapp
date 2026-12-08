import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SlideOver } from "../components/SlideOver";
import { PanelSideContext } from "../components/panel-side";
import { DEFAULT_WIDTH, setPanelWidth } from "../components/slide-over-width";

/*
 * The panel against the left edge of the window, its edge moved from the keyboard,
 * and what its keys and pointer leave alone. jsdom has no layout: the widths the
 * panel reads are given here.
 */

type Capturing = HTMLElement & {
  setPointerCapture?: (id: number) => void;
  releasePointerCapture?: (id: number) => void;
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
});

afterEach(() => {
  for (const name of ["setPointerCapture", "releasePointerCapture"]) Reflect.deleteProperty(proto, name);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setPanelWidth("default", undefined);
  localStorage.clear();
});

/** The record zone of the panel, as wide as `width` for what it measures. */
function zoneOf(width: number): HTMLElement {
  const zone = screen.getByRole("dialog").firstElementChild as HTMLElement;
  zone.getBoundingClientRect = () => ({ width }) as DOMRect;
  return zone;
}

function Panel({ side = "right", open = true, rail }: { side?: "left" | "right"; open?: boolean; rail?: React.ReactNode }) {
  return (
    <PanelSideContext.Provider value={{ side }}>
      <SlideOver open={open} title="node-1" closeLabel="Close" onClose={() => {}} resizeLabel="Resize" rail={rail}>
        Body
      </SlideOver>
    </PanelSideContext.Provider>
  );
}

describe("SlideOver against the left edge", () => {
  test("slid away to the left, bordered on its right, its edge on its right", () => {
    const { rerender } = render(<Panel side="left" />);
    const panel = screen.getByRole("dialog");
    expect(panel).toHaveClass("left-0", "flex-row-reverse", "border-r", "translate-x-0");
    expect(screen.getByRole("separator", { name: "Resize" })).toHaveClass("right-0", "translate-x-1/2");
    rerender(<Panel side="left" open={false} />);
    expect(panel).toHaveClass("-translate-x-full");
  });

  test("its edge dragged: the record zone as wide as the pointer is far from the left, the rail apart", () => {
    render(<Panel side="left" rail={<div data-testid="rail">rail</div>} />);
    const rail = screen.getByTestId("rail").parentElement as HTMLElement;
    Object.defineProperty(rail, "offsetWidth", { configurable: true, get: () => 100 });
    const handle = screen.getByRole("separator", { name: "Resize" });
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 700 });
    expect(handle).toHaveAttribute("aria-valuenow", "600");
    fireEvent.pointerUp(handle, { pointerId: 1 });
  });

  test("from the keyboard: the arrow pointing away from the left edge widens, the other narrows", () => {
    render(<Panel side="left" />);
    zoneOf(600);
    const handle = screen.getByRole("separator", { name: "Resize" });
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(handle).toHaveAttribute("aria-valuenow", "632");
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(handle).toHaveAttribute("aria-valuenow", "568");
  });
});

describe("SlideOver, what its edge and keys leave alone", () => {
  test("on the right, the left arrow widens; another key moves nothing", () => {
    render(<Panel />);
    zoneOf(600);
    const handle = screen.getByRole("separator", { name: "Resize" });
    fireEvent.keyDown(handle, { key: "ArrowUp" });
    fireEvent.keyDown(handle, { key: "a" });
    expect(handle).toHaveAttribute("aria-valuenow", String(DEFAULT_WIDTH.default));
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(handle).toHaveAttribute("aria-valuenow", "632");
  });

  test("a pointer released on the edge it never took: no width kept", () => {
    render(<Panel />);
    const handle = screen.getByRole("separator", { name: "Resize" });
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(proto.releasePointerCapture).not.toHaveBeenCalled();
    expect(localStorage.getItem("oc3.panel-width")).toBeNull();
  });

  test("the arrows down and up from a panel listing no row: the focus stays on the panel", () => {
    render(<Panel />);
    const panel = screen.getByRole("dialog");
    panel.focus();
    fireEvent.keyDown(panel, { key: "ArrowDown" });
    expect(panel).toHaveFocus();
  });

  test("a press on the document itself, no element under it: the panel stays open", () => {
    const onClose = vi.fn();
    render(
      <SlideOver open title="node-1" closeLabel="Close" onClose={onClose}>
        Body
      </SlideOver>,
    );
    fireEvent.pointerDown(document);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
