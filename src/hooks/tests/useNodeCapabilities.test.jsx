import {renderHook, waitFor} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import {useNodeCapabilities} from '../useNodeCapabilities';

const caps = (...names) => new Response(JSON.stringify({items: names.map((name) => ({data: {name}}))}), {status: 200});

describe('useNodeCapabilities', () => {
    beforeEach(() => localStorage.setItem('authToken', 'tok'));
    afterEach(() => {
        vi.restoreAllMocks();
        localStorage.clear();
    });

    test('no nodes given, or none: nothing read, nothing said', async () => {
        const fetch = vi.spyOn(global, 'fetch');
        expect(renderHook(() => useNodeCapabilities(undefined)).result.current).toEqual({});
        expect(renderHook(() => useNodeCapabilities([])).result.current).toEqual({});
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(fetch).not.toHaveBeenCalled();
    });

    test('each node read once, its capabilities by its name; one not read, nothing said of it', async () => {
        const fetch = vi.spyOn(global, 'fetch').mockImplementation(async (url) => (String(url).includes('/n1/')
            ? caps('node.x.docker', 'drivers.resource.fs.flag')
            : new Response('', {status: 500})));
        const {result} = renderHook(() => useNodeCapabilities(['n2', 'n1', 'n1']));
        await waitFor(() => expect(result.current.n1).toEqual(['node.x.docker', 'drivers.resource.fs.flag']));
        expect(result.current).toHaveProperty('n2', undefined);
        expect(fetch).toHaveBeenCalledTimes(2);
    });
});
