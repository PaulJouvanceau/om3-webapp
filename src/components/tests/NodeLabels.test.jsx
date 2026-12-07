import {fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {vi, describe, test, expect, beforeEach, afterEach} from 'vitest';
import {NodeLabels} from '../NodeLabels';
import {useActionTracker} from '../../app/action-tracker';

/** What the actions tray holds: label, subject, state, reason. */
const trayEntries = () => useActionTracker.getState().tracked.map((e) => [e.label, e.subject, e.state, e.error ?? null]);

describe('NodeLabels, edited', () => {
    let requests;
    /** How the daemon answers a PATCH of the node configuration. */
    let patch;

    beforeEach(() => {
        useActionTracker.setState({tracked: [], revealed: 0});
        localStorage.setItem('authToken', 'tok');
        requests = [];
        patch = async () => new Response(null, {status: 200});
        vi.spyOn(global, 'fetch').mockImplementation(async (url, options = {}) => {
            const method = options.method ?? 'GET';
            requests.push({method, url: String(url)});
            if (method === 'PATCH') return patch();
            const items = String(url).startsWith('/api/cluster/config')
                ? [{keyword: 'labels.toto', value: 'tata'}]
                : [{keyword: 'labels.az', value: 'fr1'}];
            return new Response(JSON.stringify({items}), {status: 200, headers: {'Content-Type': 'application/json'}});
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
        localStorage.clear();
    });

    const open = async () => {
        render(<NodeLabels node="n1" mayEdit/>);
        const labels = await screen.findByRole('region', {name: /^Labels/});
        await waitFor(() => expect(labels.querySelector('[data-label=az]')).not.toBeNull());
        fireEvent.click(within(labels).getByRole('button', {name: 'Edit the labels'}));
        return labels;
    };
    const bar = (labels) => within(labels).getByRole('region', {name: 'Changes of the labels'});

    test('a change reverted leaves the buffer as before it', async () => {
        const labels = await open();
        fireEvent.change(within(labels).getByRole('textbox', {name: 'Value of az'}), {target: {value: 'fr9'}});
        expect(bar(labels)).toHaveTextContent('1 change');
        fireEvent.click(within(labels).getByRole('button', {name: 'Revert az'}));
        expect(within(labels).getByRole('textbox', {name: 'Value of az'})).toHaveValue('fr1');
        expect(bar(labels)).toHaveTextContent('0 changes');
        expect(within(bar(labels)).getByRole('button', {name: /^Apply/})).toBeDisabled();
    });

    test('the new label field closed empty adds nothing; Escape closes it, what was typed dropped', async () => {
        const labels = await open();
        fireEvent.click(within(labels).getByRole('button', {name: 'Add a label'}));
        fireEvent.blur(within(labels).getByRole('textbox', {name: 'New label'}));
        expect(within(labels).queryByRole('textbox', {name: 'New label'})).toBeNull();
        expect(bar(labels)).toHaveTextContent('0 changes');

        fireEvent.click(within(labels).getByRole('button', {name: 'Add a label'}));
        const field = within(labels).getByRole('textbox', {name: 'New label'});
        fireEvent.change(field, {target: {value: 'rack=r1'}});
        fireEvent.keyDown(field, {key: 'Escape'});
        expect(within(labels).queryByRole('textbox', {name: 'New label'})).toBeNull();
        expect(labels.querySelector('[data-label=rack]')).toBeNull();
        expect(bar(labels)).toHaveTextContent('0 changes');
    });

    test('discarded: the changes dropped, out of editing, nothing written', async () => {
        const labels = await open();
        fireEvent.change(within(labels).getByRole('textbox', {name: 'Value of az'}), {target: {value: 'fr9'}});
        fireEvent.click(within(bar(labels)).getByRole('button', {name: 'Discard'}));
        expect(within(labels).queryByRole('region', {name: 'Changes of the labels'})).toBeNull();
        expect(within(labels).queryByRole('textbox')).toBeNull();
        expect(labels.querySelector('[data-label=az]')).toHaveTextContent('azfr1');
        expect(requests.filter((r) => r.method === 'PATCH')).toEqual([]);
    });

    test('a write refused: why said under the bar and in the actions tray, the changes kept', async () => {
        patch = async () => new Response(JSON.stringify({detail: 'not root'}), {status: 403, headers: {'Content-Type': 'application/json'}});
        const labels = await open();
        fireEvent.change(within(labels).getByRole('textbox', {name: 'Value of az'}), {target: {value: 'fr9'}});
        fireEvent.click(within(bar(labels)).getByRole('button', {name: 'Apply 1 change'}));
        await waitFor(() => expect(labels).toHaveTextContent(/not root/));
        expect(trayEntries()).toEqual([['Update 1 label', 'n1', 'refused', expect.stringMatching(/not root/)]]);
        expect(within(labels).getByRole('textbox', {name: 'Value of az'})).toHaveValue('fr9');
        expect(within(bar(labels)).getByRole('button', {name: 'Apply 1 change'})).toBeEnabled();
    });

    test('a write failing on the way: the error said and in the actions tray, the changes kept', async () => {
        patch = async () => {
            throw new Error('network down');
        };
        const labels = await open();
        fireEvent.change(within(labels).getByRole('textbox', {name: 'Value of az'}), {target: {value: 'fr9'}});
        fireEvent.click(within(bar(labels)).getByRole('button', {name: 'Apply 1 change'}));
        await waitFor(() => expect(labels).toHaveTextContent(/network down/));
        expect(trayEntries()).toEqual([['Update 1 label', 'n1', 'refused', 'network down']]);
        expect(within(labels).getByRole('textbox', {name: 'Value of az'})).toHaveValue('fr9');
    });

    test('a value typed back to the one written: no longer a change', async () => {
        const labels = await open();
        const az = within(labels).getByRole('textbox', {name: 'Value of az'});
        fireEvent.change(az, {target: {value: 'fr9'}});
        expect(bar(labels)).toHaveTextContent('1 change');
        fireEvent.change(az, {target: {value: 'fr1'}});
        expect(bar(labels)).toHaveTextContent('0 changes');
        expect(within(labels).queryByRole('button', {name: 'Revert az'})).toBeNull();
    });

    test('a write refused with no words: its status said', async () => {
        patch = async () => new Response('', {status: 500});
        const labels = await open();
        fireEvent.change(within(labels).getByRole('textbox', {name: 'Value of az'}), {target: {value: 'fr9'}});
        fireEvent.click(within(bar(labels)).getByRole('button', {name: 'Apply 1 change'}));
        await waitFor(() => expect(labels).toHaveTextContent(/HTTP 500/));
    });

    test('the labels not read, the daemon saying nothing: its status said', async () => {
        global.fetch.mockImplementation(async () => new Response('', {status: 503}));
        render(<NodeLabels node="n1" mayEdit/>);
        const labels = await screen.findByRole('region', {name: /^Labels/});
        await waitFor(() => expect(labels).toHaveTextContent(/HTTP 503/));
    });
});
