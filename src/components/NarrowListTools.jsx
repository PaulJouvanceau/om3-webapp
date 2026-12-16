import {useTranslation} from "react-i18next";

/**
 * The place of the Select of the table of a list, in a narrow window (`Table`), out
 * of the choice of its columns: in the bar of its selection.
 */
export const SelectSlot = () => <span data-select-slot="" className="contents"/>;

/**
 * The tools of a list in a narrow window, as the lists of a phone lay them, on two
 * lines over the table: its filters, and what the page does besides, a new object
 * say, on one; its count, and the choice of its columns and the Select of its table,
 * on the next. Rows selected, that line a bar of the selection: how many, the actions
 * on them, and the Cancel of the table emptying it, held at the top of the page as it
 * scrolls (`data-list-tools`, index.css). No hint of how to select: the Select says it.
 * Wide, the page lays its tools as before.
 */
export function NarrowListTools({filters, actions = null, count, picker, selected, selectionActions, children = null}) {
    const {t} = useTranslation();
    return (
        <>
            {/* The filters opened under their button and the page's actions, across the line. */}
            <div data-list-line="" className="flex shrink-0 flex-wrap items-center gap-2 [&>[data-filter-toolbar]]:order-last [&>[data-filter-toolbar]]:basis-full">
                {filters}
                {/* What the page does besides, not while rows are selected: the bar is theirs. */}
                {actions !== null && selected === 0 && <div className="ml-auto flex items-center gap-2">{actions}</div>}
            </div>
            {children}
            <div data-list-tools="" data-selecting={selected > 0 ? "" : undefined} className="shrink-0">
                {selected > 0 ? (
                    <div data-selection-bar="" className="flex items-center gap-2 rounded-(--radius-panel) border border-accent bg-surface-raised px-2 py-1.5">
                        <span className="font-medium whitespace-nowrap tabular-nums">{t("common.selected", {count: selected})}</span>
                        <span className="ml-auto flex items-center gap-2">
                            {selectionActions}
                            <SelectSlot/>
                        </span>
                    </div>
                ) : (
                    // The count on a line of its own when the buttons need it, not broken.
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="whitespace-nowrap">{count}</span>
                        <span className="ml-auto flex items-center gap-2">{picker}</span>
                    </div>
                )}
            </div>
        </>
    );
}
