import { afterEach, describe, expect, test, vi } from "vitest";
import { leaveWidth, takeOverWidth } from "../components/slide-over-resize";

/** A panel of `width` pixels, whose animations are recorded. */
function panel(width: number) {
  const element = document.createElement("div");
  element.getBoundingClientRect = () => ({ width }) as DOMRect;
  const animate = vi.fn();
  element.animate = animate;
  return { element, animate };
}

function reducedMotion(matches: boolean) {
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches }));
}

describe("the width handed over from a panel to the next", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test("a panel mounted right after another closed eases from its width to its own", () => {
    reducedMotion(false);
    leaveWidth(panel(768).element);
    const next = panel(576);
    takeOverWidth(next.element);
    expect(next.animate).toHaveBeenCalledWith([{ maxWidth: "768px" }, { maxWidth: "576px" }], {
      duration: 220,
      easing: "ease-out",
    });
    // Handed over once: a third panel opened next does not ease.
    const third = panel(896);
    takeOverWidth(third.element);
    expect(third.animate).not.toHaveBeenCalled();
  });

  test("a panel of the same width, a panel opened long after, or reduced motion: nothing moves", () => {
    reducedMotion(false);
    leaveWidth(panel(576).element);
    const same = panel(576.4);
    takeOverWidth(same.element);
    expect(same.animate).not.toHaveBeenCalled();

    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    leaveWidth(panel(768).element);
    now.mockReturnValue(1200);
    const late = panel(576);
    takeOverWidth(late.element);
    expect(late.animate).not.toHaveBeenCalled();
    now.mockRestore();

    reducedMotion(true);
    leaveWidth(panel(768).element);
    const still = panel(576);
    takeOverWidth(still.element);
    expect(still.animate).not.toHaveBeenCalled();
  });

  test("a panel that closes without a width leaves none", () => {
    reducedMotion(false);
    leaveWidth(panel(0).element);
    const next = panel(576);
    takeOverWidth(next.element);
    expect(next.animate).not.toHaveBeenCalled();
  });
});
