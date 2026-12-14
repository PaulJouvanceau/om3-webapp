import React from 'react';
import {cleanup, render, screen, fireEvent, waitFor, within} from '@testing-library/react';
import {MemoryRouter, useLocation} from 'react-router-dom';
import {vi} from 'vitest';
import {NamespaceObjects, useNamespaceObjectTabs} from '../NamespaceObjects';
import useEventStore from '../../hooks/useEventStore';
import {clearGrants} from '../../hooks/useGrants';

// The name of a menu entry: its label, without what it does under it.
const entryName = (item) => (item.getAttribute('aria-labelledby')
    ? document.getElementById(item.getAttribute('aria-labelledby')).textContent
    : item.textContent);

vi.mock('../../hooks/useKeyStats', () => ({
    useKeyStats: (path) => (path === 'prod/cfg/app' ? {count: 2, size: 2048}
        : path === 'prod/registry/hub' ? {count: 1, size: 190} : undefined),
    useDatastore: (path) => (path === 'prod/registry/hub' ? {keys: 1, size: 190, share: ['dev', 'test']} : undefined),
}));

const OBJECTS = {
    'prod/svc/web': {avail: 'up', orchestrate: 'ha', topology: 'failover'},
    'prod/svc/api': {avail: 'down', overall: 'warn', orchestrate: 'no', topology: 'flex', flex: {min: 1, max: 3, target: 2}},
    'prod/vol/data': {avail: 'up'},
    'prod/cfg/app': {avail: 'n/a'},
    'prod/sec/tls': {avail: 'n/a'},
    'prod/usr/bob': {avail: 'n/a'},
    'prod/': {avail: 'n/a'},
    'dev/svc/x': {avail: 'up'},
};

beforeEach(() => {
    localStorage.setItem('authToken', 'tok');
    global.fetch = vi.fn(async () => new Response('{}', {status: 200}));
    useEventStore.setState({objectStatus: structuredClone(OBJECTS), objectInstanceStatus: {}, instanceMonitor: {}});
});

const Search = () => <span data-testid="search">{useLocation().search}</span>;
const renderList = (list) => render(
    <MemoryRouter initialEntries={['/objects?list=namespaces']}>
        <NamespaceObjects namespace="prod" list={list}/>
        <Search/>
    </MemoryRouter>,
);
const Tabs = ({namespace}) => (
    <ul>{useNamespaceObjectTabs(namespace).map((tab) => <li key={tab.key}>{tab.label}{tab.badge}</li>)}</ul>
);
const rows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);
/** The cells of a row past its checkbox. */
const texts = (row) => within(row).getAllByRole('cell').slice(1).map((c) => c.textContent);
const headers = () => within(screen.getByRole('table')).getAllByRole('columnheader').slice(1).map((h) => h.textContent);

describe('NamespaceObjects', () => {
    test('a tab a kind, no users: the users are the cluster\'s; the namespace configuration a tab of its own', () => {
        render(<Tabs namespace="prod"/>);
        expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Services2!', 'Volumes1', 'Configs1', 'Secrets1']);
    });

    test('the services: name, orchestrate, topology and status, as in the objects table', () => {
        renderList('services');
        expect(screen.getByRole('table', {name: 'Services of prod'})).toBeInTheDocument();
        expect(headers()).toEqual(['Object', 'Orchestrate', 'Topology', 'Status']);
        expect(rows().map((r) => texts(r)[0])).toEqual(['api', 'web']);
        expect(texts(rows()[1])).toEqual(['web', 'ha', 'failover', 'up']);
        // The flex parameters badged, the status in its tint, degraded marked.
        expect(texts(rows()[0])[2]).toBe('flex1-3 · 2');
        const status = within(rows()[0]).getAllByRole('cell')[4];
        expect(status.querySelector('[data-state]')).toHaveClass('text-state-down');
        expect(within(status).getByRole('img', {name: 'Degraded'})).toBeInTheDocument();
    });

    test('the configurations: name, keys and their size', () => {
        renderList('configs');
        expect(headers()).toEqual(['Object', 'Keys', 'Size', 'Shared with']);
        // Shared with no namespace but its own: a dash.
        expect(rows().map(texts)).toEqual([['app', '2', '2 KiB', '–']]);
        // Each title over its values: both aligned left, the number of keys read as such.
        const titles = within(screen.getByRole('table')).getAllByRole('columnheader').slice(1);
        const cells = within(rows()[0]).getAllByRole('cell').slice(1);
        for (const [i, title] of titles.entries()) {
            expect(title).toHaveClass('text-left');
            expect(title).not.toHaveClass('text-right');
            expect(cells[i]).toHaveClass('text-left');
            expect(cells[i]).not.toHaveClass('text-right');
        }
    });

    test('the registries and the stores a tab only in a namespace holding some', () => {
        useEventStore.setState({objectStatus: {
            ...structuredClone(OBJECTS),
            'prod/registry/hub': {registry: {server: 'registry.example.com:5000', username: 'puller'}},
            'prod/store/backup': {store: {type: 'tar', url: '/srv/backup'}},
        }});
        render(<Tabs namespace="prod"/>);
        expect(screen.getAllByRole('listitem').map((li) => li.textContent))
            .toEqual(['Services2!', 'Volumes1', 'Configs1', 'Secrets1', 'Registries1', 'Stores1']);
    });

    test('a registry: its server and user, then its keys and the namespaces it is shared with', () => {
        useEventStore.setState({objectStatus: {
            'prod/registry/hub': {registry: {server: 'registry.example.com:5000', username: 'puller'}},
        }});
        renderList('registries');
        expect(headers()).toEqual(['Object', 'Server', 'Username', 'Keys', 'Size', 'Shared with']);
        expect(rows().map(texts)).toEqual([['hub', 'registry.example.com:5000', 'puller', '1', '190 B', 'dev, test']]);
    });

    test('a store: its type and its url, a store of no keys nor share dashes', () => {
        useEventStore.setState({objectStatus: {'prod/store/backup': {store: {type: 'tar', url: '/srv/backup'}}}});
        renderList('stores');
        expect(headers()).toEqual(['Object', 'Type', 'URL', 'Keys', 'Size', 'Shared with']);
        expect(rows().map(texts)).toEqual([['backup', 'tar', '/srv/backup', '–', '–', '–']]);
    });

    test('the name of an object a badge opening it over the view; the row opens nothing', () => {
        renderList('services');
        fireEvent.click(within(rows()[1]).getAllByRole('cell')[2]);
        expect(screen.getByTestId('search')).not.toHaveTextContent('peek=');
        fireEvent.click(within(rows()[1]).getByRole('button', {name: 'web'}));
        expect(screen.getByTestId('search')).toHaveTextContent('peek=object%3Aprod%2Fsvc%2Fweb');
    });

    test('none of a kind: said so', () => {
        useEventStore.setState({objectStatus: {'prod/svc/web': {avail: 'up'}}});
        renderList('secrets');
        expect(screen.getByText('No secrets in prod.')).toBeInTheDocument();
    });

    test('objects selected, acted on from the Actions menu, as on the Objects page', async () => {
        renderList('services');
        expect(screen.getByText('Select objects to act on them')).toBeInTheDocument();
        // A checkbox selects, it does not open the object.
        fireEvent.click(screen.getByRole('checkbox', {name: 'Select object prod/svc/web'}));
        expect(screen.getByTestId('search')).not.toHaveTextContent('peek=');
        fireEvent.click(screen.getByRole('checkbox', {name: 'Select object prod/svc/api'}));
        expect(screen.getByText('2 selected')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', {name: 'Actions'}));
        fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', {name: /^Freeze$/i}));
        const dialog = await screen.findByRole('dialog');
        const confirm = within(dialog).queryByRole('checkbox');
        if (confirm) fireEvent.click(confirm);
        fireEvent.click(within(dialog).getByRole('button', {name: /confirm/i}));
        await waitFor(() => expect(global.fetch).toHaveBeenCalledWith('/api/object/path/prod/svc/web/action/freeze', expect.any(Object)));
        expect(global.fetch).toHaveBeenCalledWith('/api/object/path/prod/svc/api/action/freeze', expect.any(Object));
        // What comes of it, the actions tray says: no message of the list's own.
        expect(screen.queryByText(/requested on 2 objects/)).not.toBeInTheDocument();
        // Done, the selection is cleared.
        await waitFor(() => expect(screen.getByText('Select objects to act on them')).toBeInTheDocument());
    });

    test('all of a kind selected at once; keys only deleted, purged or aborted', async () => {
        renderList('configs');
        fireEvent.click(screen.getByRole('checkbox', {name: 'Select all the Configs'}));
        expect(screen.getByRole('checkbox', {name: 'Select object prod/cfg/app'})).toBeChecked();
        fireEvent.click(screen.getByRole('button', {name: 'Actions'}));
        const items = within(await screen.findByRole('menu')).getAllByRole('menuitem').map((item) => entryName(item).trim().toLowerCase());
        expect(items).toContain('delete');
        expect(items.every((item) => ['abort', 'delete', 'purge'].includes(item))).toBe(true);
    });

    test('an object unchecked, or all unchecked at once: no longer selected', () => {
        renderList('services');
        const web = screen.getByRole('checkbox', {name: 'Select object prod/svc/web'});
        fireEvent.click(web);
        expect(screen.getByText('1 selected')).toBeInTheDocument();
        fireEvent.click(web);
        expect(web).not.toBeChecked();
        expect(screen.getByText('Select objects to act on them')).toBeInTheDocument();
        const all = screen.getByRole('checkbox', {name: 'Select all the Services'});
        fireEvent.click(all);
        expect(screen.getByText('2 selected')).toBeInTheDocument();
        fireEvent.click(all);
        expect(screen.getByRole('checkbox', {name: 'Select object prod/svc/api'})).not.toBeChecked();
        expect(screen.getByText('Select objects to act on them')).toBeInTheDocument();
    });

    describe('the pools and the networks of the system namespace', () => {
        const SYSTEM = {
            'system/svc/dns': {avail: 'up', orchestrate: 'ha', topology: 'flex'},
            'system/pool/webapp-demo': {scope: ['n1'], orchestrate: 'no', topology: 'failover'},
            'system/pool/gone': {scope: ['n1']},
            'system/network/webapp-demo': {scope: ['n1']},
        };
        const POOLS = {items: [{name: 'webapp-demo', path: 'system/pool/webapp-demo', type: 'directory', volume_count: 2, size: 200, used: 50, head: '/srv/pool'}]};
        const NETWORKS = {items: [{name: 'webapp-demo', path: 'system/network/webapp-demo', type: 'bridge', network: '10.99.0.0/24', size: 256, used: 128}]};
        const renderSystem = (list) => render(
            <MemoryRouter>
                <NamespaceObjects namespace="system" list={list}/>
            </MemoryRouter>,
        );
        beforeEach(() => {
            useEventStore.setState({objectStatus: structuredClone(SYSTEM), objectInstanceStatus: {}, instanceMonitor: {}});
            global.fetch = vi.fn(async (url) => new Response(JSON.stringify(String(url).endsWith('/api/pool') ? POOLS
                : String(url).endsWith('/api/network') ? NETWORKS : {}), {status: 200}));
        });
        const reads = (path) => global.fetch.mock.calls.filter(([url]) => String(url).endsWith(path)).length;

        test('a tab each, in the namespace holding some only', () => {
            render(<Tabs namespace="system"/>);
            expect(screen.getAllByRole('listitem').map((li) => li.textContent))
                .toEqual(['Services1', 'Volumes0', 'Configs0', 'Secrets0', 'Pools2', 'Networks1']);
        });

        test('the pools: their type, volumes, usage and head as the pools list says them; no orchestrate, topology nor status', async () => {
            renderSystem('pools');
            expect(headers()).toEqual(['Object', 'Type', 'Volume count', 'Usage', 'Head']);
            await waitFor(() => expect(rows().map(texts)).toEqual([
                ['gone', '–', '–', 'N/A', '–'],
                ['webapp-demo', 'directory', '2', '25.0%', '/srv/pool'],
            ]));
            expect(reads('/api/pool')).toBeGreaterThan(0);
            expect(reads('/api/network')).toBe(0);
        });

        test('the networks: their type, range and usage', async () => {
            renderSystem('networks');
            expect(headers()).toEqual(['Object', 'Type', 'Network', 'Usage']);
            await waitFor(() => expect(rows().map(texts)).toEqual([['webapp-demo', 'bridge', '10.99.0.0/24', '50.0%']]));
            expect(reads('/api/pool')).toBe(0);
        });

        test('the services of the namespace read neither', async () => {
            renderSystem('services');
            await waitFor(() => expect(rows()).toHaveLength(1));
            expect(reads('/api/pool')).toBe(0);
            expect(reads('/api/network')).toBe(0);
        });

        test('selected, deleted, purged or aborted', async () => {
            renderSystem('pools');
            fireEvent.click(screen.getByRole('checkbox', {name: 'Select all the Pools'}));
            expect(screen.getByText('2 selected')).toBeInTheDocument();
            fireEvent.click(screen.getByRole('button', {name: 'Actions'}));
            const enabled = within(await screen.findByRole('menu')).getAllByRole('menuitem').filter((item) => !item.disabled);
            expect(enabled.map((item) => entryName(item).trim())).toEqual(['Abort', 'Delete', 'Purge']);
        });
    });
});

describe('NamespaceObjects, the arrays of the system namespace', () => {
    const SYSTEM = {
        'system/svc/dns': {avail: 'up', orchestrate: 'ha', topology: 'flex'},
        'system/array/xt': {scope: ['n1'], orchestrate: 'no', topology: 'failover'},
    };
    const ARRAYS = {items: [{name: 'xt', path: 'system/array/xt', type: 'pure'}]};
    const CLUSTER = '[pool#p1]\ntype = pure\narray = xt\n';
    const XT = '[DEFAULT]\ntype = pure\nurl = https://xt.example\nclient_id = app\n';
    const renderSystem = (list) => render(
        <MemoryRouter>
            <NamespaceObjects namespace="system" list={list}/>
        </MemoryRouter>,
    );
    const reads = (path) => global.fetch.mock.calls.filter(([url]) => String(url).endsWith(path)).length;
    beforeEach(() => {
        clearGrants();
        useEventStore.setState({objectStatus: structuredClone(SYSTEM), objectInstanceStatus: {}, instanceMonitor: {}});
        global.fetch = vi.fn(async (url) => {
            const u = String(url);
            const body = u.endsWith('/api/array') ? JSON.stringify(ARRAYS)
                : u.endsWith('/auth/whoami') ? JSON.stringify({grant: {root: null}})
                : u.startsWith('/api/cluster/config/file') ? CLUSTER
                : u.includes('/system/array/xt/config/file') ? XT : '{}';
            return new Response(body, {status: 200});
        });
    });
    afterEach(() => clearGrants());

    test('a tab, in the namespace holding some only', () => {
        render(<Tabs namespace="system"/>);
        expect(screen.getAllByRole('listitem').map((li) => li.textContent))
            .toEqual(['Services1', 'Volumes0', 'Configs0', 'Secrets0', 'Arrays1']);
        cleanup();
        render(<Tabs namespace="prod"/>);
        expect(screen.queryByText(/^Arrays/)).not.toBeInTheDocument();
    });

    test('the arrays: their type, endpoint, user, pools and keys, as the Objects page shows them', async () => {
        renderSystem('arrays');
        expect(headers()).toEqual(['Object', 'Type', 'Reached at', 'Username', 'Pools', 'Keys']);
        await waitFor(() => expect(rows().map(texts)).toEqual([['xt', 'pure', 'https://xt.example', 'app', 'p1', '–']]));
        expect(reads('/api/array')).toBeGreaterThan(0);
    });

    test('not root: nothing asked of the arrays, dashes', async () => {
        global.fetch.mockImplementation(async (url) => new Response(String(url).endsWith('/auth/whoami') ? JSON.stringify({grant: {}}) : '{}', {status: 200}));
        renderSystem('arrays');
        await waitFor(() => expect(rows().map(texts)).toEqual([['xt', '–', '–', '–', '–', '–']]));
        expect(reads('/api/array')).toBe(0);
    });
});
