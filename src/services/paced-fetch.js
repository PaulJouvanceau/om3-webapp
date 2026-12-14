import {authFetch} from "./auth-fetch.js";

/**
 * The daemon throttles each client address (listener.throttle_rate, 20 requests a
 * second by default, and throttle_burst, 100): a request over it is answered 429,
 * Retry-After saying when to ask again, refused before it is run. The requests the
 * webapp sends by the hundred, an action on a selection and the tray following each,
 * go through one budget under it, the rest of the page keeping its share: an action
 * on 300 objects sent at once lost those refused, and the reads of the tray refused
 * by the thousand starved the page of its own.
 *
 * A request waits its turn, the writes (an action) before the reads (the tray), and
 * those in the background (the validation of the configurations of a list, by the
 * hundred) after both, never taking the last RESERVE of the budget: the page loaded,
 * or an action sent, has it at once. A 429 holds every request until its Retry-After
 * is over, then asks again.
 *
 * The requests are those of a session: ended (dropSessionRequests), those waiting their
 * turn are never sent and those sent are not waited for, each failing SessionEndedError.
 * Left to run, the actions of a selection went on after a sign-out, refused 401 then,
 * the renewal of the session they asked for taking the page from the login form back
 * to the choice of a way in, or sent with the token of the next user signed in.
 */
export const PACE = {rate: 10, burst: 30};

/** The part of the budget the requests in the background leave to the others. */
export const RESERVE = 20;

/** How many times a request refused for asking too often is asked again. */
export const MAX_ATTEMPTS = 8;

let tokens = PACE.burst;
let refilledAt = Date.now();
let blockedUntil = 0;
let timer = null;
/** Aborted as the session ends: the requests sent in it, their answers not waited for. */
let session = new AbortController();
const writes = [];
const reads = [];
const background = [];
const waiting = () => writes.length + reads.length + background.length;

function refill() {
    const now = Date.now();
    tokens = Math.min(PACE.burst, tokens + ((now - refilledAt) * PACE.rate) / 1000);
    refilledAt = now;
}

function pump() {
    timer = null;
    const now = Date.now();
    if (now < blockedUntil) {
        timer = setTimeout(pump, blockedUntil - now);
        return;
    }
    refill();
    for (;;) {
        const queue = writes.length > 0 ? writes : reads.length > 0 ? reads : background;
        if (queue.length === 0 || tokens < (queue === background ? RESERVE + 1 : 1)) break;
        tokens -= 1;
        queue.shift().resolve();
    }
    if (waiting() > 0) timer = setTimeout(pump, Math.ceil(1000 / PACE.rate));
}

/**
 * Resolves when the request may go: at once while the budget lasts, in its order after.
 * Rejects SessionEndedError when the session ends before.
 */
function turn(queue) {
    return new Promise((resolve, reject) => {
        queue.push({resolve, reject});
        // Its turn now if the budget has it, not at the next tick of those waiting in the background.
        if (timer !== null) clearTimeout(timer);
        pump();
    });
}

/** Why a request of a session ended fails: not sent, or its answer not waited for. */
export class SessionEndedError extends Error {
    constructor() {
        super("The session ended");
        this.name = "SessionEndedError";
    }
}

/** Whether a request failed for its session ended: nothing to say of it, to no one. */
export const isSessionEnded = (error) => error instanceof SessionEndedError;

/** The signal of the session, with the caller's if any: either aborts the request. */
function withSession(signal, own) {
    if (!signal) return own;
    if (typeof AbortSignal.any === "function") return AbortSignal.any([signal, own]);
    const both = new AbortController();
    const abort = () => both.abort();
    if (signal.aborted || own.aborted) abort();
    signal.addEventListener("abort", abort, {once: true});
    own.addEventListener("abort", abort, {once: true});
    return both.signal;
}

/**
 * The session ended (forgetSession): the requests waiting their turn failed
 * SessionEndedError, never sent; those sent aborted, their answers not waited for,
 * nor renewed for on a refusal; those held by a 429 not asked again. The budget and a
 * Retry-After kept: the daemon counts the address, not the session.
 */
export function dropSessionRequests() {
    const ended = session;
    session = new AbortController();
    if (timer !== null) clearTimeout(timer);
    timer = null;
    for (const queue of [writes, reads, background]) {
        queue.splice(0).forEach(({reject}) => reject(new SessionEndedError()));
    }
    ended.abort();
}

/** How long a refusal for asking too often says to wait (Retry-After, in seconds), `fallback` ms when it says nothing. */
export function retryAfterMs(response, fallback = 1000) {
    const seconds = Number(response?.headers?.get?.("Retry-After"));
    return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : fallback;
}

/**
 * `fetch`, paced within the budget, asked again while refused for asking too often
 * (up to MAX_ATTEMPTS, the last answer then given as it is). A write unless a GET;
 * a read `background`, after the others, the RESERVE of the budget left to them.
 * The session ended before its answer (dropSessionRequests): SessionEndedError.
 */
export async function pacedFetch(url, init = {}, {background: inBackground = false} = {}) {
    const write = (init.method ?? "GET").toUpperCase() !== "GET";
    const queue = write ? writes : inBackground ? background : reads;
    const own = session.signal;
    for (let attempt = 1; ; attempt += 1) {
        // Held by a 429 as the session ended: not asked again, in the next one.
        if (own.aborted) throw new SessionEndedError();
        await turn(queue);
        let response;
        try {
            // The token of the session, renewed on a refusal; aborted as it ends.
            response = await authFetch(url, {...init, signal: withSession(init.signal, own)});
        } catch (error) {
            if (own.aborted) throw new SessionEndedError();
            throw error;
        }
        if (own.aborted) throw new SessionEndedError();
        if (response.status !== 429 || attempt >= MAX_ATTEMPTS) return response;
        blockedUntil = Math.max(blockedUntil, Date.now() + retryAfterMs(response));
    }
}

/** The budget full again, nothing waiting: for the tests. */
export function resetPacing() {
    session = new AbortController();
    if (timer !== null) clearTimeout(timer);
    timer = null;
    tokens = PACE.burst;
    refilledAt = Date.now();
    blockedUntil = 0;
    writes.length = 0;
    reads.length = 0;
    background.length = 0;
}
