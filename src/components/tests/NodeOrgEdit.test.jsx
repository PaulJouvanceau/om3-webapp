import {act, renderHook, waitFor} from '@testing-library/react';
import {vi, describe, test, expect, beforeEach, afterEach} from 'vitest';
import {useOrgEdit} from '../NodeOrgEdit';
import {useActionTracker} from '../../app/action-tracker';

/** What the actions tray holds: label, subject, state, reason. */
const tray = () => useActionTracker.getState().tracked.map((e) => [e.label, e.subject, e.state, e.error ?? null]);
const json = (body, status = 200) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});

describe('useOrgEdit', () => {
    let patch;
    const reload = vi.fn();
    const t = (key, options) => (options?.count === undefined ? key : `${key}:${options.count}`);

    beforeEach(() => {
        useActionTracker.setState({tracked: [], revealed: 0});
        localStorage.setItem('authToken', 'tok');
        patch = async () => json({});
        vi.spyOn(global, 'fetch').mockImplementation(async (url, options = {}) => {
            if (options.method === 'PATCH') return patch();
            return json({items: [{keyword: 'node.loc_city', value: 'Paris'}]});
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
        localStorage.clear();
    });

    /** The edit started on the city, changed to Lyon. */
    const edited = async () => {
        const {result} = renderHook(() => useOrgEdit('n1', {reload, t}));
        await act(() => result.current.start([{name: 'loc_city'}]));
        expect(result.current.editing).toBe(true);
        act(() => result.current.change('node.loc_city', 'Lyon'));
        expect(result.current.count).toBe(1);
        return result;
    };

    test('discarded: the changes dropped, out of editing, nothing written', async () => {
        const result = await edited();
        act(() => result.current.discard());
        expect(result.current.editing).toBe(false);
        expect(result.current.count).toBe(0);
        expect(result.current.error).toBeNull();
        expect(global.fetch.mock.calls.filter(([, o]) => o?.method === 'PATCH')).toEqual([]);
    });

    test('a write refused: why kept to show, said in the actions tray, the edit open, the changes kept', async () => {
        patch = async () => json({detail: 'not root'}, 403);
        const result = await edited();
        await act(() => result.current.apply());
        expect(result.current.error).toMatch(/not root/);
        expect(result.current.editing).toBe(true);
        expect(result.current.valueOf('node.loc_city')).toBe('Lyon');
        expect(tray()).toEqual([['nodePanel.orgEdit.tray:1', 'n1', 'refused', expect.stringMatching(/not root/)]]);
        // No asset pushed for a write refused.
        expect(global.fetch.mock.calls.some(([url]) => String(url).endsWith('/action/push/asset'))).toBe(false);
    });

    test('a write failing on the way: the error kept to show and in the actions tray, the changes kept', async () => {
        patch = async () => {
            throw new Error('network down');
        };
        const result = await edited();
        await act(() => result.current.apply());
        await waitFor(() => expect(result.current.applying).toBe(false));
        expect(result.current.error).toBe('network down');
        expect(result.current.count).toBe(1);
        expect(tray()).toEqual([['nodePanel.orgEdit.tray:1', 'n1', 'refused', 'network down']]);
    });
});
