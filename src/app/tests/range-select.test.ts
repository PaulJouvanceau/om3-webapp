import { describe, expect, test } from "vitest";
import { rangeSelect, withShift, type RangeAnchor } from "../range-select";

const ORDER = ["a", "b", "c", "d", "e"];

describe("rangeSelect", () => {
  test("a tick alone: that row, it the anchor with the selection then", () => {
    expect(rangeSelect(ORDER, [], null, "b", true, false)).toEqual({ selected: ["b"], anchor: { key: "b", checked: true, base: ["b"], last: ["b"] } });
    expect(rangeSelect(ORDER, ["b", "c"], null, "b", false, false).selected).toEqual(["c"]);
  });

  test("Shift: every row between the anchor and it, in the order shown, either way, the anchor's state", () => {
    const { anchor } = rangeSelect(ORDER, [], null, "b", true, false);
    expect(rangeSelect(ORDER, ["b"], anchor, "d", true, true).selected).toEqual(["b", "c", "d"]);
    const up = rangeSelect(ORDER, [], null, "d", true, false);
    expect(rangeSelect(ORDER, ["d"], up.anchor, "a", true, true).selected.sort()).toEqual(["a", "b", "c", "d"]);
  });

  test("the anchor unticked: the range unticked, the rows out of it kept", () => {
    const { selected, anchor } = rangeSelect(ORDER, ["a", "b", "c", "d", "e"], null, "b", false, false);
    expect(rangeSelect(ORDER, selected, anchor, "d", true, true).selected).toEqual(["a", "e"]);
  });

  test("the anchor kept: another Shift-click redoes the range from it, over the selection of its time", () => {
    const start = rangeSelect(ORDER, [], null, "b", true, false);
    const wide = rangeSelect(ORDER, start.selected, start.anchor, "e", true, true);
    expect(wide.selected).toEqual(["b", "c", "d", "e"]);
    expect(rangeSelect(ORDER, wide.selected, wide.anchor, "c", false, true).selected).toEqual(["b", "c"]);
  });

  test("a row of the anchor's time gone from the selection since, hidden or cleared: not brought back by a range", () => {
    // a, then b the anchor; a filtered out, the selection b alone; then a range from b.
    const a = rangeSelect(ORDER, [], null, "a", true, false);
    const b = rangeSelect(ORDER, a.selected, a.anchor, "b", true, false);
    expect(b.anchor.base).toEqual(["a", "b"]);
    const shown = ["b", "c", "d"];
    expect(rangeSelect(shown, ["b"], b.anchor, "d", true, true).selected).toEqual(["b", "c", "d"]);
    // Cleared, then a range: from the anchor alone, nothing of before.
    expect(rangeSelect(ORDER, [], b.anchor, "c", true, true).selected).toEqual(["b", "c"]);
    // Still selected, a row of the anchor's time out of the range kept, as before.
    expect(rangeSelect(ORDER, ["a", "b"], b.anchor, "c", true, true).selected).toEqual(["a", "b", "c"]);
  });

  test("rows ticked since by a namespace line: kept by a range, not unticked for the anchor's time", () => {
    const order = ["a1", "a2", "b1", "b2", "b3", "c1", "c2"];
    const b1 = rangeSelect(order, [], null, "b1", true, false);
    // Namespace c ticked by its line, not through rangeSelect.
    const withC = [...b1.selected, "c1", "c2"];
    const range = rangeSelect(order, withC, b1.anchor, "b3", true, true);
    expect([...range.selected].sort()).toEqual(["b1", "b2", "b3", "c1", "c2"]);
    // Redone from the same anchor, narrower: c still kept, the rows of the range of before not.
    expect([...rangeSelect(order, range.selected, range.anchor, "b2", true, true).selected].sort()).toEqual(["b1", "b2", "c1", "c2"]);
    // Ticked inside the range, by the line, then the range unticked from an unticked anchor: unticked with it.
    const off = rangeSelect(order, ["a1", "b1", "b2"], null, "b1", false, false);
    const offAll = [...off.selected, "b3"];
    expect([...rangeSelect(order, offAll, off.anchor, "b3", true, true).selected].sort()).toEqual(["a1"]);
  });

  test("every row ticked by the box of the header, then a range unticked: the rest of them kept", () => {
    const b = rangeSelect(ORDER, [], null, "b", false, false);
    const all = [...ORDER];
    expect(rangeSelect(ORDER, all, b.anchor, "d", true, true).selected).toEqual(["a", "e"]);
    // Every row unticked by the box, then a range from a ticked anchor: the range alone.
    const c = rangeSelect(ORDER, ["a", "e"], null, "c", true, false);
    expect(rangeSelect(ORDER, [], c.anchor, "d", true, true).selected).toEqual(["c", "d"]);
  });

  test("no anchor, or one the list no longer shows: the row alone", () => {
    expect(rangeSelect(ORDER, [], null, "c", true, true).selected).toEqual(["c"]);
    const gone: RangeAnchor<string> = { key: "z", checked: true, base: ["z"] };
    expect(rangeSelect(ORDER, ["z"], gone, "c", true, true).selected).toEqual(["z", "c"]);
  });

  test("Shift told by the click the change comes from", () => {
    expect(withShift({ nativeEvent: { shiftKey: true } })).toBe(true);
    expect(withShift({ nativeEvent: { shiftKey: false } })).toBe(false);
    expect(withShift(undefined)).toBe(false);
  });
});
