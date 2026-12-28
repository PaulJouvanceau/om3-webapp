/*
 * The rows of a list ticked one by one, or a range at once: a tick with Shift held
 * gives every row between it and the row ticked before (the anchor), in the order the
 * list shows them, sorted and filtered as it is, the state the anchor got. The anchor
 * stays where the range started: another Shift-click redoes the range from it, over
 * the selection as it was when the anchor was ticked, as in a file manager; of that
 * selection, the rows still selected alone, a row a filter hid or a Clear dropped since
 * left out; and the rows ticked since by other means (a namespace line, the box of the
 * header) kept, the selection they made the user's.
 */

/**
 * The row a range starts from: its key, the state it got, the selection then; `last`,
 * the selection a tick of it made last, what tells the rows ticked since by other means.
 */
export interface RangeAnchor<K> {
  key: K;
  checked: boolean;
  base: K[];
  last?: K[];
}

/** Whether a change of a checkbox was made with Shift held: the click it comes from, mouse or Space. */
export const withShift = (event: { nativeEvent?: { shiftKey?: boolean } } | undefined): boolean =>
  event?.nativeEvent?.shiftKey === true;

/**
 * The selection once `key` is ticked (`checked`) or unticked: with `shift` and an
 * anchor the list still shows, every row from the anchor to `key` takes the anchor's
 * state, over the selection of the anchor's time; else `key` alone, the new anchor.
 */
export function rangeSelect<K>(
  order: K[],
  selected: K[],
  anchor: RangeAnchor<K> | null,
  key: K,
  checked: boolean,
  shift: boolean,
): { selected: K[]; anchor: RangeAnchor<K> } {
  const from = anchor === null ? -1 : order.indexOf(anchor.key);
  const to = order.indexOf(key);
  if (!shift || anchor === null || from === -1 || to === -1) {
    const rest = selected.filter((k) => k !== key);
    const next = checked ? [...rest, key] : rest;
    return { selected: next, anchor: { key, checked, base: next, last: next } };
  }
  const range = order.slice(Math.min(from, to), Math.max(from, to) + 1);
  const inRange = new Set(range);
  // Of the selection of the anchor's time, those still selected: one gone since, hidden
  // by a filter or cleared, not brought back, nor acted on unseen.
  const still = new Set(selected);
  const kept = anchor.base.filter((k) => !inRange.has(k) && still.has(k));
  // Those ticked since the last tick of the anchor by other means, a namespace line or
  // the box of the header: kept, out of the range, not dropped for the anchor's time.
  const last = new Set(anchor.last ?? anchor.base);
  const keptSet = new Set(kept);
  const added = selected.filter((k) => !last.has(k) && !inRange.has(k) && !keptSet.has(k));
  const rest = [...kept, ...added];
  const next = anchor.checked ? [...rest, ...range] : rest;
  // Those ticked since, of the selection of the anchor's time from now on: kept by the
  // next ranges from it too.
  return { selected: next, anchor: { ...anchor, base: [...anchor.base, ...added], last: next } };
}
