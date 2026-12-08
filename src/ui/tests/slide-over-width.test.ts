import { afterEach, describe, expect, test, vi } from "vitest";
import { MIN_WIDTH, contentFloor, setPanelWidth, widthToFit } from "../components/slide-over-width";

/** An element whose content is `scroll` pixels wide in a box of `client`. */
function sized(element: HTMLElement, scroll: number, client: number): HTMLElement {
  Object.defineProperty(element, "scrollWidth", { configurable: true, get: () => scroll });
  Object.defineProperty(element, "clientWidth", { configurable: true, get: () => client });
  return element;
}

/** A panel `width` wide holding one part, and in it an area scrolling sideways. */
function panelWith({ width, part, scroller }: { width: number; part: [number, number]; scroller?: [number, number] }) {
  const panel = document.createElement("div");
  panel.getBoundingClientRect = () => ({ width }) as DOMRect;
  const child = sized(document.createElement("div"), ...part);
  panel.append(child);
  let area: HTMLElement | undefined;
  if (scroller) {
    area = sized(document.createElement("pre"), ...scroller);
    area.style.overflowX = "auto";
    child.append(area);
  }
  document.body.append(panel);
  return { panel, area };
}

describe("the width a panel's content asks for", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
    // jsdom has no checkVisibility: defined by the tests that need it.
    delete (HTMLElement.prototype as { checkVisibility?: unknown }).checkVisibility;
  });

  test("a part sticking out widens the panel by what it lacks, a pixel more", () => {
    const { panel } = panelWith({ width: 576, part: [700, 576] });
    expect(widthToFit(panel)).toBe(701);
  });

  test("none when everything fits, or when what sticks out would not fit even in the widest panel", () => {
    expect(widthToFit(panelWith({ width: 576, part: [576, 576] }).panel)).toBeNull();
    // The window of jsdom is 1024 wide: no panel wider than 1024 - 192.
    expect(widthToFit(panelWith({ width: 576, part: [2000, 576] }).panel)).toBeNull();
  });

  test("an area scrolling sideways counts while on display, not when hidden nor scrolling by design", () => {
    const visible = vi.fn(() => true);
    (HTMLElement.prototype as { checkVisibility?: () => boolean }).checkVisibility = visible;
    const { panel, area } = panelWith({ width: 576, part: [576, 576], scroller: [676, 576] });
    expect(widthToFit(panel)).toBe(677);

    visible.mockReturnValue(false);
    expect(widthToFit(panel)).toBeNull();

    visible.mockReturnValue(true);
    area?.parentElement?.setAttribute("data-panel-fit", "scroll");
    expect(widthToFit(panel)).toBeNull();
  });

  test("the narrowest a panel gets: its minimum, plus what fitting parts would lack at it", () => {
    const { panel } = panelWith({ width: 576, part: [500, 576] });
    // Fits now; narrowed to the minimum, it is measured again: 400 wide in 320.
    const child = panel.firstElementChild as HTMLElement;
    let narrowed = false;
    Object.defineProperty(child, "scrollWidth", { configurable: true, get: () => (narrowed ? 400 : 500) });
    Object.defineProperty(child, "clientWidth", { configurable: true, get: () => (narrowed ? MIN_WIDTH : 576) });
    const style = panel.style;
    const setter = vi.spyOn(style, "maxWidth", "set");
    setter.mockImplementation((value: string) => {
      narrowed = value === `${String(MIN_WIDTH)}px`;
    });
    expect(contentFloor(panel)).toBe(MIN_WIDTH + 80);
  });
});

describe("the width kept for the panels", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  test("a storage that refuses the width: it holds until the page is reloaded", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage refused");
    });
    expect(() => setPanelWidth("default", 600)).not.toThrow();
    vi.restoreAllMocks();
    expect(localStorage.getItem("oc3.panel-width")).toBeNull();
    setPanelWidth("default", undefined);
  });

  test("widths stored read back at load, those unreadable or too narrow left out", async () => {
    const { renderHook } = await import("@testing-library/react");
    localStorage.setItem("oc3.panel-width", JSON.stringify({ default: 600, wide: 100, wider: "900" }));
    vi.resetModules();
    let fresh = await import("../components/slide-over-width");
    expect(renderHook(() => fresh.usePanelWidth("default")).result.current).toBe(600);
    expect(renderHook(() => fresh.usePanelWidth("wide")).result.current).toBeUndefined();
    expect(renderHook(() => fresh.usePanelWidth("wider")).result.current).toBeUndefined();

    localStorage.setItem("oc3.panel-width", "{broken");
    vi.resetModules();
    fresh = await import("../components/slide-over-width");
    expect(renderHook(() => fresh.usePanelWidth("default")).result.current).toBeUndefined();
  });
});
