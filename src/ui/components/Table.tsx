import type {
  HTMLAttributes,
  Ref,
  KeyboardEvent,
  ReactNode,
  TdHTMLAttributes,
  ThHTMLAttributes,
} from "react";
import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { cn } from "../cn";
import { NARROW_QUERY, useMediaQuery } from "../lib/media";
import { Button } from "./Button";
import { CARDS, CARDS_ALWAYS, CHECKBOXES_HIDDEN, labelCells, rowCheckboxes, selectSlotOf, useTableCards } from "./table-cards";

/**
 * The list table of oc3 (`CollectorList`): a raised panel with a line border,
 * 13px text, header in muted ink, rows split by a line and darkened on hover.
 * Rows are 30px high (`h-[1.875rem]`), as in the views still on MUI.
 *
 * `sticky` keeps the header in view: the wrapper then scrolls both ways, so it must
 * be given a bounded height by its page (`min-h-0 flex-1` in a flex column filling
 * the view, or a `max-h-*`). Without one it grows with its rows and nothing scrolls
 * in it.
 *
 * `aria-label` names the table itself, not its wrapper.
 *
 * `cards` stacks its rows as cards in a narrow window, each value after the title
 * of its column (`table-cards`); by default, as its place says: on in a record panel.
 * "always" stacks them whatever the window: for a view choosing its layout by its
 * room (`useFitLevel`), its last one cards. A table whose layout carries
 * meaning, as a status board, keeps its columns.
 *
 * Its rows checked by a checkbox alone in their first cell, a narrow window has no
 * width for their column: hidden there, a Select button shows them, then Cancel
 * unchecks them all and hides them again, as the lists of a phone do. Shown while
 * one is checked, a selection never out of sight. The button beside the choice of
 * the columns of the list (`data-select-slot`, useColumnChoice), the nearest in its
 * page or its panel; a list choosing none, above its rows.
 */
export function Table({
  sticky = false,
  className,
  tableClassName,
  cards: cardsProp,
  "aria-label": label,
  ref,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  /** The scrolling container, for views that load more rows on scroll. */
  ref?: Ref<HTMLDivElement>;
  sticky?: boolean;
  tableClassName?: string;
  cards?: boolean | "always";
  children: ReactNode;
}) {
  const cardsInPlace = useTableCards();
  const mode = cardsProp ?? cardsInPlace;
  const table = useRef<HTMLTableElement>(null);
  const cards = mode !== false;
  const { t } = useTranslation();
  const narrow = useMediaQuery(NARROW_QUERY);
  // Whether its rows have checkboxes, and one is checked: read after each render of
  // the page, whose state checks them, and on a click of one.
  const [boxes, setBoxes] = useState({ any: false, checked: false });
  const [selecting, setSelecting] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- after every render, on purpose: the state set only when it changed.
  useLayoutEffect(() => {
    const element = table.current;
    if (element === null) return;
    const all = rowCheckboxes(element);
    const next = { any: all.length > 0, checked: all.some((box) => box.checked) };
    setBoxes((prev) => (prev.any === next.any && prev.checked === next.checked ? prev : next));
    const found = selectSlotOf(element);
    setSlot((prev) => (prev === found ? prev : found));
  });
  const onChange = () => {
    const element = table.current;
    if (element === null) return;
    const checked = rowCheckboxes(element).some((box) => box.checked);
    setBoxes((prev) => (prev.checked === checked ? prev : { ...prev, checked }));
  };
  const selectable = narrow && boxes.any;
  const hidden = selectable && !selecting && !boxes.checked;
  // Cancel: every row unchecked, as by a click, the page's selection emptied, then hidden.
  const cancel = () => {
    const element = table.current;
    if (element !== null) for (const box of rowCheckboxes(element)) if (box.checked && !box.disabled) box.click();
    setSelecting(false);
  };
  // The cells named after their columns, as the rows come and go.
  useLayoutEffect(() => {
    const element = table.current;
    if (!cards || element === null) return;
    labelCells(element);
    const observer = new MutationObserver(() => {
      labelCells(element);
    });
    observer.observe(element, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
    };
  }, [cards]);
  return (
    <div
      ref={ref}
      // The scroller of the rows, where those drawn on demand watch the end near (`MoreRows`).
      data-table-scroll=""
      className={cn(
        "rounded-(--radius-panel) border border-line bg-surface-raised",
        sticky ? "overflow-auto" : "overflow-x-auto",
        className,
      )}
      {...props}
    >
      {selectable && (() => {
        const button = hidden ? (
          <Button size="sm" data-select-mode="" onClick={() => { setSelecting(true); }}>
            {t("ui.table.select")}
          </Button>
        ) : (
          <Button size="sm" data-select-mode="" onClick={cancel}>
            {t("common.cancel")}
          </Button>
        );
        return slot !== null
          ? createPortal(button, slot)
          : <div className="flex items-center justify-end border-b border-line px-2 py-1.5">{button}</div>;
      })()}
      <table
        ref={table}
        onChange={onChange}
        aria-label={label}
        data-sticky={sticky ? "" : undefined}
        data-cards={cards ? "" : undefined}
        className={cn(
          "w-full border-collapse text-data",
          sticky && "[&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:z-10 [&_thead_th]:bg-surface-raised",
          cards && (mode === "always" ? CARDS_ALWAYS : CARDS),
          hidden && CHECKBOXES_HIDDEN,
          tableClassName,
        )}
      >
        {children}
      </table>
    </div>
  );
}

/**
 * The root of a page of a list whose rows scroll in their table (`sticky`), its
 * tools above held in view. On a small screen, a phone upright or on its side, those
 * tools and the intro of the page left only a few rows to see: there, the rows run
 * in the page, which scrolls as one, and the tools marked `data-list-tools` stay at
 * its top while rows are selected, their actions at hand (index.css).
 */
export const LIST_PAGE = "list-page";

/**
 * Gives the page of a list the heights its lines opening a group stick under
 * (`data-group-row`, index.css): of the header of its table (`--list-head`), and of
 * its tools (`--list-tools`), held at its top on a small screen. Measured again as
 * they change, or as the page does: its tools come and go with its width.
 */
export function useListOffsets(page: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const root = page.current;
    if (root === null || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(() => {
      measure();
    });
    const measure = () => {
      const head = root.querySelector("thead");
      const tools = root.querySelector<HTMLElement>("[data-list-tools]");
      root.style.setProperty("--list-head", `${head?.offsetHeight ?? 0}px`);
      root.style.setProperty("--list-tools", `${tools?.offsetHeight ?? 0}px`);
      if (head) observer.observe(head);
      if (tools) observer.observe(tools);
    };
    measure();
    observer.observe(root);
    return () => {
      observer.disconnect();
    };
  }, [page]);
}

/**
 * Wide enough for the tools of a list beside its table (`FilterRail`): its filters as
 * facets, its actions and pager at their head. The width the list page fits its table
 * from (2xl).
 */
export const LIST_RAIL_QUERY = "(min-width:1536px)";

/** Header row. */
export function HeaderRow({ className, ...props }: HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={cn("border-b border-line text-left text-ink-muted", className)} {...props} />;
}

/**
 * Every column is aligned left, its title as its values, whatever they hold: the
 * value starts under the name of its column in all the tables.
 */
const ALIGN = "text-left";

/** Header cell, `scope="col"`. */
export function HeaderCell({ className, ...props }: ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      scope="col"
      className={cn("h-[1.875rem] px-2 py-1 font-medium whitespace-nowrap", ALIGN, className)}
      {...props}
    />
  );
}

export type SortDirection = "asc" | "desc";

/**
 * Sortable header cell: the whole label is a button, the order shown by an arrow
 * and announced by `aria-sort`, as in oc3. The arrow hangs past the end of the
 * label, so that sorting on a column does not move its title.
 */
export function SortHeaderCell({
  label,
  active,
  direction,
  onSort,
  className,
  ref,
}: {
  label: ReactNode;
  active: boolean;
  direction: SortDirection;
  onSort: () => void;
  className?: string;
  ref?: Ref<HTMLTableCellElement>;
}) {
  return (
    <th
      ref={ref}
      scope="col"
      aria-sort={active ? (direction === "asc" ? "ascending" : "descending") : "none"}
      className={cn("h-[1.875rem] p-0", ALIGN, className)}
    >
      <button
        type="button"
        onClick={onSort}
        className={cn(
          // The padding of the body cells: the title starts where the values do.
          "w-full px-2 py-1 font-medium whitespace-nowrap hover:text-ink",
          ALIGN,
          active && "text-ink",
        )}
      >
        <span className="relative">
          {label}
          {active && (
            <span aria-hidden="true" className="absolute top-0 left-full pl-1">
              {direction === "asc" ? "▲" : "▼"}
            </span>
          )}
        </span>
      </button>
    </th>
  );
}

/**
 * How wide the values of the column of the header cell `th` are, at the widest: what a
 * cell holds and its padding, of the rows of values alone (as many cells as the header
 * row; not a line across the table, no item found, the list emptied a moment). Not the
 * width of the column: a table as wide as its page hands its room to spare to every
 * column, a node column held at 149px for values of 68.
 */
function valuesWidth(th: HTMLTableCellElement): number {
  const header = th.parentElement as HTMLTableRowElement | null;
  const table = th.closest("table");
  if (header === null || table === null) return 0;
  const cells = header.cells.length;
  let widest = 0;
  for (const body of Array.from(table.tBodies)) {
    for (const row of Array.from(body.rows)) {
      if (row.cells.length !== cells) continue;
      const cell = row.cells[th.cellIndex];
      let content = 0;
      for (const child of Array.from(cell.children)) content = Math.max(content, child.getBoundingClientRect().width);
      if (content === 0) continue;
      const style = getComputedStyle(cell);
      widest = Math.max(widest, content + (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0));
    }
  }
  return widest;
}

/**
 * The ref of a header cell whose column grows with its values and never shrinks back:
 * the widest its values have been its least, until `resetKey` changes (another list,
 * other columns, another layout). A column of a table is as wide as its widest value
 * now, so one whose values all change at once, the instances of a node restarting,
 * shrank and grew again, the columns beside it moving with it. Measured again as the
 * column changes width, a value wider among them.
 */
export function useStickyColumnWidth(resetKey: string): (element: HTMLTableCellElement | null) => (() => void) | undefined {
  // A new ref on a new key is what resets the widths: React cleans the old one up.
  return useCallback(
    (element: HTMLTableCellElement | null) => {
      if (element === null || typeof ResizeObserver !== "function") return undefined;
      let widest = 0;
      let frame = 0;
      const measure = () => {
        frame = 0;
        // Whole pixels: the column held at a fraction could wrap what fills it.
        const width = Math.ceil(valuesWidth(element));
        if (width <= widest) return;
        widest = width;
        element.style.minWidth = `${String(width)}px`;
      };
      // Once a frame, before it is painted, however many values changed.
      const schedule = () => {
        if (frame === 0) frame = requestAnimationFrame(measure);
      };
      // Its width changed (the page, the fonts), or its values: one wider within the room
      // the column had to spare did not change its width, and was not held otherwise.
      const resizes = new ResizeObserver(schedule);
      resizes.observe(element);
      const changes = new MutationObserver(schedule);
      const table = element.closest("table");
      if (table !== null) changes.observe(table, { childList: true, subtree: true, characterData: true });
      return () => {
        cancelAnimationFrame(frame);
        resizes.disconnect();
        changes.disconnect();
        element.style.minWidth = "";
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- resetKey renews the ref on purpose.
    [resetKey],
  );
}

/** Checks or unchecks the checkbox of `row`, as a click would: false when it has none to. */
export function toggleCheckbox(row: HTMLElement): boolean {
  const box = row.querySelector<HTMLInputElement>("input[type='checkbox']:not(:disabled)");
  if (box === null) return false;
  box.click();
  return true;
}

/** The next row of `row`'s table that opens something, by `key`: Up, Down, Home or End; null if none. */
function rowBy(row: HTMLElement, key: string): HTMLElement | null {
  // Of the whole table: its rows may be in several bodies, a group of rows each.
  const rows = [...(row.closest("table")?.querySelectorAll<HTMLElement>(":scope > tbody > tr[tabindex='0']") ?? [])];
  const at = rows.indexOf(row);
  switch (key) {
    case "ArrowDown":
      return rows[at + 1] ?? null;
    case "ArrowUp":
      return at > 0 ? (rows[at - 1] ?? null) : null;
    case "Home":
      return rows[0] ?? null;
    case "End":
      return rows[rows.length - 1] ?? null;
    default:
      return null;
  }
}

/**
 * Body row. With `onActivate` the row opens something, by click as by keyboard
 * (Enter; Space too when it has no checkbox): it takes the focus and the pointer,
 * and a click on a control inside a cell must stop its propagation. Space checks or
 * unchecks the checkbox of the row, the one selecting it. Up and Down move the focus
 * to the row before or after, Home and End to the first or the last. `selected`
 * marks the row on display.
 */
export function Row({
  onActivate,
  selected = false,
  className,
  ...props
}: HTMLAttributes<HTMLTableRowElement> & { onActivate?: () => void; selected?: boolean }) {
  const interactive = onActivate !== undefined;
  return (
    <tr
      tabIndex={interactive ? 0 : undefined}
      onClick={interactive ? onActivate : undefined}
      onKeyDown={
        interactive
          ? (event: KeyboardEvent<HTMLTableRowElement>) => {
              if (event.target !== event.currentTarget) return;
              if (event.key === " " && toggleCheckbox(event.currentTarget)) {
                event.preventDefault();
                return;
              }
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onActivate();
                return;
              }
              if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
              // Handled, past the end too: the page does not scroll under the rows.
              event.preventDefault();
              rowBy(event.currentTarget, event.key)?.focus();
            }
          : undefined
      }
      aria-current={selected ? "true" : undefined}
      className={cn(
        // Hovered, a tint of the accent: never the grey of the bands heading a group of rows.
        "h-[1.875rem] border-b border-line last:border-b-0 hover:bg-row-hover",
        interactive &&
          "cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--focus-ring)",
        selected && "bg-accent-soft",
        className,
      )}
      {...props}
    />
  );
}

/**
 * Body cell, aligned left under its column title. `numeric` marks a number, set in
 * tabular digits so that the figures of a column line up. What the cell holds sits in
 * the middle of the line rather than on its baseline: an inline control (a checkbox,
 * a small button, a mark) would otherwise add the room of a descender under it and
 * make the row taller than the others.
 */
export function Cell({
  numeric = false,
  className,
  ...props
}: TdHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean }) {
  return (
    <td
      className={cn(
        "px-2 py-1 [&>*]:align-middle",
        ALIGN,
        numeric && "tabular-nums",
        className,
      )}
      data-numeric={numeric ? "" : undefined}
      {...props}
    />
  );
}

/** The single row of an empty table, or of a table that failed to load. */
export function EmptyRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-2 py-3 text-ink-muted">
        {children}
      </td>
    </tr>
  );
}
