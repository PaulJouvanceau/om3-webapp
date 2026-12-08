import {act, renderHook, waitFor} from '@testing-library/react';
import {afterEach, describe, expect, test, vi} from 'vitest';
import {useVolumeSizes} from '../useVolumeSizes';

describe('useVolumeSizes', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        localStorage.clear();
    });

    const answering = (response) => {
        globalThis.fetch = vi.fn(() => Promise.resolve(response));
        return globalThis.fetch;
    };

    test('the sizes by path, the volumes of no path left out', async () => {
        answering({ok: true, status: 200, json: () => Promise.resolve({items: [
            {path: 'ns1/vol/a', size: 1024},
            {size: 2048},
        ]})});
        const {result} = renderHook(() => useVolumeSizes(true));
        await waitFor(() => expect(result.current.size).toBe(1));
        expect(result.current.get('ns1/vol/a')).toBe(1024);
    });

    test('read again a minute later: the pools refusing, or listing nothing, no size known anymore', async () => {
        vi.useFakeTimers({shouldAdvanceTime: true});
        try {
            const sized = {ok: true, status: 200, json: () => Promise.resolve({items: [{path: 'ns1/vol/a', size: 1024}]})};
            const fetch = answering(sized);
            const {result} = renderHook(() => useVolumeSizes(true));
            await waitFor(() => expect(result.current.size).toBe(1));
            fetch.mockResolvedValueOnce({ok: false, status: 503, json: () => Promise.reject(new Error('not json'))});
            await act(() => vi.advanceTimersByTimeAsync(60000));
            expect(result.current.size).toBe(0);
            await act(() => vi.advanceTimersByTimeAsync(60000));
            expect(result.current.size).toBe(1);
            fetch.mockResolvedValueOnce({ok: true, status: 200, json: () => Promise.resolve({})});
            await act(() => vi.advanceTimersByTimeAsync(60000));
            expect(result.current.size).toBe(0);
        } finally {
            vi.useRealTimers();
        }
    });

    test('not enabled: nothing read', () => {
        const fetch = answering({ok: true, status: 200, json: () => Promise.resolve({items: []})});
        renderHook(() => useVolumeSizes(false));
        expect(fetch).not.toHaveBeenCalled();
    });
});
