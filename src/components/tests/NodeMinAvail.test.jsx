import {fireEvent, render, renderHook, screen, waitFor, within} from '@testing-library/react';
import {vi, describe, test, expect, beforeEach, afterEach} from 'vitest';
import {MinAvailDialog, useMinAvail} from '../NodeMinAvail';
import {useActionTracker} from '../../app/action-tracker';

/** What the actions tray holds: label, subject, state, reason. */
const tray = () => useActionTracker.getState().tracked.map((e) => [e.label, e.subject, e.state, e.error ?? null]);

describe('MinAvailDialog', () => {
    let patch;
    const onClose = vi.fn();
    const onSaved = vi.fn();

    beforeEach(() => {
        useActionTracker.setState({tracked: [], revealed: 0});
        localStorage.setItem('authToken', 'tok');
        onClose.mockClear();
        onSaved.mockClear();
        vi.spyOn(global, 'fetch').mockImplementation(async () => patch());
    });

    afterEach(() => {
        vi.restoreAllMocks();
        localStorage.clear();
    });

    const open = () => render(<MinAvailDialog node="n1" kind="mem" written="" freePct={42} totalMiB={4096} onClose={onClose} onSaved={onSaved}/>);
    const dialog = () => screen.getByRole('dialog', {name: 'Minimum free memory of n1'});

    test('off chosen: said the node is never overloaded by it', () => {
        open();
        fireEvent.click(within(dialog()).getByRole('button', {name: 'off (0)'}));
        expect(dialog()).toHaveTextContent('No minimum: the node is never overloaded by it.');
    });

    test('a write refused: why said in the dialog and the actions tray, the dialog open', async () => {
        patch = async () => new Response(JSON.stringify({detail: 'not root'}), {status: 403, headers: {'Content-Type': 'application/json'}});
        open();
        fireEvent.click(within(dialog()).getByRole('button', {name: '10%'}));
        fireEvent.click(within(dialog()).getByRole('button', {name: 'Save'}));
        expect(await within(dialog()).findByText(/Not saved: .*not root/)).toBeInTheDocument();
        expect(tray()).toEqual([['Set node.min_avail_mem = 10%', 'n1', 'refused', expect.stringMatching(/not root/)]]);
        expect(onClose).not.toHaveBeenCalled();
        expect(onSaved).not.toHaveBeenCalled();
    });

    test('a write failing on the way: the error said and in the actions tray, the dialog open, free again', async () => {
        patch = async () => {
            throw new Error('network down');
        };
        open();
        fireEvent.click(within(dialog()).getByRole('button', {name: '5%'}));
        fireEvent.click(within(dialog()).getByRole('button', {name: 'Save'}));
        expect(await within(dialog()).findByText('Not saved: network down')).toBeInTheDocument();
        expect(tray()).toEqual([['Set node.min_avail_mem = 5%', 'n1', 'refused', 'network down']]);
        expect(within(dialog()).getByRole('button', {name: 'Save'})).toBeEnabled();
        expect(onClose).not.toHaveBeenCalled();
    });
});

describe('useMinAvail', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    test('the thresholds not read, the request failing: none, no error thrown', async () => {
        const fetch = vi.spyOn(global, 'fetch').mockRejectedValue(new Error('network down'));
        const {result} = renderHook(() => useMinAvail('n1'));
        await waitFor(() => expect(fetch).toHaveBeenCalled());
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(result.current.thresholds).toBeNull();
    });
});
