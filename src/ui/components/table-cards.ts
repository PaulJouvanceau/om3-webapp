import { createContext, useContext } from "react";

/**
 * Whether the tables below stack their rows as cards in a narrow window (`Table`):
 * on in the record panels, where a table of many columns has no room; off
 * elsewhere, by default.
 */
export const TableCardsContext = createContext(false);

export function useTableCards(): boolean {
  return useContext(TableCardsContext);
}

/**
 * The title of each column, by its index, from the last header row: a title spans
 * the columns of its cell. The sort arrows are not part of it.
 */
function columnLabels(table: HTMLTableElement): string[] {
  const head = table.tHead?.rows[table.tHead.rows.length - 1];
  const labels: string[] = [];
  for (const cell of head?.cells ?? []) {
    const text = (cell.textContent ?? "").replace(/[▲▼]/g, "").trim();
    for (let i = 0; i < cell.colSpan; i++) labels.push(text);
  }
  return labels;
}

/**
 * Names each body cell after its column (`data-label`), for the card of its row to
 * show it before the value. A cell across several columns, a group line, and a
 * cell of a column with no title are left without one.
 */
export function labelCells(table: HTMLTableElement): void {
  const labels = columnLabels(table);
  for (const body of table.tBodies) {
    for (const row of body.rows) {
      let index = 0;
      for (const cell of row.cells) {
        const label = cell.colSpan === 1 ? labels[index] : undefined;
        if (label) {
          if (cell.dataset.label !== label) cell.dataset.label = label;
        } else if (cell.dataset.label !== undefined) {
          delete cell.dataset.label;
        }
        index += cell.colSpan;
      }
    }
  }
}

/**
 * A table in a narrow window, its rows as cards: the header row hidden, a row a
 * block split from the next by its line, a cell a line of its own, the title of
 * its column before its value. An empty cell takes no line. A row's checkbox alone
 * in its first cell: in a column of its own down the left of its card, at the top,
 * beside the name of the row, its first line, the title of the card, the title of
 * its column left out; the lines of the card after the column, aligned.
 */
export const CARDS = [
  "max-md:block",
  "max-md:[&>thead]:hidden",
  "max-md:[&>tbody]:block",
  "max-md:[&>tbody>tr]:relative max-md:[&>tbody>tr]:block max-md:[&>tbody>tr]:h-auto max-md:[&>tbody>tr]:py-1.5",
  // The checkbox in a column of its own down the card.
  "max-md:[&>tbody>tr>td:first-child:has(>input[type=checkbox]:only-child)]:absolute max-md:[&>tbody>tr>td:first-child:has(>input[type=checkbox]:only-child)]:inset-y-0 max-md:[&>tbody>tr>td:first-child:has(>input[type=checkbox]:only-child)]:left-0 max-md:[&>tbody>tr>td:first-child:has(>input[type=checkbox]:only-child)]:w-8 max-md:[&>tbody>tr>td:first-child:has(>input[type=checkbox]:only-child)]:items-start! max-md:[&>tbody>tr>td:first-child:has(>input[type=checkbox]:only-child)]:justify-center max-md:[&>tbody>tr>td:first-child:has(>input[type=checkbox]:only-child)]:pt-2.5",
  "max-md:[&>tbody>tr:has(>td:first-child>input[type=checkbox]:only-child)]:pl-9",
  "max-md:[&>tbody>tr>*]:flex max-md:[&>tbody>tr>*]:flex-wrap max-md:[&>tbody>tr>*]:items-center max-md:[&>tbody>tr>*]:gap-x-2 max-md:[&>tbody>tr>*]:py-0.5 max-md:[&>tbody>tr>*]:whitespace-normal max-md:[&>tbody>tr>*]:break-words",
  "max-md:[&>tbody>tr>td:empty]:hidden",
  "max-md:[&>tbody>tr>[data-label]]:before:w-28 max-md:[&>tbody>tr>[data-label]]:before:shrink-0 max-md:[&>tbody>tr>[data-label]]:before:text-ink-muted max-md:[&>tbody>tr>[data-label]]:before:content-[attr(data-label)]",
  // The line after the checkbox, the name of the row: the title of the card, no title of its column.
  "max-md:[&>tbody>tr>td:first-child:has(>input[type=checkbox]:only-child)+*]:font-medium max-md:[&>tbody>tr>td:first-child:has(>input[type=checkbox]:only-child)+*]:before:hidden",
  // A usage's value as wide as it reads (UsageBar): its slot, made for a column whose
  // values line up on their right edge, left "64.1%" pushed right of the other values.
  "max-md:[&_[data-usage-value]]:w-auto max-md:[&_[data-usage-value]]:text-left",
].join(" ");

/**
 * The same cards whatever the window (`Table` `cards="always"`). Written out in full, as CARDS: Tailwind does not
 * see names built at runtime.
 */
export const CARDS_ALWAYS = [
  "block",
  "[&>thead]:hidden",
  "[&>tbody]:block",
  "[&>tbody>tr]:relative [&>tbody>tr]:block [&>tbody>tr]:h-auto [&>tbody>tr]:py-1.5",
  "[&>tbody>tr>td:first-child:has(>input[type=checkbox]:only-child)]:absolute [&>tbody>tr>td:first-child:has(>input[type=checkbox]:only-child)]:inset-y-0 [&>tbody>tr>td:first-child:has(>input[type=checkbox]:only-child)]:left-0 [&>tbody>tr>td:first-child:has(>input[type=checkbox]:only-child)]:w-8 [&>tbody>tr>td:first-child:has(>input[type=checkbox]:only-child)]:items-start! [&>tbody>tr>td:first-child:has(>input[type=checkbox]:only-child)]:justify-center [&>tbody>tr>td:first-child:has(>input[type=checkbox]:only-child)]:pt-2.5",
  "[&>tbody>tr:has(>td:first-child>input[type=checkbox]:only-child)]:pl-9",
  "[&>tbody>tr>*]:flex [&>tbody>tr>*]:flex-wrap [&>tbody>tr>*]:items-center [&>tbody>tr>*]:gap-x-2 [&>tbody>tr>*]:py-0.5 [&>tbody>tr>*]:whitespace-normal [&>tbody>tr>*]:break-words",
  "[&>tbody>tr>td:empty]:hidden",
  "[&>tbody>tr>[data-label]]:before:w-28 [&>tbody>tr>[data-label]]:before:shrink-0 [&>tbody>tr>[data-label]]:before:text-ink-muted [&>tbody>tr>[data-label]]:before:content-[attr(data-label)]",
  "[&>tbody>tr>td:first-child:has(>input[type=checkbox]:only-child)+*]:font-medium [&>tbody>tr>td:first-child:has(>input[type=checkbox]:only-child)+*]:before:hidden",
  "[&_[data-usage-value]]:w-auto [&_[data-usage-value]]:text-left",
].join(" ");

/** The checkboxes of the rows of `table`, each alone in the first cell of its row. */
export function rowCheckboxes(table: HTMLTableElement): HTMLInputElement[] {
  return [...table.querySelectorAll<HTMLInputElement>("tbody > tr > td:first-child > input[type=checkbox]:only-child")];
}

/**
 * The checkboxes of a table hidden, in a narrow window not selecting (`Table`): their
 * cells, of the header too, and the room a card kept for them. Its name still the
 * title of a card.
 */
export const CHECKBOXES_HIDDEN = [
  "max-md:[&_tr>:first-child:has(>input[type=checkbox]:only-child)]:hidden!",
  "max-md:[&>tbody>tr]:pl-0!",
].join(" ");

/**
 * The place of the Select of `table` (`Table`): beside the choice of the columns of
 * its list, the nearest to it, in its page or its panel, not past them. None, null.
 */
export function selectSlotOf(table: HTMLElement): HTMLElement | null {
  for (let el = table.parentElement; el !== null; el = el.parentElement) {
    const slot = el.querySelector<HTMLElement>("[data-select-slot]");
    if (slot !== null) return slot;
    if (el.matches("main, [role=dialog]")) return null;
  }
  return null;
}
