import {useEffect, useRef, useState} from "react";
import {useSearchParams} from "react-router-dom";

/** The values of the filter parameters of an address, as a string to tell them changed from. */
const filtersText = (params, keys) => keys.map((key) => `${key}=${params.get(key) ?? ""}`).join("&");

/** Whether two sets of filters keep the same values, key by key. */
const sameFilters = (a, b) => Object.keys({...a, ...b}).every((key) => (a[key] ?? []).join(",") === (b[key] ?? []).join(","));

/**
 * The filters of a list kept in the address, `?node=n1,n2&status=down`, the values
 * chosen of each of `keys`, none keeping every line. `read(params)` gives them from an
 * address, an older parameter of it read as its filter (`legacy`, those of before,
 * dropped once the filters are written).
 *
 * Read from the address first, then again each time its filters change (Back, a link,
 * the menu entry of the list): those of the page give way to them. Written back as the
 * page changes them, the other parameters kept (a panel open, say), in place of the
 * address of the moment: no entry of the history each. An address changed otherwise (a
 * row opened, a panel tab) leaves them alone, and the address the page wrote itself is
 * not read back over them.
 *
 * Returns `[chosen, setChosen]`, as `useState`.
 */
export function useAddressFilters(keys, read, legacy = []) {
    const [params, setParams] = useSearchParams();
    const [chosen, setChosen] = useState(() => read(params));
    const watched = [...keys, ...legacy];
    const text = filtersText(params, watched);
    // The filters of the address last read or written: an address of other ones is read.
    const seen = useRef(text);
    const readRef = useRef(read);
    readRef.current = read;

    useEffect(() => {
        if (text === seen.current) return;
        seen.current = text;
        const next = readRef.current(params);
        setChosen((prev) => (sameFilters(prev, next) ? prev : next));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [text]);

    // setParams changes with the address: not a dependency, or every address change
    // would write the filters of the page over it.
    const setRef = useRef(setParams);
    setRef.current = setParams;
    useEffect(() => {
        setRef.current((prev) => {
            const next = new URLSearchParams(prev);
            for (const key of keys) {
                if ((chosen[key] ?? []).length > 0) next.set(key, chosen[key].join(","));
                else next.delete(key);
            }
            for (const key of legacy) next.delete(key);
            seen.current = filtersText(next, watched);
            return next.toString() === prev.toString() ? prev : next;
        }, {replace: true});
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [chosen]);

    return [chosen, setChosen];
}
