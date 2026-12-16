import {useEffect, useState} from "react";
import {URL_AUTH_WHOAMI} from "../config/apiPath.js";
import {authFetch} from "../services/auth-fetch.js";
import {onSessionEnd} from "../app/session-end.js";

/**
 * The grants of the user, as /auth/whoami says them ({"root": null, "admin":
 * ["ns1"], …}): read once per token, shared by every view asking, a view opened
 * after given them at once (`value`). Empty while read, or when it could not be.
 */
let cache = {token: null, read: null, value: undefined};

/**
 * The grants last read, and whose they are (whoOf): a token renewed, the same
 * user's, keeps them while its own are read, root's Add and Edit not gone at
 * each renewal. Another user's token, or one not read, none of them.
 */
let held = {who: null, grants: undefined};

/** The wait before the read of a view is tried again, doubled at each failure up to the last. */
export const RETRY_DELAYS = [1000, 2000, 5000, 10000, 30000];

/** Forgets what was read: for the tests, and at the end of a session. */
export const clearGrants = () => {
    cache = {token: null, read: null, value: undefined};
    held = {who: null, grants: undefined};
};

// Signed out: the grants of the user gone with the session.
onSessionEnd(clearGrants);

/** Whose a token is: its issuer and its subject; null, a token not read. */
const whoOf = (token) => {
    try {
        const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
        const {iss, sub} = JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, "=")));
        return typeof sub === "string" && sub !== "" ? `${iss ?? ""}/${sub}` : null;
    } catch {
        return null;
    }
};

/**
 * The grants of the token, null when they could not be read: a failure is not
 * kept, the next to ask reads them again. Kept, a 502 at load left root with no
 * Add nor Edit until the page was reloaded.
 */
function readGrants(token) {
    if (cache.token !== token || cache.read === null) {
        const read = authFetch(URL_AUTH_WHOAMI, {cache: "no-cache"})
            .then((response) => {
                if (!response.ok) throw new Error(`whoami: ${response.status}`);
                return response.json();
            })
            .then((whoami) => {
                const grants = whoami?.grant ?? {};
                if (cache.read === read) {
                    cache.value = grants;
                    held = {who: whoOf(token), grants};
                }
                return grants;
            })
            .catch(() => {
                if (cache.read === read) cache = {token: null, read: null, value: undefined};
                return null;
            });
        cache = {token, read, value: undefined};
    }
    return cache.read;
}

/** No grant: one object, the same from a render to the next. */
const NONE = Object.freeze({});

/**
 * The grants read for `token`, undefined while they are not; until they are,
 * those read last if of the same user, the token renewed.
 */
const readFor = (token) => {
    if (cache.token === token && cache.value !== undefined) return cache.value;
    const who = token ? whoOf(token) : null;
    return who !== null && held.who === who ? held.grants : undefined;
};

/**
 * The grants of the user, and whether they are read: until they are, the grants
 * are empty, whatever the user may do. Without a token, nothing to read.
 */
function useGrantsState() {
    const token = localStorage.getItem("authToken") || "";
    const [state, setState] = useState(() => ({token, grants: readFor(token)}));
    // Another token: its own grants, or the same user's read last while they are read.
    const current = state.token === token ? state.grants : readFor(token);
    useEffect(() => {
        if (!token) return undefined;
        let cancelled = false;
        let timer;
        const read = (failures) => {
            readGrants(token).then((got) => {
                if (cancelled) return;
                if (got !== null) {
                    setState({token, grants: got});
                    return;
                }
                timer = setTimeout(() => read(failures + 1), RETRY_DELAYS[Math.min(failures, RETRY_DELAYS.length - 1)]);
            });
        };
        read(0);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [token]);
    return {grants: current ?? NONE, read: !token || current !== undefined};
}

export function useGrants() {
    return useGrantsState().grants;
}

/**
 * Whether the user is root, which the daemon actions on its threads ask for:
 * undefined while the grants are read, for a view root alone may see to wait
 * rather than say it is root's.
 */
export const useIsRoot = () => {
    const {grants, read} = useGrantsState();
    return read ? Object.prototype.hasOwnProperty.call(grants, "root") : undefined;
};
