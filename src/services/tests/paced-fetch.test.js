import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import {MAX_ATTEMPTS, PACE, RESERVE, SessionEndedError, dropSessionRequests, isSessionEnded, pacedFetch, resetPacing, retryAfterMs} from '../paced-fetch.js';

const answer = (status, retryAfter) => ({
    status,
    ok: status < 400,
    headers: new Headers(retryAfter === undefined ? {} : {'Retry-After': String(retryAfter)}),
});
const urls = () => global.fetch.mock.calls.map(([u]) => u);

describe('paced-fetch', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        resetPacing();
    });
    afterEach(() => {
        resetPacing();
        vi.useRealTimers();
    });

    test('the wait a refusal says, in ms; a second without one', () => {
        expect(retryAfterMs(answer(429, 3))).toBe(3000);
        expect(retryAfterMs(answer(429))).toBe(1000);
        expect(retryAfterMs(answer(429, 'soon'))).toBe(1000);
    });

    test('the burst at once, the rest at the rate', async () => {
        global.fetch = vi.fn(() => Promise.resolve(answer(200)));
        const sent = Array.from({length: PACE.burst + 10}, (_, i) => pacedFetch(`/api/x${i}`, {method: 'POST'}));
        await vi.advanceTimersByTimeAsync(0);
        expect(global.fetch).toHaveBeenCalledTimes(PACE.burst);
        await vi.advanceTimersByTimeAsync(500);
        expect(global.fetch.mock.calls.length).toBeGreaterThan(PACE.burst);
        expect(global.fetch.mock.calls.length).toBeLessThanOrEqual(PACE.burst + 6);
        await vi.advanceTimersByTimeAsync(1000);
        expect(global.fetch).toHaveBeenCalledTimes(PACE.burst + 10);
        await Promise.all(sent);
    });

    test('refused for asking too often: every request held for the Retry-After, then asked again, none lost', async () => {
        let refuse = true;
        global.fetch = vi.fn((url) => Promise.resolve(refuse && url === '/api/a' ? answer(429, 2) : answer(200)));
        const a = pacedFetch('/api/a', {method: 'POST'});
        await vi.advanceTimersByTimeAsync(0);
        refuse = false;
        const b = pacedFetch('/api/b');
        await vi.advanceTimersByTimeAsync(1500);
        // Held: neither asked again nor b sent before the 2s are over.
        expect(urls()).toEqual(['/api/a']);
        await vi.advanceTimersByTimeAsync(1000);
        expect(urls()).toEqual(['/api/a', '/api/a', '/api/b']);
        expect((await a).status).toBe(200);
        expect((await b).status).toBe(200);
    });

    test('the writes before the reads waiting', async () => {
        global.fetch = vi.fn(() => Promise.resolve(answer(200)));
        const burst = Array.from({length: PACE.burst}, (_, i) => pacedFetch(`/api/r${i}`));
        await vi.advanceTimersByTimeAsync(0);
        const read = pacedFetch('/api/read');
        const write = pacedFetch('/api/write', {method: 'POST'});
        await vi.advanceTimersByTimeAsync(1000);
        expect(urls().slice(PACE.burst)).toEqual(['/api/write', '/api/read']);
        await Promise.all([...burst, read, write]);
    });

    test('in the background, the validations by the hundred: the reserve of the budget left to the others, after them', async () => {
        global.fetch = vi.fn(() => Promise.resolve(answer(200)));
        const validations = Array.from({length: 300}, (_, i) => pacedFetch(`/api/v${i}`, {}, {background: true}));
        await vi.advanceTimersByTimeAsync(0);
        // Of the burst, only what is over the reserve.
        expect(global.fetch).toHaveBeenCalledTimes(PACE.burst - RESERVE);
        // A read of the page, an action: at once, the reserve theirs.
        const read = pacedFetch('/api/read');
        const write = pacedFetch('/api/write', {method: 'POST'});
        await vi.advanceTimersByTimeAsync(0);
        expect(urls().slice(-2)).toEqual(['/api/read', '/api/write']);
        // Then no faster than the rate, a little under it while the reserve fills again.
        const before = global.fetch.mock.calls.length;
        await vi.advanceTimersByTimeAsync(10000);
        const sent = global.fetch.mock.calls.length - before;
        expect(sent).toBeLessThanOrEqual(10 * PACE.rate);
        expect(sent).toBeGreaterThan(5 * PACE.rate);
        // Waiting, a read goes before them.
        const later = pacedFetch('/api/later');
        await vi.advanceTimersByTimeAsync(1000 / PACE.rate);
        expect(urls()).toContain('/api/later');
        await vi.advanceTimersByTimeAsync(60000);
        await Promise.all([...validations, read, write, later]);
        expect(global.fetch).toHaveBeenCalledTimes(303);
    });

    test('given up after MAX_ATTEMPTS, the last refusal answered', async () => {
        global.fetch = vi.fn(() => Promise.resolve(answer(429, 1)));
        const r = pacedFetch('/api/a', {method: 'POST'});
        await vi.advanceTimersByTimeAsync(MAX_ATTEMPTS * 1100);
        expect((await r).status).toBe(429);
        expect(global.fetch).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    });

    test('reset while requests wait: the pending turn cancelled, nothing more sent', async () => {
        global.fetch = vi.fn(() => Promise.resolve(answer(200)));
        Array.from({length: PACE.burst + 3}, (_, i) => pacedFetch(`/api/x${i}`, {method: 'POST'}));
        await vi.advanceTimersByTimeAsync(0);
        expect(global.fetch).toHaveBeenCalledTimes(PACE.burst);
        resetPacing();
        await vi.advanceTimersByTimeAsync(5000);
        expect(global.fetch).toHaveBeenCalledTimes(PACE.burst);
    });

    describe('the session ended', () => {
        /** A fetch answering when told, or failing as its signal aborts, as a browser's does. */
        const held = () => {
            const replies = [];
            global.fetch = vi.fn((url, init) => new Promise((resolve, reject) => {
                replies.push(resolve);
                init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
            }));
            return replies;
        };

        test('the requests waiting their turn never sent, each failing SessionEndedError; the next session sends its own', async () => {
            global.fetch = vi.fn(() => Promise.resolve(answer(200)));
            const sent = Array.from({length: PACE.burst + 3}, (_, i) => pacedFetch(`/api/x${i}`, {method: 'POST'}));
            const outcomes = sent.map((p) => p.then(() => 'ok', (e) => e));
            await vi.advanceTimersByTimeAsync(0);
            expect(global.fetch).toHaveBeenCalledTimes(PACE.burst);
            dropSessionRequests();
            await vi.advanceTimersByTimeAsync(5000);
            expect(global.fetch).toHaveBeenCalledTimes(PACE.burst);
            const dropped = (await Promise.all(outcomes)).slice(PACE.burst);
            expect(dropped).toHaveLength(3);
            dropped.forEach((e) => {
                expect(e).toBeInstanceOf(SessionEndedError);
                expect(isSessionEnded(e)).toBe(true);
            });
            await vi.advanceTimersByTimeAsync(1000);
            await expect(pacedFetch('/api/next', {method: 'POST'})).resolves.toMatchObject({status: 200});
            expect(urls().at(-1)).toBe('/api/next');
        });

        test('those sent aborted, their answers not waited for', async () => {
            held();
            const sent = pacedFetch('/api/a', {method: 'POST'});
            await vi.advanceTimersByTimeAsync(0);
            expect(global.fetch).toHaveBeenCalledTimes(1);
            dropSessionRequests();
            await expect(sent).rejects.toBeInstanceOf(SessionEndedError);
        });

        test('answered after it ended, by a fetch that ignores the signal: the answer dropped all the same', async () => {
            const replies = [];
            global.fetch = vi.fn(() => new Promise((resolve) => replies.push(resolve)));
            const sent = pacedFetch('/api/a', {method: 'POST'});
            await vi.advanceTimersByTimeAsync(0);
            dropSessionRequests();
            replies[0](answer(200));
            await expect(sent).rejects.toBeInstanceOf(SessionEndedError);
        });

        test('held by a 429 as it ended: not asked again', async () => {
            global.fetch = vi.fn(() => Promise.resolve(answer(429, 2)));
            const sent = pacedFetch('/api/a', {method: 'POST'}).catch((e) => e);
            await vi.advanceTimersByTimeAsync(0);
            expect(global.fetch).toHaveBeenCalledTimes(1);
            dropSessionRequests();
            await vi.advanceTimersByTimeAsync(5000);
            expect(global.fetch).toHaveBeenCalledTimes(1);
            expect(await sent).toBeInstanceOf(SessionEndedError);
        });

        test('aborted by its caller, in a session going on: the AbortError of fetch, not SessionEndedError', async () => {
            held();
            const caller = new AbortController();
            const sent = pacedFetch('/api/a', {signal: caller.signal});
            await vi.advanceTimersByTimeAsync(0);
            caller.abort();
            const error = await sent.catch((e) => e);
            expect(error.name).toBe('AbortError');
            expect(isSessionEnded(error)).toBe(false);
        });
    });
});
