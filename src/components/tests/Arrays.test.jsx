import React from 'react';
import {render, screen, fireEvent, waitFor, within, act} from '@testing-library/react';
import '@testing-library/jest-dom';
import {vi, describe, test, expect, beforeEach, afterEach} from 'vitest';
import {MemoryRouter, useLocation} from 'react-router-dom';
import Arrays from '../Arrays';
import {ArrayConfig, ArrayOverview} from '../ArrayPanel';
import {useMenuState} from '../../hooks/useSidebarAlerts';
import {reloadHiddenColumns} from '../../ui/components/column-choice';
import {useActionTracker} from '../../app/action-tracker';
import useEventStore from '../../hooks/useEventStore';

const mockGrants = vi.hoisted(() => ({value: {root: null}}));
vi.mock('../../hooks/useGrants', () => ({
    useGrants: () => mockGrants.value,
    // Undefined, the grants not read yet.
    useIsRoot: () => (mockGrants.value === undefined ? undefined : Object.prototype.hasOwnProperty.call(mockGrants.value, 'root')),
}));
// The panel and the wizard, on their own tested elsewhere: here, what they are given.
vi.mock('../RecordPanels', () => ({
    ArrayDetailPanel: ({name, onDeleted, onClose}) => (name ? (
        <div data-testid="array-panel">{name}<button onClick={() => onDeleted(name)}>deleted</button><button onClick={onClose}>close panel</button></div>
    ) : null),
}));
vi.mock('../SectionWizard', () => ({
    SectionWizard: ({section, items, nodes, onSaved, onClose}) => (
        <div role="dialog" aria-label="New array" data-section={section} data-taken={items.map((i) => i.name).join(' ')} data-nodes={nodes.join(' ')}>
            <button onClick={() => onSaved('xt1')}>save xt1</button>
            <button onClick={onClose}>cancel</button>
        </div>
    ),
}));
const mockPeek = vi.hoisted(() => vi.fn());
vi.mock('../../app/CrossLink', () => ({
    // As the real one, the click stopped there: the row under it not opened.
    CrossLink: ({kind, id, children}) => <button onClick={(e) => { e.stopPropagation(); mockPeek(kind, id); }}>{children}</button>,
}));

const CONFIG = `[array#pure1]
type = pure
api = https://pure1.example.com/api
client_id = 1234
secret = ********

[array#emc1]
type = symmetrix
symcli_connect = emc1_conn

[pool#gold]
type = pure
array = pure1

[pool#silver]
type = pure
array@n1 = pure1
`;

describe('Arrays', () => {
    let items;
    // The configuration as read now, or a failure to read it.
    let config;
    let fails;
    let nodesFail;
    // The writes asked, a method and a URL each.
    let writes;

    beforeEach(() => {
        mockGrants.value = {root: null};
        items = [{name: 'emc1', type: 'symmetrix'}, {name: 'pure1', type: 'pure'}];
        config = CONFIG;
        fails = false;
        nodesFail = false;
        writes = [];
        vi.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
            const u = String(url);
            const json = (body) => new Response(JSON.stringify(body), {status: 200, headers: {'Content-Type': 'application/json'}});
            if (init?.method === 'PATCH' || init?.method === 'POST') {
                writes.push(`${init.method} ${decodeURIComponent(u)}`);
                return new Response(null, {status: 204});
            }
            if (u === '/api/node' && nodesFail) return new Response('down', {status: 500});
            if (u === '/api/node') return json({items: [{meta: {node: 'n1'}}, {meta: {node: 'n2'}}]});
            if (fails) return new Response('down', {status: 500});
            if (u === '/api/array') return json({kind: 'ArrayList', items});
            if (u.startsWith('/api/cluster/config/file?redact-secrets=')) return new Response(config, {status: 200});
            if (u.startsWith('/api/object/path/system/array/nas1/config/file?redact-secrets=true')) {
                return new Response('[DEFAULT]\nid = 1\ntype = freenas\napi = https://nas1.example.com/api/v1.0\nusername = admin\npassword = from . key password\n', {status: 200});
            }
            return new Response('not found', {status: 404});
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
        localStorage.clear();
        reloadHiddenColumns();
    });

    // The table, its rows by the array each is, a cell by the title of its column.
    const table = () => screen.findByRole('table', {name: 'Arrays'});
    const headers = () => screen.getAllByRole('columnheader').map((h) => h.textContent.replace(/[▲▼]/g, '').trim());
    const names = () => [...document.querySelectorAll('tr[data-array]')].map((r) => r.getAttribute('data-array'));
    const row = (name) => document.querySelector(`tr[data-array="${name}"]`);
    const cells = (name) => [...row(name).cells].map((c) => c.textContent);
    const cell = (name, column) => row(name).cells[headers().indexOf(column)];
    const add = () => fireEvent.click(screen.getByRole('button', {name: 'Add array'}));

    test('a row an array: its name and type, where it is reached, as whom, the pools on it; opening its panel', async () => {
        render(<Arrays/>, {wrapper: MemoryRouter});
        await table();
        // A box first, a section's as an object's.
        expect(headers()).toEqual(['', 'Name', 'Object', 'Type', 'Reached at', 'As', 'Pools on it']);
        expect(names()).toEqual(['emc1', 'pure1']);
        expect(cells('emc1')).toEqual(['', 'emc1', '–', 'symmetrix', 'emc1_conn', '–', 'No pool makes its disks on it.']);
        // Of the cluster configuration: no object, said hovered.
        expect(cell('emc1', 'Object').firstChild).toHaveAttribute('title', 'cluster configuration');
        // A pool naming it on one node only, on it all the same.
        expect(cells('pure1')).toEqual(['', 'pure1', '–', 'pure', 'https://pure1.example.com/api', '1234', 'goldsilver']);
        // A pool opened, its own panel, not the row's.
        fireEvent.click(within(cell('pure1', 'Pools on it')).getByRole('button', {name: 'gold'}));
        expect(mockPeek).toHaveBeenCalledWith('pool', 'gold');
        expect(screen.queryByTestId('array-panel')).toBeNull();
        fireEvent.click(row('pure1'));
        expect(screen.getByTestId('array-panel')).toHaveTextContent('pure1');
        expect(row('pure1')).toHaveAttribute('aria-current', 'true');
    });

    test('an array an object defines: its object in its row, its keywords read of its object', async () => {
        items = [...items, {name: 'nas1', type: 'freenas', path: 'system/array/nas1'}];
        render(<Arrays/>, {wrapper: MemoryRouter});
        await table();
        await waitFor(() => expect(names()).toEqual(['emc1', 'nas1', 'pure1']));
        // Its box first, then its facts.
        await waitFor(() => expect(cells('nas1')).toEqual(['', 'nas1', 'system/array/nas1', 'freenas', 'https://nas1.example.com/api/v1.0', 'admin', 'No pool makes its disks on it.']));
        fireEvent.click(within(cell('nas1', 'Object')).getByRole('button', {name: 'system/array/nas1'}));
        expect(mockPeek).toHaveBeenCalledWith('object', 'system/array/nas1');
    });

    test('an array an object defines, a row of the object: selected, acted on as on the Objects page; opened, the object', async () => {
        items = [...items, {name: 'nas1', type: 'freenas', path: 'system/array/nas1'}];
        const Where = () => <output data-testid="where">{decodeURIComponent(useLocation().search)}</output>;
        render(<MemoryRouter initialEntries={['/arrays']}><Arrays/><Where/></MemoryRouter>);
        await table();
        await waitFor(() => expect(row('nas1')).not.toBeNull());
        const objectRow = row('nas1');
        // A box each, a section's too; how to select said.
        expect(within(row('pure1')).getByRole('checkbox', {name: 'Select pure1'})).not.toBeChecked();
        expect(screen.getByText('Select objects to act on them')).toBeInTheDocument();
        fireEvent.click(within(objectRow).getByRole('checkbox', {name: 'Select object system/array/nas1'}));
        expect(screen.getByText('1 selected')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', {name: 'Actions'}));
        const enabled = screen.getAllByRole('menuitem').filter((i) => !i.disabled).map((i) => i.textContent);
        expect(enabled.some((text) => /Delete/.test(text))).toBe(true);
        expect(enabled.some((text) => /Purge/.test(text))).toBe(true);
        expect(enabled.some((text) => /^Start/.test(text))).toBe(false);
        fireEvent.keyDown(document.activeElement, {key: 'Escape'});
        // The box ticked, the row not opened, but selected; the row clicked, its object.
        expect(screen.getByTestId('where')).not.toHaveTextContent('peek=');
        expect(screen.queryByTestId('array-panel')).toBeNull();
        expect(objectRow).toHaveAttribute('aria-current', 'true');
        fireEvent.click(objectRow);
        expect(screen.getByTestId('where')).toHaveTextContent('peek=object:system/array/nas1');
        expect(screen.queryByTestId('array-panel')).toBeNull();
        // An array of a section, its own panel.
        fireEvent.click(row('pure1'));
        expect(screen.getByTestId('array-panel')).toHaveTextContent('pure1');
    });

    test('arrays of sections selected: deleted together, an object selected with them, a built-in one refused; the list read again', async () => {
        localStorage.setItem('authToken', 'token');
        useActionTracker.setState({tracked: []});
        items = [...items, {name: 'xt9', type: 'pure'}, {name: 'nas1', type: 'freenas', path: 'system/array/nas1'}];
        useMenuState.setState({objects: {'system/array/nas1': {avail: 'n/a'}}});
        useEventStore.setState({objectStatus: {'system/array/nas1': {avail: 'n/a'}}});
        render(<Arrays/>, {wrapper: MemoryRouter});
        await table();
        await waitFor(() => expect(names()).toEqual(['emc1', 'nas1', 'pure1', 'xt9']));
        fireEvent.click(within(row('emc1')).getByRole('checkbox', {name: 'Select emc1'}));
        // A section selected: no panel opened, the row selected; the menu deleting it alone.
        expect(screen.queryByTestId('array-panel')).toBeNull();
        expect(row('emc1')).toHaveAttribute('aria-current', 'true');
        fireEvent.click(within(row('nas1')).getByRole('checkbox', {name: 'Select object system/array/nas1'}));
        fireEvent.click(within(row('xt9')).getByRole('checkbox', {name: 'Select xt9'}));
        expect(screen.getByText('3 selected')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', {name: 'Actions'}));
        expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Delete']);
        fireEvent.click(screen.getByRole('menuitem', {name: /Delete/}));
        const dialog = screen.getByRole('dialog', {name: 'Delete 3 definitions?'});
        expect(dialog).toHaveTextContent('emc1, xt9');
        expect(dialog).toHaveTextContent('Their objects are deleted: system/array/nas1.');
        fireEvent.click(within(dialog).getByRole('button', {name: 'Delete'}));
        // xt9 is no section of the configuration: built in, not asked.
        await waitFor(() => expect(writes).toEqual([
            'PATCH /api/cluster/config?delete=array#emc1',
            'POST /api/object/path/system/array/nas1/action/delete',
        ]));
        await waitFor(() => expect(useActionTracker.getState().tracked.map((e) => [e.subject, e.state]).sort()).toEqual([
            ['emc1', 'succeeded'], ['system/array/nas1', 'succeeded'], ['xt9', 'refused'],
        ]));
        expect(useActionTracker.getState().tracked.find((e) => e.subject === 'xt9').error).toBe('built in: no section defines it');
        expect(screen.queryByText('3 selected')).toBeNull();
        // The list read again until emc1 is gone.
        items = items.filter((a) => a.name !== 'emc1');
        await waitFor(() => expect(names()).toEqual(['nas1', 'pure1', 'xt9']), {timeout: 3000});
        useMenuState.setState({objects: {}});
        useEventStore.setState({objectStatus: {}});
    });

    test('the delete of sections cancelled: nothing written, the selection kept', async () => {
        render(<Arrays/>, {wrapper: MemoryRouter});
        await table();
        fireEvent.click(screen.getByRole('checkbox', {name: 'Select all objects'}));
        expect(screen.getByText('2 selected')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', {name: 'Actions'}));
        fireEvent.click(screen.getByRole('menuitem', {name: /Delete/}));
        const dialog = screen.getByRole('dialog', {name: 'Delete 2 definitions?'});
        expect(within(dialog).queryByText(/Their objects/)).toBeNull();
        fireEvent.click(within(dialog).getByRole('button', {name: 'Cancel'}));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(writes).toEqual([]);
        expect(screen.getByText('2 selected')).toBeInTheDocument();
    });

    test('the overview of an array an object defines: its object linked, its keywords of it; its configuration there', async () => {
        items = [...items, {name: 'nas1', type: 'freenas', path: 'system/array/nas1'}];
        useMenuState.setState({objects: {'system/array/nas1': {avail: 'n/a'}}});
        try {
            render(<ArrayOverview name="nas1"/>, {wrapper: MemoryRouter});
            const object = await screen.findByRole('button', {name: 'system/array/nas1'});
            expect(within(object.closest('dl')).getAllByRole('definition').map((d) => d.textContent))
                .toEqual(['freenas', 'system/array/nas1', 'https://nas1.example.com/api/v1.0', 'admin', 'No pool makes its disks on it.']);
            fireEvent.click(object);
            expect(mockPeek).toHaveBeenCalledWith('object', 'system/array/nas1');
            render(<ArrayConfig name="nas1"/>, {wrapper: MemoryRouter});
            expect(screen.getByText('Configured in its array object:')).toBeInTheDocument();
        } finally {
            useMenuState.setState({objects: {}});
        }
    });

    test('added from its button, in the wizard of an array section, the names taken said', async () => {
        render(<Arrays/>, {wrapper: MemoryRouter});
        await table();
        add();
        const wizard = await screen.findByRole('dialog', {name: 'New array'});
        expect(wizard).toHaveAttribute('data-section', 'array');
        expect(wizard).toHaveAttribute('data-taken', 'emc1 pure1');
        expect(wizard).toHaveAttribute('data-nodes', 'n1 n2');
        // Written: the list read until it holds it, its panel opened.
        items = [...items, {name: 'xt1', type: 'xtremio'}];
        fireEvent.click(screen.getByRole('button', {name: 'save xt1'}));
        await waitFor(() => expect(screen.getByTestId('array-panel')).toHaveTextContent('xt1'));
        await waitFor(() => expect(names()).toContain('xt1'));
    });

    test('none declared, said', async () => {
        items = [];
        render(<Arrays/>, {wrapper: MemoryRouter});
        expect(await screen.findByText('No array: the cluster configuration declares none.')).toBeInTheDocument();
    });

    test('the grants not read yet: waited for, root only not said, nothing asked of the daemon', () => {
        mockGrants.value = undefined;
        render(<Arrays/>, {wrapper: MemoryRouter});
        expect(screen.getByRole('status', {name: 'Reading the arrays'})).toBeInTheDocument();
        expect(screen.queryByText(/needs the root grant/)).toBeNull();
        expect(fetch).not.toHaveBeenCalled();
    });

    test('root only: said, nothing asked of the daemon', () => {
        mockGrants.value = {};
        render(<Arrays/>, {wrapper: MemoryRouter});
        expect(screen.getByText(/needs the root grant/)).toBeInTheDocument();
        expect(fetch).not.toHaveBeenCalled();
    });

    test('its overview: its type, where it is reached, as whom, the pools on it opening their panel', async () => {
        render(<ArrayOverview name="pure1"/>, {wrapper: MemoryRouter});
        const pool = await screen.findByRole('button', {name: 'gold'});
        const facts = pool.closest('dl');
        expect(within(facts).getAllByRole('definition').map((d) => d.textContent))
            .toEqual(['pure', 'cluster configuration', 'https://pure1.example.com/api', '1234', 'goldsilver']);
        fireEvent.click(pool);
        expect(mockPeek).toHaveBeenCalledWith('pool', 'gold');
    });

    test('its overview, an array gone: said', async () => {
        render(<ArrayOverview name="gone"/>, {wrapper: MemoryRouter});
        expect(await screen.findByText('No array gone.')).toBeInTheDocument();
    });

    // The cluster configuration changed, as the stream of the menu says it.
    const changed = () => act(() => useMenuState.setState({clusterConfig: {changed: Math.random()}}));
    const configReads = () => fetch.mock.calls.filter(([url]) => String(url).startsWith('/api/cluster/config/file')).length;

    test('read again as the cluster configuration changes: an array and a pool added elsewhere shown', async () => {
        render(<Arrays/>, {wrapper: MemoryRouter});
        await table();
        items = [...items, {name: 'xt1', type: 'xtremio'}];
        config = CONFIG.concat('\n[pool#bronze]\ntype = pure\narray = pure1\n');
        changed();
        await waitFor(() => expect(names()).toEqual(['emc1', 'pure1', 'xt1']));
        expect(cell('pure1', 'Pools on it')).toHaveTextContent('bronzegoldsilver');
    });

    test('a failed read again keeps the rows shown, no error', async () => {
        render(<Arrays/>, {wrapper: MemoryRouter});
        await table();
        fails = true;
        const before = configReads();
        changed();
        await waitFor(() => expect(configReads()).toBeGreaterThan(before));
        await act(async () => {});
        expect(names()).toEqual(['emc1', 'pure1']);
        expect(screen.queryByText(/Could not read the arrays/)).toBeNull();
    });

    test('its overview read again as the cluster configuration changes, kept on a failure', async () => {
        render(<ArrayOverview name="pure1"/>, {wrapper: MemoryRouter});
        await screen.findByRole('button', {name: 'gold'});
        config = CONFIG.replace('api = https://pure1.example.com/api', 'api = https://pure2.example.com/api');
        changed();
        expect(await screen.findByText('https://pure2.example.com/api')).toBeInTheDocument();
        fails = true;
        const before = configReads();
        changed();
        await waitFor(() => expect(configReads()).toBeGreaterThan(before));
        await act(async () => {});
        expect(screen.getByText('https://pure2.example.com/api')).toBeInTheDocument();
        expect(screen.queryByText(/Could not read the arrays/)).toBeNull();
    });

    test('its overview, an array no pool names: said so', async () => {
        render(<ArrayOverview name="emc1"/>, {wrapper: MemoryRouter});
        expect(await screen.findByText('No pool makes its disks on it.')).toBeInTheDocument();
        expect(screen.queryByRole('button')).toBeNull();
    });

    test('its configuration, root deleting it: told how many pools still name it, before', async () => {
        render(<ArrayConfig name="pure1"/>, {wrapper: MemoryRouter});
        fireEvent.click(await screen.findByRole('button', {name: 'Delete the array'}));
        const dialog = screen.getByRole('dialog', {name: 'Delete the array pure1?'});
        // gold on every node, silver on n1: both still name it.
        expect(await within(dialog).findByText('2 pools still name it: their volumes can no longer get disks.')).toBeInTheDocument();
    });

    test('its configuration modified in the array wizard: the arrays there are, their names taken', async () => {
        render(<ArrayConfig name="pure1"/>, {wrapper: MemoryRouter});
        fireEvent.click(await screen.findByRole('button', {name: 'Modify the array pure1 in the wizard'}));
        const wizard = await screen.findByRole('dialog', {name: 'New array'});
        expect(wizard).toHaveAttribute('data-section', 'array');
        expect(wizard).toHaveAttribute('data-taken', 'emc1 pure1');
        expect(wizard).toHaveAttribute('data-nodes', 'n1 n2');
    });

    test('the nodes not read: the wizard opened all the same, no node to ask a per-node key of', async () => {
        nodesFail = true;
        render(<Arrays/>, {wrapper: MemoryRouter});
        await table();
        add();
        const wizard = await screen.findByRole('dialog', {name: 'New array'});
        expect(wizard).toHaveAttribute('data-nodes', '');
    });

    test('added, the list not read again: no panel opened, the rows kept', async () => {
        render(<Arrays/>, {wrapper: MemoryRouter});
        await table();
        add();
        await screen.findByRole('dialog', {name: 'New array'});
        fails = true;
        const before = fetch.mock.calls.filter(([url]) => url === '/api/array').length;
        fireEvent.click(screen.getByRole('button', {name: 'save xt1'}));
        // Read once by the wait, failing, then once again by the page.
        await waitFor(() => expect(fetch.mock.calls.filter(([url]) => url === '/api/array').length).toBeGreaterThanOrEqual(before + 2));
        await act(async () => {});
        expect(screen.queryByRole('dialog', {name: 'New array'})).toBeNull();
        expect(screen.queryByTestId('array-panel')).toBeNull();
        expect(names()).toEqual(['emc1', 'pure1']);
    });

    test('the arrays not read: why said, read again on demand', async () => {
        fails = true;
        render(<Arrays/>, {wrapper: MemoryRouter});
        expect(await screen.findByText(/Could not read the arrays/)).toBeInTheDocument();
        fails = false;
        fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
        await table();
        await waitFor(() => expect(names()).toEqual(['emc1', 'pure1']));
        expect(screen.queryByText(/Could not read the arrays/)).toBeNull();
    });

    test('deleted from its panel: the panel closed, the list read until it is gone', async () => {
        render(<Arrays/>, {wrapper: MemoryRouter});
        await table();
        fireEvent.click(row('pure1'));
        items = items.filter((a) => a.name !== 'pure1');
        fireEvent.click(within(screen.getByTestId('array-panel')).getByRole('button', {name: 'deleted'}));
        expect(screen.queryByTestId('array-panel')).toBeNull();
        await waitFor(() => expect(names()).toEqual(['emc1']));
    });

    test('the last one deleted, the daemon answering no list: the panel closed, none said', async () => {
        items = [{name: 'pure1', type: 'pure'}];
        render(<Arrays/>, {wrapper: MemoryRouter});
        await table();
        fireEvent.click(row('pure1'));
        items = null;
        fireEvent.click(within(screen.getByTestId('array-panel')).getByRole('button', {name: 'deleted'}));
        expect(await screen.findByText('No array: the cluster configuration declares none.')).toBeInTheDocument();
        expect(screen.queryByTestId('array-panel')).toBeNull();
    });

    test('its panel closed: no array selected', async () => {
        render(<Arrays/>, {wrapper: MemoryRouter});
        await table();
        fireEvent.click(row('pure1'));
        fireEvent.click(screen.getByRole('button', {name: 'close panel'}));
        expect(screen.queryByTestId('array-panel')).toBeNull();
        expect(row('pure1')).not.toHaveAttribute('aria-current');
    });

    test('the wizard cancelled: closed, nothing added', async () => {
        render(<Arrays/>, {wrapper: MemoryRouter});
        await table();
        add();
        await screen.findByRole('dialog', {name: 'New array'});
        fireEvent.click(screen.getByRole('button', {name: 'cancel'}));
        expect(screen.queryByRole('dialog', {name: 'New array'})).toBeNull();
        expect(names()).toEqual(['emc1', 'pure1']);
    });

    // A column sorted on, by its title.
    const sortOn = (name) => fireEvent.click(screen.getByRole('button', {name}));
    const sortOf = (name) => screen.getByRole('columnheader', {name}).getAttribute('aria-sort');

    test('sorted by the name at first; by a column, its title clicked, and back the other way', async () => {
        items = [...items, {name: 'xt1', type: 'xtremio'}];
        render(<Arrays/>, {wrapper: MemoryRouter});
        await table();
        await waitFor(() => expect(names()).toEqual(['emc1', 'pure1', 'xt1']));
        expect(sortOf('Name')).toBe('ascending');
        sortOn('Name');
        expect(names()).toEqual(['xt1', 'pure1', 'emc1']);
        expect(sortOf('Name')).toBe('descending');
        sortOn('Type');
        expect(names()).toEqual(['pure1', 'emc1', 'xt1']);
        expect(sortOf('Type')).toBe('ascending');
        expect(sortOf('Name')).toBe('none');
        sortOn('Type');
        expect(names()).toEqual(['xt1', 'emc1', 'pure1']);
        expect(sortOf('Type')).toBe('descending');
        // By how many pools: none on two, the name then.
        sortOn('Pools on it');
        expect(names()).toEqual(['emc1', 'xt1', 'pure1']);
        sortOn('Pools on it');
        expect(names()).toEqual(['pure1', 'xt1', 'emc1']);
    });

    test('a column unticked, gone, its cells with it; kept in the browser, read back; the column sorted on hidden, sorted on the name again', async () => {
        const columns = () => screen.getByRole('group', {name: 'Columns'});
        const box = (name) => within(columns()).getByRole('checkbox', {name});
        const {unmount} = render(<Arrays/>, {wrapper: MemoryRouter});
        await table();
        expect(within(columns()).getAllByRole('checkbox').map((c) => [c.closest('label').textContent, c.checked, c.disabled]))
            .toEqual([['Name', true, true], ['Object', true, false], ['Type', true, false], ['Reached at', true, false], ['As', true, false], ['Pools on it', true, false]]);
        sortOn('Type');
        expect(names()).toEqual(['pure1', 'emc1']);
        fireEvent.click(box('Type'));
        fireEvent.click(box('As'));
        expect(headers()).toEqual(['', 'Name', 'Object', 'Reached at', 'Pools on it']);
        expect(cells('pure1')).toEqual(['', 'pure1', '–', 'https://pure1.example.com/api', 'goldsilver']);
        expect(names()).toEqual(['emc1', 'pure1']);
        expect(sortOf('Name')).toBe('ascending');
        expect(JSON.parse(localStorage.getItem('om3.columns'))).toEqual({arrays: ['type', 'user']});
        unmount();
        reloadHiddenColumns();
        render(<Arrays/>, {wrapper: MemoryRouter});
        await table();
        expect(headers()).toEqual(['', 'Name', 'Object', 'Reached at', 'Pools on it']);
        fireEvent.click(within(columns()).getByRole('button', {name: 'Reset to default columns'}));
        expect(headers()).toEqual(['', 'Name', 'Object', 'Type', 'Reached at', 'As', 'Pools on it']);
        expect(localStorage.getItem('om3.columns')).toBeNull();
    });

    test('none, some columns hidden: the empty row across those shown', async () => {
        items = [];
        localStorage.setItem('om3.columns', JSON.stringify({arrays: ['user', 'pools']}));
        reloadHiddenColumns();
        render(<Arrays/>, {wrapper: MemoryRouter});
        const empty = await screen.findByText('No array: the cluster configuration declares none.');
        expect(empty.closest('td')).toHaveAttribute('colspan', '4');
    });
});
