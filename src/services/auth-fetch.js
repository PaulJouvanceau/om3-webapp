import logger from "../utils/logger.js";

/*
 * The one way to the daemon with the token of the session. Its token read as the request
 * leaves, not as the page that asks was built; refused (401), the session renewed once
 * for every request refused meanwhile, each then sent again once with the new token. A
 * token expired, from /api/docs back to /ui or a laptop waking, is no more a failure
 * each view shows its own way, or not at all.
 */

/** The token of the session, as stored: renewed, the new one. */
export const sessionToken = () => localStorage.getItem("authToken");

/**
 * How the session is renewed, given by the app (App): a promise settled once the new
 * token is stored, or the session ended. None given, nothing renewed.
 */
let renewer = null;
let renewal = null;

/** The renewer of the session; returns the function that removes it. */
export const setSessionRenewer = (renew) => {
    renewer = renew;
    return () => {
        if (renewer === renew) renewer = null;
    };
};

/**
 * The session renewed: one renewal for all those asking while it runs, the requests
 * refused at once and the event streams. Settled, renewed or not: the token stored then
 * says which.
 */
export const renewSession = () => {
    if (!renewal) {
        const renew = renewer;
        renewal = Promise.resolve()
            .then(() => (renew ? renew() : null))
            .catch((error) => logger.warn("Session renewal failed:", error))
            .finally(() => {
                renewal = null;
            });
    }
    return renewal;
};

/**
 * The headers of a request, the token of the session among them, the caller's kept: an
 * object, as the callers give them. An Authorization of theirs replaced by the token
 * stored; none stored, theirs kept.
 */
const withToken = (headers, token) => {
    const given = headers instanceof Headers ? Object.fromEntries(headers.entries()) : {...headers};
    if (!token) return given;
    for (const name of Object.keys(given)) {
        if (name.toLowerCase() === "authorization") delete given[name];
    }
    return {...given, Authorization: `Bearer ${token}`};
};

/**
 * fetch, the token of the session added. Refused (401): sent again once, with the token
 * stored since if another renewed it meanwhile, else once the session renewed; not
 * renewed, the refusal as it came. `renew: false`, a refusal returned at once: a token
 * checked, not to be renewed for; so is one of a request aborted (its session ended,
 * paced-fetch), the page not taken to a renewal no one waits for.
 */
export async function authFetch(url, {renew = true, ...init} = {}) {
    const sent = sessionToken();
    const response = await fetch(url, {...init, headers: withToken(init.headers, sent)});
    if (response.status !== 401 || !renew || init.signal?.aborted) return response;

    let token = sessionToken();
    if (!token || token === sent) {
        await renewSession();
        token = sessionToken();
    }
    if (!token || token === sent) return response;
    return fetch(url, {...init, headers: withToken(init.headers, token)});
}
