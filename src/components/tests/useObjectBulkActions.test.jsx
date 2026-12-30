import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {vi, describe, test, expect, beforeEach, afterEach} from 'vitest';
import {useObjectBulkActions, APPLY_EVERY_MS} from '../useObjectBulkActions';
import useEventStore from '../../hooks/useEventStore.js';
import {useActionTracker} from '../../app/action-tracker';
import logger from '../../utils/logger.js';

vi.mock('../../eventSourceManager', () => ({forceFlush: vi.fn()}));
vi.mock('../../utils/logger.js', () => ({default: {error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn()}}));

/** The menu of a selection as buttons, its dialog, its feedback. */
function Harness({selected}) {
    const {items, dialog, feedback} = useObjectBulkActions({selectedObjects: selected});
    return (
        <>
            {items.map((item) => <button key={item.key} disabled={item.disabled} onClick={item.onSelect}>{`do ${item.key}`}</button>)}
            {dialog}
            {feedback}
        </>
    );
}

/** What the actions tray holds: action, subject, state, reason. */
const tray = () => useActionTracker.getState().tracked.map((e) => [e.action, e.subject, e.state, e.error ?? null]);

describe('useObjectBulkActions', () => {
    let original;

    beforeEach(() => {
        original = useEventStore.getState();
        useActionTracker.setState({tracked: [], revealed: 0});
        localStorage.setItem('authToken', 'tok');
        vi.spyOn(global, 'fetch').mockImplementation(async () => new Response(JSON.stringify({}), {status: 200, headers: {'Content-Type': 'application/json'}}));
    });

    afterEach(() => {
        useEventStore.setState(original, true);
        vi.restoreAllMocks();
        localStorage.clear();
    });

    /** Picks `action` in the menu and confirms it in its dialog. */
    const run = async (action) => {
        fireEvent.click(screen.getByRole('button', {name: `do ${action}`}));
        const dialog = await screen.findByRole('dialog');
        const boxes = within(dialog).queryAllByRole('checkbox');
        boxes.forEach((box) => fireEvent.click(box));
        fireEvent.click(within(dialog).getAllByRole('button').find((b) => !/cancel|close/i.test(b.textContent + (b.getAttribute('aria-label') ?? ''))));
    };

    test('an object thawed already, or the page knows not, left alone, said in the actions tray; the others thawed', async () => {
        useEventStore.setState({objectStatus: {
            'ns1/svc/a': {frozen: 'unfrozen'},
            'ns1/svc/b': {frozen: 'frozen'},
        }});
        render(<Harness selected={['ns1/svc/a', 'ns1/svc/b', 'ns1/svc/gone']}/>);
        await run('unfreeze');
        await waitFor(() => expect(tray()).toEqual(expect.arrayContaining([
            ['unfreeze', 'ns1/svc/a', 'refused', 'not frozen'],
            ['unfreeze', 'ns1/svc/gone', 'refused', expect.any(String)],
        ])));
        await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
        expect(global.fetch.mock.calls[0][0]).toContain('ns1/svc/b');
        // Thawed: shown so before the daemon says it.
        await waitFor(() => expect(useEventStore.getState().objectStatus['ns1/svc/b'].frozen).toBe('unfrozen'));
    });

    test('the cluster and a namespace configuration among others left out, each said why in the actions tray', async () => {
        useEventStore.setState({objectStatus: {
            'ns1/svc/b': {frozen: 'frozen'},
            'ns1/nscfg/namespace': {},
            cluster: {frozen: 'frozen'},
        }});
        render(<Harness selected={['ns1/svc/b', 'ns1/nscfg/namespace', 'cluster']}/>);
        await run('unfreeze');
        await waitFor(() => expect(tray()).toEqual(expect.arrayContaining([
            ['unfreeze', 'ns1/nscfg/namespace', 'refused', 'left out: a namespace configuration is acted on alone'],
            ['unfreeze', 'cluster', 'refused', 'left out: the cluster is acted on alone'],
        ])));
        await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
        expect(global.fetch.mock.calls[0][0]).toContain('ns1/svc/b');
    });

    test('the outcome not shown ahead of the daemon when the page cannot take it: logged, the action done all the same', async () => {
        useEventStore.setState({
            objectStatus: {'ns1/svc/b': {frozen: 'unfrozen'}},
            setObjectStatuses: () => {
                throw new Error('store broken');
            },
        });
        render(<Harness selected={['ns1/svc/b']}/>);
        await run('freeze');
        await waitFor(() => expect(logger.error).toHaveBeenCalledWith(
            'Failed to show the outcome of an action on the selection:', expect.objectContaining({message: 'store broken'}),
        ));
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(tray()).not.toContainEqual(expect.arrayContaining(['refused']));
        await act(() => new Promise((resolve) => setTimeout(resolve, APPLY_EVERY_MS)));
    });
});
