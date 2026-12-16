import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {useLocation, useNavigate} from "react-router-dom";
import {useTranslation} from "react-i18next";
import {Button} from "../ui/components/Button";
import {LIST_RAIL_QUERY} from "../ui/components/Table";
import {useMediaQuery} from "../ui/lib/media";
import {CloseIcon} from "../ui/icons";
import {facetCounts, toggled} from "../app/facets";
import {filtersOf, fullTextMatch, sameFilters, withFilters} from "../app/list-search";
import {FilterRail, FilterToolbar} from "./FilterRail";

/*
 * The filters of a list of the menu, one way on each: a facet each of the values its
 * rows have, counted under the other filters, and the words searched over all a row
 * shows. Kept in the address, as on the other lists. Wide, a rail beside the table;
 * narrower, a toolbar over it (ListFilters).
 */

/** How long the filters stay unchanged before the address says them: a word typed writes no address a letter. */
const ADDRESS_DELAY_MS = 300;

/**
 * The filters of `items`: `facets`, each its `key` in the address, its `label`, the
 * values of a row (`valuesOf`), their words (`text`) and, of closed values, their order
 * (`values`); `words(item)`, all a row shows, the words searched found in any of them.
 * Returns the rows kept, the facets of the rail and of the toolbar, the words searched,
 * whether any filter is on, and a tool clearing them all.
 */
export function useListFilters(items, facets, words) {
    const {t} = useTranslation();
    const location = useLocation();
    const navigate = useNavigate();
    const keys = facets.map((facet) => facet.key);
    const keysOf = keys.join(",");
    // The facets and the words of a row as last given: the effects follow the filters, not each render.
    const defs = useRef(facets);
    defs.current = facets;
    const wordsOf = useRef(words);
    wordsOf.current = words;

    const [filters, setFilters] = useState(() => filtersOf(location.search, keys));

    // The address changed (a link, Back): its filters.
    useEffect(() => {
        const ks = keysOf.split(",").filter(Boolean);
        const fromAddress = filtersOf(location.search, ks);
        setFilters((prev) => (sameFilters(prev, fromAddress, ks) ? prev : fromAddress));
    }, [location.search, keysOf]);

    // The filters written to the address once they rest, its other parameters kept.
    useEffect(() => {
        const ks = keysOf.split(",").filter(Boolean);
        const timer = setTimeout(() => {
            if (sameFilters(filtersOf(location.search, ks), filters, ks)) return;
            const query = withFilters(location.search, filters, ks);
            navigate(`${location.pathname}${query ? `?${query}` : ""}`, {replace: true});
        }, ADDRESS_DELAY_MS);
        return () => clearTimeout(timer);
    }, [filters, keysOf, navigate, location.pathname, location.search]);

    const search = filters.search;
    const match = useCallback((item) => fullTextMatch(search, wordsOf.current(item)), [search]);
    const counts = useMemo(() => facetCounts(items, {
        match,
        facets: Object.fromEntries(defs.current.map((f) => [f.key, {selected: filters.chosen[f.key], valuesOf: f.valuesOf}])),
    }), [items, match, filters.chosen]);
    const rows = useMemo(() => items.filter((item) => match(item) && defs.current.every((f) => {
        const chosen = filters.chosen[f.key];
        return chosen.length === 0 || f.valuesOf(item).some((value) => chosen.includes(value));
    })), [items, match, filters.chosen]);

    const filtered = search.trim() !== "" || keys.some((key) => filters.chosen[key].length > 0);
    const clear = useCallback(() => setFilters((prev) => ({
        search: "",
        chosen: Object.fromEntries(Object.keys(prev.chosen).map((key) => [key, []])),
    })), []);

    // Each facet, its values those of the rows, in their order or by name, and those
    // chosen no row has (from a link), for them to be seen and cleared.
    const shownFacets = facets.map((facet) => {
        const present = [...new Set(items.flatMap(facet.valuesOf))];
        const values = facet.values ? facet.values.filter((v) => present.includes(v)) : present.sort((a, b) => a.localeCompare(b));
        const chosen = filters.chosen[facet.key];
        return {
            label: facet.label,
            options: [...values, ...chosen.filter((v) => !values.includes(v))].map((value) => ({value, text: facet.text ? facet.text(value) : value})),
            selected: chosen,
            counts: counts[facet.key],
            onToggle: (value) => setFilters((prev) => ({...prev, chosen: {...prev.chosen, [facet.key]: toggled(prev.chosen[facet.key], value)}})),
            onClear: () => setFilters((prev) => ({...prev, chosen: {...prev.chosen, [facet.key]: []}})),
        };
    });

    const clearAll = filtered ? (
        <Button size="sm" icon={<CloseIcon className="h-3.5 w-3.5"/>} onClick={clear} data-clear-all="">
            {t("listFilters.clearAll")}
        </Button>
    ) : null;

    return {
        rows,
        facets: shownFacets,
        search,
        onSearch: (event) => setFilters((prev) => ({...prev, search: event.target.value})),
        filtered,
        clear,
        clearAll,
    };
}

/**
 * A list and its filters (`filters`, of useListFilters): wide, the rail beside the
 * table, the clear of them all at its head; narrower, the toolbar over it, folded on a
 * phone. `children`, the list; wide, `className` the row of the list and its rail,
 * `listClassName` the list's side, for a table scrolling within the page.
 */
export function ListFilters({filters, className = "flex gap-6", listClassName = "min-w-0 flex-1 space-y-3", children}) {
    const {t} = useTranslation();
    const hasRail = useMediaQuery(LIST_RAIL_QUERY);
    const common = {
        facets: filters.facets,
        search: filters.search,
        onSearch: filters.onSearch,
        searchLabel: t("common.search"),
    };
    if (hasRail) {
        return (
            <div className={className}>
                <div className={listClassName}>{children}</div>
                <FilterRail label={t("objects.filters.rail")} head={filters.clearAll ?? undefined} {...common}/>
            </div>
        );
    }
    return (
        <>
            <div className="flex flex-wrap items-center gap-3">
                <FilterToolbar {...common}>{filters.clearAll}</FilterToolbar>
            </div>
            {children}
        </>
    );
}
