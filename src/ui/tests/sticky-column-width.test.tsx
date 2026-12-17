import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { useStickyColumnWidth } from "../components/Table";

/*
 * A node column of the objects as wide as its values have been: its values all
 * shorter a while, the node restarting, it holds; wider, it grows. Measured by what
 * its cells hold, not by the column, which the table hands its room to spare.
 */

/** The resize observers made, for a test to say a column changed width. */
let observers: { callback: () => void; disconnected: boolean }[] = [];
/** The width of what each cell holds, by its `data-value`. */
const widths = new Map<string, number>();

beforeEach(() => {
  observers = [];
  widths.clear();
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      entry: { callback: () => void; disconnected: boolean };
      constructor(callback: () => void) {
        this.entry = { callback, disconnected: false };
        observers.push(this.entry);
      }
      observe() {
        this.entry.callback();
      }
      disconnect() {
        this.entry.disconnected = true;
      }
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    // The column itself as wide as the table hands it: never what is held.
    if (this.tagName === "TH") return { width: 400 } as DOMRect;
    return { width: widths.get(this.dataset.value ?? "") ?? 0 } as DOMRect;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A table of a row of values each of `rows` ([value of dev3n1, of dev3n2]), or a line across it alone. */
function Head({ resetKey, rows = [["a1", "a2"]] }: { resetKey: string; rows?: string[][] }) {
  const stick = useStickyColumnWidth(resetKey);
  return (
    <table>
      <thead>
        <tr>
          <th ref={stick}>dev3n1</th>
          <th ref={stick}>dev3n2</th>
        </tr>
      </thead>
      <tbody>
        {rows.length > 0 ? (
          rows.map(([one, two]) => (
            <tr key={one}>
              <td>
                <span data-value={one}>{one}</span>
              </td>
              <td>
                <span data-value={two}>{two}</span>
              </td>
            </tr>
          ))
        ) : (
          <tr>
            <td colSpan={2}>
              <span data-value="empty">No objects found</span>
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

/** The next frame drawn, the changes of the table told first (a microtask): what was measured held. */
const frame = async () => {
  await act(async () => {
    await Promise.resolve();
    vi.advanceTimersToNextFrame();
  });
};

const minWidth = (name: string) => screen.getByText(name).style.minWidth;

describe("useStickyColumnWidth", () => {
  test("held at the widest its values have been, not at the room the table hands it", async () => {
    widths.set("a1", 40);
    widths.set("b1", 68);
    widths.set("a2", 52.3);
    render(<Head resetKey="k" rows={[["a1", "a2"], ["b1", "a2"]]} />);
    await frame();
    // The widest value of each, whole pixels up; not the 400 of the column.
    expect(minWidth("dev3n1")).toBe("68px");
    expect(minWidth("dev3n2")).toBe("53px");
  });

  test("its values shorter a while, the node restarting: held; one wider, even within the room it had: grown", async () => {
    widths.set("a1", 68);
    widths.set("a2", 50);
    widths.set("r1", 30);
    widths.set("w1", 90);
    const { rerender } = render(<Head resetKey="k" />);
    await frame();
    expect(minWidth("dev3n1")).toBe("68px");
    // Shorter: no resize of the column, its values changed; held.
    rerender(<Head resetKey="k" rows={[["r1", "a2"]]} />);
    await frame();
    expect(minWidth("dev3n1")).toBe("68px");
    // Wider, the column not resized, the room it had to spare: held all the same.
    rerender(<Head resetKey="k" rows={[["w1", "a2"]]} />);
    await frame();
    expect(minWidth("dev3n1")).toBe("90px");
    rerender(<Head resetKey="k" />);
    await frame();
    expect(minWidth("dev3n1")).toBe("90px");
  });

  test("no row of values, the list emptied a while: nothing taken for their width", async () => {
    widths.set("a1", 40);
    widths.set("a2", 50);
    widths.set("empty", 900);
    const { rerender } = render(<Head resetKey="k" />);
    await frame();
    rerender(<Head resetKey="k" rows={[]} />);
    await frame();
    expect(minWidth("dev3n1")).toBe("40px");
    expect(minWidth("dev3n2")).toBe("50px");
  });

  test("another layout: the widths read anew, those held let go", async () => {
    widths.set("a1", 70);
    widths.set("a2", 50);
    const { rerender } = render(<Head resetKey="k" />);
    await frame();
    expect(minWidth("dev3n1")).toBe("70px");
    widths.set("a1", 30);
    rerender(<Head resetKey="other" />);
    await frame();
    expect(minWidth("dev3n1")).toBe("30px");
    expect(observers.filter((o) => o.disconnected)).toHaveLength(2);
  });

  test("no ResizeObserver: nothing held, nothing broken", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    render(<Head resetKey="k" />);
    expect(minWidth("dev3n1")).toBe("");
  });
});
