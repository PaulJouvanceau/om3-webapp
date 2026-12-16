/*
 * The filters of a list kept in the address, and the words searched over all it shows:
 * a link names the rows it keeps, Back finds them again. The parameters of the panel
 * (`sel`, `tab`, `peek`…) and those of other lists left as they are.
 */

/** The parameter of the words searched. */
export const SEARCH_KEY = "q";

/**
 * Whether a row shows every word searched, in any of its values, in any order, any
 * case: "tank zfs" keeps the zfs pool named tank. No words, every row.
 */
export function fullTextMatch(query, values) {
    const words = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return true;
    const text = values.flat(Infinity).filter((v) => v !== undefined && v !== null && v !== "").map((v) => String(v).toLowerCase()).join("\n");
    return words.every((word) => text.includes(word));
}

/** The filters an address holds, for the facets `keys`: the values chosen of each, and the words searched. */
export function filtersOf(search, keys) {
    const params = new URLSearchParams(search);
    return {
        search: params.get(SEARCH_KEY) ?? "",
        chosen: Object.fromEntries(keys.map((key) => [key, (params.get(key) ?? "").split(",").filter(Boolean)])),
    };
}

/** Whether two filters keep the same rows. */
export const sameFilters = (a, b, keys) => a.search === b.search
    && keys.every((key) => a.chosen[key].length === b.chosen[key].length && a.chosen[key].every((v, i) => v === b.chosen[key][i]));

/** The address with the filters written in it, its other parameters kept; none written for a filter not set. */
export function withFilters(search, filters, keys) {
    const params = new URLSearchParams(search);
    [...keys, SEARCH_KEY].forEach((key) => params.delete(key));
    for (const key of keys) if (filters.chosen[key].length > 0) params.set(key, filters.chosen[key].join(","));
    if (filters.search.trim()) params.set(SEARCH_KEY, filters.search);
    return params.toString();
}

/** Where a record of the infrastructure is defined: an object of its own, or a section of a configuration. */
export const DEFINED_IN = ["object", "cluster", "sec"];

/** Where a record is defined, by the path of its object; none, the cluster configuration, or the sec `sec`. */
export const definedIn = (path, sec) => (path ? "object" : sec ? "sec" : "cluster");
