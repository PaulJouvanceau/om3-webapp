import React from 'react';
import {act, render, screen, fireEvent, waitFor, within} from '@testing-library/react';
import '@testing-library/jest-dom';
import {vi, describe, test, expect, beforeEach, afterEach} from 'vitest';
import {MemoryRouter, useLocation} from 'react-router-dom';
import Stores from '../Stores';
import {reloadHiddenColumns} from '../../ui/components/column-choice';

const mockGrants = vi.hoisted(() => ({value: {}}));
vi.mock('../../hooks/useGrants', () => ({useGrants: () => mockGrants.value}));

// The changes the views read again on, counted here: a test makes them go up.
const mockLive = vi.hoisted(() => ({counts: {pool: 0, cluster: 0, poll: {}}, listeners: new Set()}));
const bump = (change) => act(() => {
    change(mockLive.counts);
    mockLive.listeners.forEach((listener) => listener());
});
vi.mock('../../hooks/useLiveChanges', async (importOriginal) => {
    const {useSyncExternalStore} = await import('react');
    const subscribe = (listener) => {
        mockLive.listeners.add(listener);
        return () => mockLive.listeners.delete(listener);
    };
    const use = (read) => useSyncExternalStore(subscribe, () => read(mockLive.counts));
    return {
        ...(await importOriginal()),
        usePoolChanges: () => use((c) => c.pool),
        useClusterConfigChanges: () => use((c) => c.cluster),
        usePollTicks: (ms) => use((c) => c.poll[ms] ?? 0),
    };
});
// The panel and the wizard, on their own tested elsewhere: here, what they are given.
vi.mock('../RecordPanels', () => ({
    StoreDetailPanel: ({name, onDeleted, onClose}) => (name ? (
        <div data-testid="store-panel">{name}<button onClick={() => onDeleted(name)}>deleted</button><button onClick={onClose}>close</button></div>
    ) : null),
}));
vi.mock('../StoreWizard', () => ({
    StoreWizard: ({onSaved, onClose, nodes}) => (
        <div role="dialog" aria-label="New store" data-nodes={nodes.join(' ')}>
            <button onClick={() => onSaved('tar3')}>save tar3</button>
            <button onClick={onClose}>cancel</button>
        </div>
    ),
}));

const GiB = 2 ** 30;
const STORES = [
    {
        store: 'tar1', type: 'tar', url: '/var/tmp/om-store-tar1', share: ['*'],
        stats: {runs: 6, incomplete: 1, protected: 0, objects: 3, logical_bytes: 0, last_created_at: '2026-10-20T16:47:42Z', updated_at: '2026-10-23T19:50:16Z', clusters: []},
        // A store of each node's own: the least free a node has.
        node_stats: {n1: {free_bytes: 12 * GiB}, n2: {free_bytes: 10 * GiB}},
    },
    {
        store: 'from test/sec/stores store#tar2', type: 'tar', url: 'sftp://backup@n1:2222/data', share: ['tbk', 'test'],
        stats: {runs: 11, incomplete: 0, protected: 0, objects: 6, logical_bytes: 0, free_bytes: 13 * GiB, check_error: 'connection refused', updated_at: '2026-10-23T19:50:16Z', clusters: []},
    },
    // Its figures not computed yet.
    {store: 'tar0', type: 'tar', url: '/srv/tar0', share: ['*']},
];

describe('Stores', () => {
    let items;
    let requests;

    beforeEach(() => {
        mockLive.counts = {pool: 0, cluster: 0, poll: {}};
        items = STORES;
        requests = [];
        mockGrants.value = {};
        vi.spyOn(global, 'fetch').mockImplementation(async (url) => {
            const u = String(url);
            requests.push(u);
            const json = (body) => new Response(JSON.stringify(body), {status: 200, headers: {'Content-Type': 'application/json'}});
            if (u === '/api/node') return json({items: [{meta: {node: 'n1'}}, {meta: {node: 'n2'}}]});
            return json({items});
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
        localStorage.clear();
        reloadHiddenColumns();
    });

    // The table, its rows by the store each is, a cell by the title of its column.
    const table = () => screen.findByRole('table', {name: 'Stores'});
    const headers = () => screen.getAllByRole('columnheader').map((h) => h.textContent.replace(/[▲▼]/g, '').trim());
    const refs = () => [...document.querySelectorAll('tr[data-store]')].map((r) => r.getAttribute('data-store'));
    const row = (ref) => document.querySelector(`tr[data-store="${ref}"]`);
    const cells = (ref) => [...row(ref).cells].map((c) => c.textContent);
    const cell = (ref, column) => row(ref).cells[headers().indexOf(column)];
    const TAR2 = 'from test/sec/stores store#tar2';
    const ALL = ['Name', 'Object', 'Type', 'URL', 'Snapshots', 'Objects', 'Latest', 'Free', 'Saved', 'Incomplete', 'Shared with', 'State'];

    test('a row a store: its name, type, where, its figures, whom it serves, where declared; opening its panel', async () => {
        render(<Stores/>, {wrapper: MemoryRouter});
        await table();
        expect(headers()).toEqual(ALL);
        // By name: that of the store of a sec, its own.
        expect(refs()).toEqual(['tar0', 'tar1', TAR2]);
        // Its figures as the daemon sums them; of each node's own, the least free a node has.
        expect(cells('tar1')).toEqual(['tar1', '–', 'tar', '/var/tmp/om-store-tar1', '6', '3', cell('tar1', 'Latest').textContent, '10 GiB n2', '–', '1', 'every namespace', '–']);
        expect(cell('tar1', 'Latest').textContent).not.toBe('–');
        expect(cell('tar1', 'Object').firstChild).toHaveAttribute('title', 'cluster configuration');
        expect(cells(TAR2)).toEqual(['tar2', 'secret test/sec/stores', 'tar', 'sftp://backup@n1:2222/data', '11', '6', '–', '13 GiB', '–', '0', 'tbk, test', 'Not reached at its last attempt']);
        // Its figures not computed yet.
        expect(cells('tar0')).toEqual(['tar0', '–', 'tar', '/srv/tar0', '–', '–', '–', '–', '–', '–', 'every namespace', 'Its figures are being computed.']);
        // Its snapshots never read for it: a store holds thousands.
        expect(requests.some((u) => u.startsWith('/api/store/snapshot'))).toBe(false);
        // Nothing to add but for root.
        expect(screen.queryByRole('button', {name: 'Add store'})).toBeNull();
        fireEvent.click(row('tar1'));
        expect(screen.getByTestId('store-panel')).toHaveTextContent('tar1');
        expect(row('tar1')).toHaveAttribute('aria-current', 'true');
    });

    test('a store of a sec: its sec in its Object cell, a link opening it, not the row', async () => {
        const Where = () => <output data-testid="where">{decodeURIComponent(useLocation().search)}</output>;
        render(<MemoryRouter initialEntries={['/stores']}><Stores/><Where/></MemoryRouter>);
        await table();
        const sec = within(cell(TAR2, 'Object')).getByRole('button', {name: 'secret test/sec/stores'});
        fireEvent.click(sec);
        expect(screen.getByTestId('where')).toHaveTextContent('peek=object:test/sec/stores');
        expect(screen.queryByTestId('store-panel')).toBeNull();
    });

    test('root adds a store from its button, given the nodes: the list read until it has it, its panel then opened', async () => {
        mockGrants.value = {root: null};
        render(<Stores/>, {wrapper: MemoryRouter});
        await table();
        fireEvent.click(screen.getByRole('button', {name: 'Add store'}));
        const wizard = await screen.findByRole('dialog', {name: 'New store'});
        expect(wizard).toHaveAttribute('data-nodes', 'n1 n2');
        items = [...STORES, {store: 'tar3', type: 'tar', url: '/srv', share: ['*']}];
        fireEvent.click(within(wizard).getByRole('button', {name: 'save tar3'}));
        await waitFor(() => expect(screen.getByTestId('store-panel')).toHaveTextContent('tar3'));
        expect(row('tar3')).not.toBeNull();
    });

    test('read again on each poll and each change of the cluster configuration, the panel kept; a failure keeping the rows, no error', async () => {
        render(<Stores/>, {wrapper: MemoryRouter});
        await table();
        fireEvent.click(row('tar1'));
        const runs = () => cell('tar1', 'Snapshots');
        expect(runs()).toHaveTextContent('6');
        items = STORES.map((s) => (s.store === 'tar1' ? {...s, stats: {...s.stats, runs: 7}} : s));
        await bump((c) => { c.poll[30_000] = 1; });
        await waitFor(() => expect(runs()).toHaveTextContent('7'));
        expect(screen.queryByText('Reading the stores')).toBeNull();
        items = STORES.filter((s) => s.store !== 'tar0');
        await bump((c) => { c.cluster += 1; });
        await waitFor(() => expect(row('tar0')).toBeNull());
        expect(screen.getByTestId('store-panel')).toHaveTextContent('tar1');

        const count = requests.length;
        global.fetch.mockImplementation(async (url) => {
            requests.push(String(url));
            return new Response(JSON.stringify({detail: 'down'}), {status: 500, headers: {'Content-Type': 'application/json'}});
        });
        await bump((c) => { c.poll[30_000] += 1; });
        await waitFor(() => expect(requests.length).toBe(count + 1));
        expect(refs()).toEqual(['tar1', TAR2]);
        expect(screen.queryByText(/Could not read the stores/)).toBeNull();
    });

    test('a store with no free space said: what its snapshots hold, a dash when nothing', async () => {
        items = [
            {store: 'tar4', type: 'tar', url: '/srv/tar4', share: [], stats: {runs: 2, objects: 1, logical_bytes: 3 * GiB, clusters: []}},
            {store: 'tar5', type: 'tar', url: '/srv/tar5', share: ['*'], stats: {runs: 0, objects: 0, logical_bytes: 0, clusters: []}},
        ];
        render(<Stores/>, {wrapper: MemoryRouter});
        await table();
        expect(cell('tar4', 'Saved')).toHaveTextContent('3 GiB');
        expect(cell('tar4', 'Free')).toHaveTextContent(/^–$/);
        expect(cell('tar5', 'Saved')).toHaveTextContent(/^–$/);
        // Serving no namespace: said.
        expect(cell('tar4', 'Shared with')).toHaveTextContent(/^none$/);
    });

    test('the stores not read: why said, no row, read again on demand', async () => {
        global.fetch.mockImplementation(async (url) => {
            requests.push(String(url));
            return new Response(JSON.stringify({detail: 'down'}), {status: 500, headers: {'Content-Type': 'application/json'}});
        });
        render(<Stores/>, {wrapper: MemoryRouter});
        expect(await screen.findByText(/Could not read the stores: .*down/)).toBeInTheDocument();
        await table();
        expect(refs()).toEqual([]);
        global.fetch.mockImplementation(async () => new Response(JSON.stringify({items}), {status: 200, headers: {'Content-Type': 'application/json'}}));
        fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
        await waitFor(() => expect(refs()).toHaveLength(3));
        expect(screen.queryByText(/Could not read the stores/)).toBeNull();
    });

    test('the nodes not read: the wizard opened all the same, no node to ask a per-node key of', async () => {
        mockGrants.value = {root: null};
        const daemon = global.fetch.getMockImplementation();
        global.fetch.mockImplementation(async (url) => (String(url) === '/api/node'
            ? new Response('down', {status: 500})
            : daemon(url)));
        render(<Stores/>, {wrapper: MemoryRouter});
        fireEvent.click(await screen.findByRole('button', {name: 'Add store'}));
        expect(await screen.findByRole('dialog', {name: 'New store'})).toHaveAttribute('data-nodes', '');
    });

    test('deleted from its panel: the panel closed, the list read until it is gone', async () => {
        render(<Stores/>, {wrapper: MemoryRouter});
        await table();
        fireEvent.click(row('tar1'));
        items = STORES.filter((s) => s.store !== 'tar1');
        fireEvent.click(within(screen.getByTestId('store-panel')).getByRole('button', {name: 'deleted'}));
        expect(screen.queryByTestId('store-panel')).toBeNull();
        await waitFor(() => expect(row('tar1')).toBeNull());
    });

    test('a store of an object, serving no namespace said, its nodes equally free: the first by name', async () => {
        items = [{store: 'test/store/s3', type: 'tar', url: '/srv/s3', stats: {runs: 1, objects: 1, clusters: []}, node_stats: {n2: {free_bytes: GiB}, n1: {free_bytes: GiB}, n3: {}}}];
        render(<Stores/>, {wrapper: MemoryRouter});
        await table();
        expect(cell('test/store/s3', 'Free')).toHaveTextContent('1 GiB n1');
        expect(cell('test/store/s3', 'Object')).toHaveTextContent(/^test\/store\/s3$/);
        expect(cell('test/store/s3', 'Shared with')).toHaveTextContent(/^none$/);
    });

    test('a store an object defines, a row of the object: selected, acted on as on the Objects page; opened, the object', async () => {
        items = [...STORES, {store: 'test/store/s3', type: 'tar', url: '/srv/s3', share: ['test']}];
        const Where = () => <output data-testid="where">{decodeURIComponent(useLocation().search)}</output>;
        render(<MemoryRouter initialEntries={['/stores']}><Stores/><Where/></MemoryRouter>);
        const list = await table();
        await waitFor(() => expect(row('test/store/s3')).not.toBeNull());
        const objectRow = row('test/store/s3');
        // A box for the object alone, none for a section of the cluster or of a sec, but the one selecting all; how to select said.
        expect(within(list.tBodies[0]).getAllByRole('checkbox')).toHaveLength(1);
        expect(within(row('tar1')).queryByRole('checkbox')).toBeNull();
        expect(within(row(TAR2)).queryByRole('checkbox')).toBeNull();
        expect(screen.getByText('Select objects to act on them')).toBeInTheDocument();
        fireEvent.click(within(objectRow).getByRole('checkbox', {name: 'Select object test/store/s3'}));
        expect(screen.getByText('1 selected')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', {name: 'Actions'}));
        const enabled = screen.getAllByRole('menuitem').filter((i) => !i.disabled).map((i) => i.textContent);
        expect(enabled.some((text) => /Delete/.test(text))).toBe(true);
        expect(enabled.some((text) => /Purge/.test(text))).toBe(true);
        expect(enabled.some((text) => /^Start/.test(text))).toBe(false);
        fireEvent.keyDown(document.activeElement, {key: 'Escape'});
        // The box ticked, the row not opened, but selected; the row clicked, its object.
        expect(screen.getByTestId('where')).not.toHaveTextContent('peek=');
        expect(screen.queryByTestId('store-panel')).toBeNull();
        expect(objectRow).toHaveAttribute('aria-current', 'true');
        fireEvent.click(objectRow);
        expect(screen.getByTestId('where')).toHaveTextContent('peek=object:test/store/s3');
        expect(screen.queryByTestId('store-panel')).toBeNull();
        // A store of a sec, a section: its own panel.
        fireEvent.click(row(TAR2));
        expect(screen.getByTestId('store-panel')).toHaveTextContent(TAR2);
    });

    test('root: a store of a section selected, of the cluster or of a sec, deleted from the configuration holding it; the list read again', async () => {
        mockGrants.value = {root: null};
        const writes = [];
        global.fetch.mockImplementation(async (url, init) => {
            const u = String(url);
            if (init?.method === 'PATCH') {
                writes.push(`PATCH ${decodeURIComponent(u)}`);
                return new Response(null, {status: 204});
            }
            if (u.startsWith('/api/cluster/config/file')) return new Response('[store#tar1]\ntype = tar\n\n[store#tar0]\ntype = tar\n', {status: 200});
            return new Response(JSON.stringify({items}), {status: 200, headers: {'Content-Type': 'application/json'}});
        });
        render(<MemoryRouter initialEntries={['/stores']}><Stores/></MemoryRouter>);
        const list = await table();
        // A box each, the store of a sec named by its sec.
        expect(within(list.tBodies[0]).getAllByRole('checkbox')).toHaveLength(3);
        fireEvent.click(within(row('tar1')).getByRole('checkbox', {name: 'Select tar1'}));
        fireEvent.click(within(row(TAR2)).getByRole('checkbox', {name: 'Select test/sec/stores store#tar2'}));
        expect(screen.queryByTestId('store-panel')).toBeNull();
        fireEvent.click(screen.getByRole('button', {name: 'Actions'}));
        fireEvent.click(screen.getByRole('menuitem', {name: /Delete/}));
        const dialog = screen.getByRole('dialog', {name: 'Delete 2 definitions?'});
        expect(dialog).toHaveTextContent('tar1, test/sec/stores store#tar2');
        fireEvent.click(within(dialog).getByRole('button', {name: 'Delete'}));
        await waitFor(() => expect(writes).toEqual([
            'PATCH /api/cluster/config?delete=store#tar1',
            'PATCH /api/object/path/test/sec/stores/config?delete=store#tar2',
        ]));
        items = [STORES[2]];
        await waitFor(() => expect(refs()).toEqual(['tar0']), {timeout: 3000});
    });

    test('not root: no box for a store of a section', async () => {
        render(<Stores/>, {wrapper: MemoryRouter});
        expect(within(await table()).queryByRole('checkbox')).toBeNull();
    });

    test('no store an object defines: no box, nothing to select said', async () => {
        render(<Stores/>, {wrapper: MemoryRouter});
        expect(within(await table()).queryByRole('checkbox')).toBeNull();
        expect(screen.queryByText('Select objects to act on them')).toBeNull();
    });

    test('an answer of no list: no store, the same read again', async () => {
        items = undefined;
        render(<Stores/>, {wrapper: MemoryRouter});
        expect(await screen.findByText('No store.')).toBeInTheDocument();
        items = [STORES[2]];
        await bump((c) => { c.poll[30_000] = 1; });
        await waitFor(() => expect(refs()).toEqual(['tar0']), {timeout: 3000});
        items = undefined;
        await bump((c) => { c.poll[30_000] += 1; });
        await waitFor(() => expect(refs()).toEqual([]));
        expect(screen.getByText('No store.')).toBeInTheDocument();
    });

    test('the panel closed, and the wizard cancelled: gone', async () => {
        mockGrants.value = {root: null};
        render(<Stores/>, {wrapper: MemoryRouter});
        await table();
        fireEvent.click(row('tar1'));
        fireEvent.click(within(screen.getByTestId('store-panel')).getByRole('button', {name: 'close'}));
        expect(screen.queryByTestId('store-panel')).toBeNull();
        expect(row('tar1')).not.toHaveAttribute('aria-current');
        fireEvent.click(screen.getByRole('button', {name: 'Add store'}));
        const wizard = await screen.findByRole('dialog', {name: 'New store'});
        fireEvent.click(within(wizard).getByRole('button', {name: 'cancel'}));
        expect(screen.queryByRole('dialog', {name: 'New store'})).toBeNull();
        expect(refs()).toEqual(['tar0', 'tar1', TAR2]);
    });

    // A column sorted on, by its title.
    const sortOn = (name) => fireEvent.click(within(screen.getByRole('columnheader', {name})).getByRole('button'));
    const sortOf = (name) => screen.getByRole('columnheader', {name}).getAttribute('aria-sort');

    test('sorted by the name at first; by a column, its title clicked, and back the other way', async () => {
        render(<Stores/>, {wrapper: MemoryRouter});
        await table();
        expect(sortOf('Name')).toBe('ascending');
        sortOn('Name');
        expect(refs()).toEqual([TAR2, 'tar1', 'tar0']);
        expect(sortOf('Name')).toBe('descending');
        // By the snapshots, as numbers: none counted yet, the least.
        sortOn('Snapshots');
        expect(refs()).toEqual(['tar0', 'tar1', TAR2]);
        expect(sortOf('Snapshots')).toBe('ascending');
        expect(sortOf('Name')).toBe('none');
        sortOn('Snapshots');
        expect(refs()).toEqual([TAR2, 'tar1', 'tar0']);
        expect(sortOf('Snapshots')).toBe('descending');
        // By where declared: the cluster's, none, before the sec.
        sortOn('Object');
        expect(refs()).toEqual(['tar0', 'tar1', TAR2]);
        // By the state: those not reached last.
        sortOn('State');
        expect(refs()[2]).toBe(TAR2);
        sortOn('State');
        expect(refs()[0]).toBe(TAR2);
    });

    test('a column unticked, gone, its cells with it; kept in the browser, read back; the column sorted on hidden, sorted on the name again', async () => {
        const columns = () => screen.getByRole('group', {name: 'Columns'});
        const box = (name) => within(columns()).getByRole('checkbox', {name});
        const {unmount} = render(<Stores/>, {wrapper: MemoryRouter});
        await table();
        expect(within(columns()).getAllByRole('checkbox').map((c) => [c.closest('label').textContent, c.checked, c.disabled]))
            .toEqual(ALL.map((name) => [name, true, name === 'Name']));
        sortOn('Snapshots');
        sortOn('Snapshots');
        expect(refs()).toEqual([TAR2, 'tar1', 'tar0']);
        fireEvent.click(box('Snapshots'));
        fireEvent.click(box('Latest'));
        fireEvent.click(box('URL'));
        expect(headers()).toEqual(['Name', 'Object', 'Type', 'Objects', 'Free', 'Saved', 'Incomplete', 'Shared with', 'State']);
        expect(cells('tar1')).toEqual(['tar1', '–', 'tar', '3', '10 GiB n2', '–', '1', 'every namespace', '–']);
        expect(refs()).toEqual(['tar0', 'tar1', TAR2]);
        expect(sortOf('Name')).toBe('ascending');
        expect(JSON.parse(localStorage.getItem('om3.columns'))).toEqual({stores: ['snapshots', 'latest', 'url']});
        unmount();
        reloadHiddenColumns();
        render(<Stores/>, {wrapper: MemoryRouter});
        await table();
        expect(headers()).toEqual(['Name', 'Object', 'Type', 'Objects', 'Free', 'Saved', 'Incomplete', 'Shared with', 'State']);
        fireEvent.click(within(columns()).getByRole('button', {name: 'Reset to default columns'}));
        expect(headers()).toEqual(ALL);
        expect(localStorage.getItem('om3.columns')).toBeNull();
    });

    test('none, some columns hidden: the empty row across those shown', async () => {
        items = [];
        localStorage.setItem('om3.columns', JSON.stringify({stores: ['latest', 'state']}));
        reloadHiddenColumns();
        render(<Stores/>, {wrapper: MemoryRouter});
        const empty = await screen.findByText('No store.');
        expect(empty.closest('td')).toHaveAttribute('colspan', '10');
    });
});
