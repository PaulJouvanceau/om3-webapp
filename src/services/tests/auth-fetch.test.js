import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import {authFetch, renewSession, setSessionRenewer} from '../auth-fetch.js';

vi.mock('../../utils/logger.js', () => ({default: {warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn()}}));

const answer = (status) => ({status, ok: status < 300});
/** The token each request was sent with, in order. */
const sentWith = () => fetch.mock.calls.map(([, init]) => init.headers.Authorization);

describe('authFetch', () => {
    let removeRenewer;

    beforeEach(() => {
        localStorage.clear();
        localStorage.setItem('authToken', 'old');
        global.fetch = vi.fn();
    });

    afterEach(() => {
        removeRenewer?.();
        removeRenewer = undefined;
    });

    /** A renewer storing `token` once called; held until `release` when given a gate. */
    const renewTo = (token, gate) => {
        const renew = vi.fn(async () => {
            await gate;
            localStorage.setItem('authToken', token);
        });
        removeRenewer = setSessionRenewer(renew);
        return renew;
    };

    test('sends the token of the session as stored then, the headers of the caller kept, theirs replaced', async () => {
        fetch.mockResolvedValue(answer(200));
        await authFetch('/api/x', {method: 'POST', headers: {'Content-Type': 'application/json', authorization: 'Bearer stale'}, body: '{}'});
        expect(fetch).toHaveBeenCalledWith('/api/x', {
            method: 'POST',
            headers: {'Content-Type': 'application/json', Authorization: 'Bearer old'},
            body: '{}',
        });
        localStorage.setItem('authToken', 'new');
        await authFetch('/api/x');
        expect(sentWith()).toEqual(['Bearer old', 'Bearer new']);
    });

    test('headers given as a Headers object: kept, its Authorization replaced by the token', async () => {
        fetch.mockResolvedValue(answer(200));
        await authFetch('/api/x', {headers: new Headers({Accept: 'text/plain', Authorization: 'Bearer stale'})});
        expect(fetch.mock.calls[0][1].headers).toEqual({accept: 'text/plain', Authorization: 'Bearer old'});
    });

    test('refused, the session renewed, sent again once with the new token: its answer returned', async () => {
        const renew = renewTo('new');
        fetch.mockResolvedValueOnce(answer(401)).mockResolvedValueOnce(answer(200));
        const response = await authFetch('/api/x', {headers: {Accept: 'application/json'}});
        expect(response.status).toBe(200);
        expect(renew).toHaveBeenCalledTimes(1);
        expect(sentWith()).toEqual(['Bearer old', 'Bearer new']);
        expect(fetch.mock.calls[1][1].headers.Accept).toBe('application/json');
    });

    test('many refused at once: one renewal, each sent again with its token', async () => {
        let release;
        const renew = renewTo('new', new Promise((resolve) => {
            release = resolve;
        }));
        fetch.mockImplementation(async (url, init) => answer(init.headers.Authorization === 'Bearer new' ? 200 : 401));
        const all = Promise.all(['/a', '/b', '/c'].map((url) => authFetch(url)));
        await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
        release();
        expect((await all).map((r) => r.status)).toEqual([200, 200, 200]);
        expect(renew).toHaveBeenCalledTimes(1);
    });

    test('refused, the token renewed meanwhile by another: sent again with it, nothing renewed', async () => {
        const renew = renewTo('newer');
        fetch.mockImplementationOnce(async () => {
            localStorage.setItem('authToken', 'new');
            return answer(401);
        }).mockResolvedValueOnce(answer(200));
        expect((await authFetch('/api/x')).status).toBe(200);
        expect(renew).not.toHaveBeenCalled();
        expect(sentWith()).toEqual(['Bearer old', 'Bearer new']);
    });

    test('not renewed, ended or unanswered, the refusal as it came: not sent again', async () => {
        const renew = vi.fn(async () => null);
        removeRenewer = setSessionRenewer(renew);
        fetch.mockResolvedValue(answer(401));
        expect((await authFetch('/api/x')).status).toBe(401);
        expect(renew).toHaveBeenCalledTimes(1);
        expect(fetch).toHaveBeenCalledTimes(1);

        // The session ended: no token left.
        renew.mockImplementation(async () => localStorage.removeItem('authToken'));
        expect((await authFetch('/api/x')).status).toBe(401);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    test('refused again with the new token: that refusal returned, renewed once only', async () => {
        const renew = renewTo('new');
        fetch.mockResolvedValue(answer(401));
        expect((await authFetch('/api/x')).status).toBe(401);
        expect(renew).toHaveBeenCalledTimes(1);
        expect(sentWith()).toEqual(['Bearer old', 'Bearer new']);
    });

    test('a renewal failing settles as not renewed', async () => {
        removeRenewer = setSessionRenewer(() => Promise.reject(new Error('down')));
        fetch.mockResolvedValue(answer(401));
        expect((await authFetch('/api/x')).status).toBe(401);
    });

    test('renew: false, a refusal returned at once; other answers, and a network failure, as fetch gives them', async () => {
        const renew = renewTo('new');
        fetch.mockResolvedValueOnce(answer(401));
        expect((await authFetch('/api/x', {renew: false})).status).toBe(401);
        expect(fetch.mock.calls[0][1]).not.toHaveProperty('renew');
        fetch.mockResolvedValueOnce(answer(403));
        expect((await authFetch('/api/x')).status).toBe(403);
        fetch.mockRejectedValueOnce(new TypeError('network error'));
        await expect(authFetch('/api/x')).rejects.toThrow('network error');
        expect(renew).not.toHaveBeenCalled();
    });

    test('no token stored: the Authorization of the caller kept, none given none sent', async () => {
        localStorage.removeItem('authToken');
        fetch.mockResolvedValue(answer(200));
        await authFetch('/api/x', {headers: {Accept: 'text/plain'}});
        await authFetch('/api/x', {headers: {Authorization: 'Bearer given'}});
        expect(fetch.mock.calls.map(([, init]) => init.headers)).toEqual([{Accept: 'text/plain'}, {Authorization: 'Bearer given'}]);
    });

    test('renewSession, none given to renew: settles, nothing done; its renewer removed, the next one used', async () => {
        await expect(renewSession()).resolves.toBeNull();
        const first = vi.fn();
        const remove = setSessionRenewer(first);
        const second = vi.fn();
        setSessionRenewer(second);
        remove(); // not the current one any more: kept
        await renewSession();
        expect(second).toHaveBeenCalledTimes(1);
        expect(first).not.toHaveBeenCalled();
        removeRenewer = () => setSessionRenewer(null);
    });

    test('refused, its request aborted meanwhile (its session ended): the refusal as it came, nothing renewed', async () => {
        const renew = renewTo('new');
        const aborted = new AbortController();
        fetch.mockImplementation(async () => {
            aborted.abort();
            return answer(401);
        });
        const response = await authFetch('/api/x', {method: 'POST', signal: aborted.signal});
        expect(response.status).toBe(401);
        expect(renew).not.toHaveBeenCalled();
        expect(fetch).toHaveBeenCalledTimes(1);
    });
});
