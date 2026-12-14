import React from 'react';
import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import {MemoryRouter, useLocation} from 'react-router-dom';
import {vi} from 'vitest';
import {PeekPanel} from '../PeekPanel';

// The record contents, tested on their own: here, what each panel hands them.
vi.mock('../ObjectDetails', () => ({
    default: ({path, embedded, overview}) => (
        <div data-testid="object-details" data-embedded={String(embedded)}>{path}{overview}</div>
    ),
}));
// The board is tested on its own: here, what a click on the value of a resource on a node opens.
vi.mock('../ObjectStatus', () => ({default: ({path, openCell, linkNode, linkResource, onOrchestrationLogs}) => (
    <div data-testid="object-status">
        {path}
        <button type="button" onClick={() => openCell('fs#1', 'n2')}>fs#1 on n2</button>
        <span data-testid="node-link">{linkNode('node1')}</span>
        <span data-testid="resource-link">{linkResource('fs#1')}</span>
        <button type="button" onClick={() => onOrchestrationLogs('0cbb5d5e')}>orchestration logs</button>
    </div>
)}));
vi.mock('../ObjectConfig', () => ({default: ({path}) => <div data-testid="object-config">{path}</div>}));
// The locks of the cluster are tested on their own: here, where they show.
vi.mock('../ClusterLocks', () => ({ClusterLocks: () => <div data-testid="cluster-locks">locks</div>}));
vi.mock('../ClusterTombstones', () => ({ClusterTombstones: () => <div data-testid="cluster-tombstones">tombstones</div>}));
vi.mock('../ObjectSnapshots', async (importOriginal) => ({
    ...(await importOriginal()),
    ObjectSnapshots: ({path}) => <div data-testid="object-snapshots">{path}</div>,
}));
// The capacity tab is tested on its own: here, the object and the nodes it is shown for.
vi.mock('../ObjectCapacity', () => ({
    CAPACITY_KINDS: ['svc', 'vol'],
    ObjectCapacity: ({path, nodes}) => <div data-testid="object-capacity">{`${path} on ${nodes.join('+')}`}</div>,
}));
vi.mock('../ObjectTabs', () => ({
    ObjectResources: ({path}) => <div data-testid="object-resources">{path}</div>,
    ObjectSchedules: ({path}) => <div data-testid="object-schedules">{path}</div>,
}));
vi.mock('../InstanceRecord', async (importOriginal) => ({
    ...(await importOriginal()),
    ObjectUsage: ({path}) => <div data-testid="object-usage">{path}</div>,
}));
vi.mock('../ClusterUsage', () => ({ClusterUsage: () => <div data-testid="cluster-usage">usage of the cluster</div>}));
vi.mock('../VolumeFiles', async (importOriginal) => ({
    ...(await importOriginal()),
    VolumeFiles: ({path}) => <div data-testid="volume-files">{path}</div>,
}));
// The nodes of the cluster, in their order: none read, unless a test says them.
const mockNodeOrder = vi.hoisted(() => ({value: null}));
vi.mock('../../hooks/useClusterNodeOrder', () => ({useClusterNodeOrder: () => mockNodeOrder.value}));
vi.mock('../NetworkDetails', () => ({default: ({name}) => <div data-testid="network-details">{name}</div>}));
vi.mock('../StorePanel', () => ({
    StoreOverview: ({name}) => <div data-testid="store-overview">{name}</div>,
    StoreSnapshots: ({name, path}) => <div data-testid="store-snapshots">{name ?? `of ${path}`}</div>,
    StoreConfig: ({name, onDeleted}) => <div data-testid="store-config">{name}<button onClick={() => onDeleted(name)}>delete store</button></div>,
}));
vi.mock('../ArrayPanel', () => ({
    ArrayOverview: ({name}) => <div data-testid="array-overview">{name}</div>,
    ArrayConfig: ({name, onDeleted}) => <div data-testid="array-config">{name}<button onClick={() => onDeleted(name)}>delete array</button></div>,
}));
vi.mock('../PoolPanel', () => ({
    PoolOverview: ({name}) => <div data-testid="pool-overview">{name}</div>,
    PoolVolumes: ({name}) => <div data-testid="pool-volumes">{name}</div>,
    PoolConfig: ({name, onDeleted}) => <div data-testid="pool-config">{name}<button onClick={() => onDeleted(name)}>delete pool</button></div>,
}));
vi.mock('../NetworkPanel', () => ({
    NetworkOverview: ({name}) => <div data-testid="network-overview">{name}</div>,
    NetworkConfig: ({name}) => <div data-testid="network-config">{name}</div>,
}));
vi.mock('../NamespacePanel', () => ({
    NamespaceUsage: ({namespace}) => <div data-testid="namespace-usage">{namespace}</div>,
    NamespaceConfig: ({namespace}) => <div data-testid="namespace-config">{namespace}</div>,
}));
vi.mock('../NamespaceObjects', async (importOriginal) => ({
    ...(await importOriginal()),
    NamespaceObjects: ({namespace, list}) => <div data-testid="namespace-objects">{`${list} of ${namespace}`}</div>,
}));
vi.mock('../NamespaceClaims', () => ({
    NamespaceClaims: ({namespace}) => <div data-testid="namespace-claims">{namespace}</div>,
}));
vi.mock('../EventLogger', () => ({
    OBJECT_EVENT_TYPES: ['ObjectStatusUpdated'],
    EventLog: ({objectName, namespace}) => <div data-testid="events">{objectName ? `events of ${objectName}` : `events in ${namespace}`}</div>,
}));
vi.mock('../LogsViewer', () => ({
    default: ({nodenames = [], type, namespace, kind, instanceName, filters = []}) => (
        <div data-testid="logs">{`${type} ${namespace}/${kind}/${instanceName} on ${nodenames.join('+')}${filters.length ? ` where ${filters.join(', ')}` : ''}`}</div>
    ),
}));
/** The event store, as small as the panels need: a state, changed by the tests. */
const store = vi.hoisted(() => {
    const initial = {objectInstanceStatus: {'ns1/svc/web': {node1: {}, node2: {}}}, objectStatus: {}};
    let state = initial;
    const listeners = new Set();
    return {
        get: () => state,
        set: (next) => {
            state = {...state, ...next};
            listeners.forEach((listener) => listener());
        },
        reset: () => {
            state = initial;
        },
        subscribe: (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
    };
});
vi.mock('../../hooks/useEventStore.js', async () => {
    const {useSyncExternalStore} = await import('react');
    return {default: (selector) => selector(useSyncExternalStore(store.subscribe, store.get))};
});

const mockGrants = vi.hoisted(() => ({value: {}}));
vi.mock('../../hooks/useGrants', () => ({
    useGrants: () => mockGrants.value,
    useIsRoot: () => Object.prototype.hasOwnProperty.call(mockGrants.value, 'root'),
}));

/** The panels open: a closed one stays mounted for its animation, inert. */
const openDialogs = () => screen.queryAllByRole('dialog').filter((d) => !d.hasAttribute('inert'));

function Search() {
    return <output data-testid="search">{decodeURIComponent(useLocation().search)}</output>;
}

const renderPeek = (url) => render(
    <MemoryRouter initialEntries={[url]}>
        <PeekPanel/>
        <Search/>
    </MemoryRouter>
);

describe('record panels', () => {
    beforeEach(() => {
        sessionStorage.clear();
        store.reset();
    });

    test('an object deleted or purged closes its panel', () => {
        store.set({objectStatus: {'ns1/svc/web': {avail: 'up'}}});
        renderPeek('/nodes?peek=object:ns1/svc/web');
        expect(openDialogs()).toHaveLength(1);
        act(() => store.set({objectStatus: {}}));
        expect(openDialogs()).toHaveLength(0);
        expect(screen.getByTestId('search')).toHaveTextContent(/^$/);
    });

    test('an object the store does not hold yet keeps its panel', () => {
        renderPeek('/nodes?peek=object:ns1/svc/web');
        act(() => store.set({objectStatus: {'ns1/svc/other': {avail: 'up'}}}));
        expect(openDialogs()).toHaveLength(1);
    });

    test('a service opens on its status board, its usage, schedules, logs and configuration on tabs of their own', () => {
        renderPeek('/nodes?peek=object:ns1/svc/web');
        const panel = screen.getByRole('dialog', {name: 'ns1/svc/web'});
        expect(within(panel).getAllByRole('tab').map((tab) => tab.textContent))
            .toEqual(['Status', 'Usage', 'Capacity', 'Schedules', 'Configuration', 'Logs', 'Events']);
        expect(within(panel).queryByRole('tab', {name: 'Locks'})).not.toBeInTheDocument();
        expect(within(panel).getByRole('tab', {name: 'Status'})).toHaveAttribute('aria-selected', 'true');
        expect(within(panel).getByTestId('object-status')).toBeVisible();
        expect(within(panel).queryByTestId('object-details')).not.toBeInTheDocument();
        expect(openDialogs()).toEqual([panel]);

        fireEvent.click(within(panel).getByRole('tab', {name: 'Configuration'}));
        expect(screen.getByTestId('search')).toHaveTextContent('peektab=config');
        expect(within(panel).getByTestId('object-config')).toHaveTextContent('ns1/svc/web');
        expect(within(panel).getByTestId('object-status')).not.toBeVisible();
    });

    test.each([['ns1/svc/web', 7], ['ns1/sec/key', 4]])('the %s tabs are titled by their name alone, no icon', (path, count) => {
        renderPeek(`/nodes?peek=object:${path}`);
        const panel = screen.getByRole('dialog', {name: path});
        const tabs = within(panel).getAllByRole('tab');
        expect(tabs).toHaveLength(count);
        for (const tab of tabs) expect(tab.querySelector('svg')).toBeNull();
    });

    test('a volume has its capacity on a tab, for its nodes', () => {
        store.set({objectInstanceStatus: {'ns1/vol/data': {n1: {}, n2: {}}}});
        renderPeek('/nodes?peek=object:ns1/vol/data&peektab=capacity');
        const panel = screen.getByRole('dialog', {name: 'ns1/vol/data'});
        expect(within(panel).getByRole('tab', {name: 'Capacity'})).toHaveAttribute('aria-selected', 'true');
        expect(within(panel).getByTestId('object-capacity')).toHaveTextContent('ns1/vol/data on n1+n2');
    });

    test('the cluster has its locks on a tab, as om cluster lock list; an object none', () => {
        renderPeek('/nodes?peek=object:cluster&peektab=locks');
        const panel = screen.getByRole('dialog', {name: 'cluster'});
        expect(within(panel).getAllByRole('tab').map((tab) => tab.textContent))
            .toEqual(['Status', 'Usage', 'Schedules', 'Locks', 'Tombstones', 'Configuration', 'Logs', 'Events']);
        expect(within(panel).getByRole('tab', {name: 'Locks'})).toHaveAttribute('aria-selected', 'true');
        expect(within(panel).getByTestId('cluster-locks')).toBeInTheDocument();
    });

    test('the cluster has the tombstones of its deletes and purges on a tab', () => {
        renderPeek('/nodes?peek=object:cluster&peektab=tombstones');
        const panel = screen.getByRole('dialog', {name: 'cluster'});
        expect(within(panel).getByRole('tab', {name: 'Tombstones'})).toHaveAttribute('aria-selected', 'true');
        expect(within(panel).getByTestId('cluster-tombstones')).toBeInTheDocument();
    });

    test('a service with a sync resource keeping snapshots shows and restores them on tabs; one without, neither', () => {
        store.set({objectInstanceStatus: {'ns1/svc/web': {
            node1: {resource: {'fs#1': {type: 'fs.flag'}, 'sync#1': {type: 'sync.store'}}},
            node2: {resource: {'sync#1': {type: 'sync.rsync'}}},
        }}});
        try {
            renderPeek('/objects?peek=object:ns1/svc/web&peektab=restore');
            const panel = screen.getByRole('dialog', {name: 'ns1/svc/web'});
            expect(within(panel).getAllByRole('tab').map((tab) => tab.textContent))
                .toEqual(['Status', 'Usage', 'Capacity', 'Schedules', 'Snapshots', 'Restore', 'Configuration', 'Logs', 'Events']);
            expect(within(panel).getByTestId('object-snapshots')).toHaveTextContent('ns1/svc/web');
        } finally {
            store.reset();
        }
        cleanup();
        renderPeek('/objects?peek=object:ns1/svc/web');
        // Its sync resources none keeping snapshots, or none at all: neither tab.
        expect(within(screen.getByRole('dialog', {name: 'ns1/svc/web'})).queryByRole('tab', {name: 'Restore'})).not.toBeInTheDocument();
        expect(within(screen.getByRole('dialog', {name: 'ns1/svc/web'})).queryByRole('tab', {name: 'Snapshots'})).not.toBeInTheDocument();
        cleanup();
        store.set({objectInstanceStatus: {'ns1/svc/web': {node1: {resource: {'sync#1': {type: 'sync.rsync'}}}}}});
        try {
            renderPeek('/objects?peek=object:ns1/svc/web');
            expect(within(screen.getByRole('dialog', {name: 'ns1/svc/web'})).queryByRole('tab', {name: 'Snapshots'})).not.toBeInTheDocument();
        } finally {
            store.reset();
        }
    });

    test('a datastore has no capacity tab', () => {
        renderPeek('/nodes?peek=object:ns1/cfg/settings');
        const panel = screen.getByRole('dialog', {name: 'ns1/cfg/settings'});
        expect(within(panel).queryByRole('tab', {name: 'Capacity'})).not.toBeInTheDocument();
    });

    test('a resource on a node, from the board: its panel on that instance alone', () => {
        renderPeek('/nodes?peek=object:ns1/svc/web');
        fireEvent.click(within(screen.getByTestId('object-status')).getByRole('button', {name: 'fs#1 on n2'}));
        expect(screen.getByTestId('search')).toHaveTextContent('peek=resource:ns1/svc/web:fs#1@n2');
    });

    test('the schedules of the object on a tab; what its resources report, in the panels of its instances and resources', () => {
        renderPeek('/nodes?peek=object:ns1/svc/web');
        const panel = screen.getByRole('dialog', {name: 'ns1/svc/web'});
        expect(within(panel).queryByRole('tab', {name: 'Resources'})).not.toBeInTheDocument();
        fireEvent.click(within(panel).getByRole('tab', {name: 'Schedules'}));
        expect(screen.getByTestId('search')).toHaveTextContent('peektab=schedules');
        expect(within(panel).getByTestId('object-schedules')).toHaveTextContent('ns1/svc/web');
        expect(within(panel).queryByTestId('object-resources')).not.toBeInTheDocument();
    });

    test('the logs tab reads the logs of the object on all its nodes, merged: no node to choose', () => {
        renderPeek('/nodes?peek=object:ns1/svc/web&peektab=logs');
        expect(screen.getByTestId('logs')).toHaveTextContent('instance ns1/svc/web on node1+node2');
        expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
        // The status stays mounted under the logs: its stream holds.
        expect(screen.getByTestId('object-status')).not.toBeVisible();
    });

    test.each(['ns1/sec/key', 'ns1/cfg/settings'])('%s, which om shows no status of, shows its keys, its configuration on a tab', (path) => {
        renderPeek(`/nodes?peek=object:${path}`);
        const panel = screen.getByRole('dialog', {name: path});
        expect(within(panel).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Keys', 'Configuration', 'Logs', 'Events']);
        expect(within(panel).getByRole('tab', {name: 'Keys'})).toHaveAttribute('aria-selected', 'true');
        expect(within(panel).queryByTestId('object-status')).not.toBeInTheDocument();
        expect(within(panel).getByTestId('object-details')).toHaveAttribute('data-embedded', 'true');

        fireEvent.click(within(panel).getByRole('tab', {name: 'Configuration'}));
        expect(screen.getByTestId('search')).toHaveTextContent('peektab=config');
        expect(within(panel).getByTestId('object-config')).toHaveTextContent(path);
        // Kept mounted under the configuration: its stream holds.
        expect(within(panel).getByTestId('object-details')).not.toBeVisible();
    });

    test.each([
        ['network:lo', 'lo', 'network-overview', 'lo'],
        ['namespace:ns1', 'ns1', 'namespace-usage', 'ns1'],
    ])('%s opens its panel', (peek, title, testId, content) => {
        renderPeek(`/objects?peek=${peek}`);
        const panel = screen.getByRole('dialog', {name: new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))});
        expect(within(panel).getByTestId(testId)).toHaveTextContent(content);
    });

    test.each([
        ['system/pool/tank', ['Overview', 'Volumes', 'Configuration', 'Logs', 'Events'], 'pool-overview', 'Volumes', 'pool-volumes'],
        ['system/network/back', ['Overview', 'Addresses', 'Configuration', 'Logs', 'Events'], 'network-overview', 'Addresses', 'network-details'],
        ['system/array/pure', ['Overview', 'Configuration', 'Logs', 'Events'], 'array-overview', null, null],
        ['usecases/store/demo', ['Overview', 'Snapshots', 'Configuration', 'Logs', 'Events'], 'store-overview', 'Snapshots', 'store-snapshots'],
    ])('%s, an object defining what the cluster offers: the overview of it, with its actions; its own tabs, its configuration, logs and events', (path, tabs, overview, second, secondId) => {
        // A store, named by its object; the others, by their name.
        renderPeek(`/objects?peek=object:${path}`);
        const panel = screen.getByRole('dialog', {name: path});
        const name = path.split('/')[2];
        expect(within(panel).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(tabs);
        expect(within(panel).queryByTestId('object-status')).not.toBeInTheDocument();
        // The details of the object, its actions in the title bar, the overview of what it defines in them.
        const details = within(panel).getByTestId('object-details');
        expect(details).toHaveAttribute('data-embedded', 'true');
        expect(within(details).getByTestId(overview)).toHaveTextContent(name);
        if (second) {
            fireEvent.click(within(panel).getByRole('tab', {name: second}));
            expect(within(panel).getByTestId(secondId)).toHaveTextContent(name);
        }
        fireEvent.click(within(panel).getByRole('tab', {name: 'Configuration'}));
        expect(within(panel).getByTestId('object-config')).toHaveTextContent(path);
    });

    test('a store object: the snapshots of the store it defines, not those of a service', () => {
        renderPeek('/objects?peek=object:usecases/store/demo&peektab=snapshots');
        const panel = screen.getByRole('dialog', {name: 'usecases/store/demo'});
        expect(within(panel).getByTestId('store-snapshots')).toHaveTextContent(/^usecases\/store\/demo$/);
    });

    test('a switch object: no overview of its own, its configuration, logs and events', () => {
        renderPeek('/objects?peek=object:system/switch/sw1');
        const panel = screen.getByRole('dialog', {name: 'system/switch/sw1'});
        expect(within(panel).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Overview', 'Configuration', 'Logs', 'Events']);
        expect(within(panel).getByTestId('object-details')).toHaveTextContent(/^system\/switch\/sw1$/);
    });

    test('a namespace opens on its usage, its configuration on a tab of its own', () => {
        renderPeek('/objects?peek=namespace:ns1');
        const panel = screen.getByRole('dialog', {name: 'ns1'});
        expect(within(panel).getAllByRole('tab').map((tab) => tab.textContent.replace(/\d+!?$/, '')))
            .toEqual(['Usage', 'Claims', 'Services', 'Volumes', 'Configs', 'Secrets', 'Configuration', 'Events']);
        fireEvent.click(within(panel).getByRole('tab', {name: 'Configuration'}));
        expect(screen.getByTestId('search')).toHaveTextContent('peektab=config');
        expect(within(panel).getByTestId('namespace-config')).toHaveTextContent('ns1');
        expect(within(panel).queryByTestId('namespace-usage')).not.toBeInTheDocument();
    });

    test('an object has its events on a tab', () => {
        renderPeek('/nodes?peek=object:ns1/svc/web&peektab=events');
        expect(within(screen.getByRole('dialog', {name: 'ns1/svc/web'})).getByTestId('events')).toHaveTextContent('events of ns1/svc/web');
    });

    test('a namespace has the events of its objects on a tab', () => {
        renderPeek('/objects?peek=namespace:ns1&peektab=events');
        expect(within(screen.getByRole('dialog', {name: 'ns1'})).getByTestId('events')).toHaveTextContent('events in ns1');
    });

    test('a namespace: its actions in the title bar, the delete of its configuration for those who may write it', () => {
        mockGrants.value = {squatter: null};
        store.set({objectStatus: {'ns1/': {avail: 'n/a'}}});
        try {
            renderPeek('/objects?peek=namespace:ns1');
            const panel = screen.getByRole('dialog', {name: 'ns1'});
            const actions = within(panel).getByRole('button', {name: 'Namespace actions'});
            expect(actions).toHaveTextContent(/^Actions$/);
            fireEvent.click(actions);
            const remove = within(screen.getByRole('menu', {name: 'Namespace actions'})).getByRole('menuitem', {name: 'Delete'});
            expect(remove).toBeEnabled();
            // The configuration deleted on all the nodes: said so, not as the delete of an instance.
            fireEvent.click(remove);
            const confirm = screen.getByRole('dialog', {name: /delete/i});
            expect(within(confirm).getByText(/orchestrated clusterwide/)).toBeInTheDocument();
            expect(within(confirm).queryByText(/may recreate the configuration from a peer/)).not.toBeInTheDocument();
        } finally {
            mockGrants.value = {};
            store.reset();
        }
    });

    test('a namespace without its configuration, or a user who may not write it: nothing to delete', () => {
        renderPeek('/objects?peek=namespace:ns1');
        fireEvent.click(within(screen.getByRole('dialog', {name: 'ns1'})).getByRole('button', {name: 'Namespace actions'}));
        expect(within(screen.getByRole('menu', {name: 'Namespace actions'})).getByRole('menuitem', {name: 'Delete'})).toBeDisabled();
    });

    test('a network opens on its overview, its addresses and configuration on tabs of their own', () => {
        renderPeek('/objects?peek=network:lo');
        const panel = screen.getByRole('dialog', {name: 'lo'});
        expect(within(panel).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Overview', 'Addresses', 'Configuration']);
        fireEvent.click(within(panel).getByRole('tab', {name: 'Addresses'}));
        expect(screen.getByTestId('search')).toHaveTextContent('peektab=addresses');
        expect(within(panel).getByTestId('network-details')).toHaveTextContent('lo');
        fireEvent.click(within(panel).getByRole('tab', {name: 'Configuration'}));
        expect(within(panel).getByTestId('network-config')).toHaveTextContent('lo');
    });

    test('a pool opens on its overview, its volumes and configuration on tabs of their own', () => {
        renderPeek('/objects?peek=pool:tank');
        const panel = screen.getByRole('dialog', {name: 'tank'});
        expect(within(panel).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Overview', 'Volumes', 'Configuration']);
        expect(within(panel).getByTestId('pool-overview')).toHaveTextContent('tank');
        fireEvent.click(within(panel).getByRole('tab', {name: 'Volumes'}));
        expect(screen.getByTestId('search')).toHaveTextContent('peektab=volumes');
        expect(within(panel).getByTestId('pool-volumes')).toHaveTextContent('tank');
    });

    test('a store opens on its overview, its snapshots and configuration on tabs of their own; one of a secret titled by its name', () => {
        renderPeek(`/objects?peek=${encodeURIComponent('store:from test/sec/stores store#tar2')}`);
        const panel = screen.getByRole('dialog', {name: 'tar2'});
        expect(within(panel).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Overview', 'Snapshots', 'Configuration']);
        expect(within(panel).getByTestId('store-overview')).toHaveTextContent('from test/sec/stores store#tar2');
        fireEvent.click(within(panel).getByRole('tab', {name: 'Snapshots'}));
        expect(screen.getByTestId('search')).toHaveTextContent('peektab=snapshots');
    });

    test('closing the panel leaves the view as it was', () => {
        renderPeek('/objects?kind=svc&peek=network:lo');
        fireEvent.click(screen.getAllByRole('button', {name: 'Close'})[0]);
        expect(screen.getByTestId('search')).toHaveTextContent('?kind=svc');
        expect(openDialogs()).toHaveLength(0);
    });

    test('on the status board of an object, a node is its instance, a resource its panel', () => {
        renderPeek('/nodes?peek=object:ns1/svc/web');
        const panel = screen.getByRole('dialog', {name: 'ns1/svc/web'});
        fireEvent.click(within(within(panel).getByTestId('node-link')).getByRole('button'));
        expect(screen.getByTestId('search')).toHaveTextContent('peek=instance:ns1/svc/web@node1');
    });

    test('on the status board of the cluster, a node is the node itself', () => {
        renderPeek('/nodes?peek=object:cluster');
        const panel = screen.getByRole('dialog', {name: 'cluster'});
        fireEvent.click(within(within(panel).getByTestId('node-link')).getByRole('button', {name: 'node1'}));
        expect(screen.getByTestId('search')).toHaveTextContent('peek=node:node1');
    });

    test('a resource on the status board opens its panel, of the object on all its nodes', () => {
        renderPeek('/nodes?peek=object:ns1/svc/web');
        const panel = screen.getByRole('dialog', {name: 'ns1/svc/web'});
        fireEvent.click(within(within(panel).getByTestId('resource-link')).getByRole('button', {name: 'fs#1'}));
        expect(screen.getByTestId('search')).toHaveTextContent('peek=resource:ns1/svc/web:fs#1');
        expect(screen.getByTestId('search')).not.toHaveTextContent('@');
    });

    test('the logs of an orchestration asked from the board: the logs tab, of that orchestration', () => {
        renderPeek('/nodes?peek=object:ns1/svc/web');
        const panel = screen.getByRole('dialog', {name: 'ns1/svc/web'});
        fireEvent.click(within(panel).getByRole('button', {name: 'orchestration logs'}));
        expect(screen.getByTestId('search')).toHaveTextContent('peektab=logs');
        expect(within(panel).getByTestId('logs')).toHaveTextContent(/where ORCHESTRATION_ID=0cbb5d5e$/);
        // Back to all the logs of the object.
        fireEvent.click(within(panel).getByRole('button', {name: 'Show all the logs'}));
        expect(within(panel).getByTestId('logs')).toHaveTextContent(/^instance ns1\/svc\/web on node1\+node2$/);
    });

    test('the cluster: its usage that of opensvc on the nodes; its logs those of the daemons of its nodes, in their order', () => {
        mockNodeOrder.value = ['node2', 'node1'];
        try {
            renderPeek('/nodes?peek=object:cluster&peektab=usage');
            const panel = screen.getByRole('dialog', {name: 'cluster'});
            expect(within(panel).getByTestId('cluster-usage')).toBeInTheDocument();
            expect(within(panel).queryByTestId('object-usage')).not.toBeInTheDocument();
            fireEvent.click(within(panel).getByRole('tab', {name: 'Logs'}));
            expect(within(panel).getByTestId('logs')).toHaveTextContent(/^node .* on node2\+node1$/);
        } finally {
            mockNodeOrder.value = null;
        }
    });

    test('a service has the usage of its instances on a tab', () => {
        renderPeek('/nodes?peek=object:ns1/svc/web&peektab=usage');
        expect(within(screen.getByRole('dialog', {name: 'ns1/svc/web'})).getByTestId('object-usage')).toHaveTextContent('ns1/svc/web');
    });

    test('a vol has its files on a tab', () => {
        store.set({objectInstanceStatus: {'ns1/vol/data': {n1: {}}}});
        try {
            renderPeek('/nodes?peek=object:ns1/vol/data&peektab=files');
            expect(within(screen.getByRole('dialog', {name: 'ns1/vol/data'})).getByTestId('volume-files')).toHaveTextContent('ns1/vol/data');
        } finally {
            store.reset();
        }
    });

    test('a service with a sync resource keeping snapshots: the snapshots of the object across the stores on its tab', () => {
        store.set({objectInstanceStatus: {'ns1/svc/web': {node1: {resource: {'sync#1': {type: 'sync.store'}}}}}});
        try {
            renderPeek('/objects?peek=object:ns1/svc/web&peektab=snapshots');
            expect(within(screen.getByRole('dialog', {name: 'ns1/svc/web'})).getByTestId('store-snapshots')).toHaveTextContent('of ns1/svc/web');
        } finally {
            store.reset();
        }
    });

    test('the root namespace: its configuration, at /, deleted by those who may write it', () => {
        mockGrants.value = {squatter: null};
        store.set({objectStatus: {'/': {avail: 'n/a'}}});
        try {
            renderPeek('/objects?peek=namespace:root');
            fireEvent.click(within(screen.getByRole('dialog', {name: 'root'})).getByRole('button', {name: 'Namespace actions'}));
            expect(within(screen.getByRole('menu', {name: 'Namespace actions'})).getByRole('menuitem', {name: 'Delete'})).toBeEnabled();
        } finally {
            mockGrants.value = {};
            store.reset();
        }
    });

    test('an array opens on its overview, its configuration on a tab; deleted there, its panel closed', () => {
        renderPeek('/objects?peek=array:pure1');
        const panel = screen.getByRole('dialog', {name: 'pure1'});
        expect(within(panel).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Overview', 'Configuration']);
        expect(within(panel).getByTestId('array-overview')).toHaveTextContent('pure1');
        fireEvent.click(within(panel).getByRole('tab', {name: 'Configuration'}));
        fireEvent.click(within(within(panel).getByTestId('array-config')).getByRole('button', {name: 'delete array'}));
        expect(screen.getByTestId('search')).not.toHaveTextContent('peek=');
    });

    test('a pool deleted from its configuration tab: its panel closed', () => {
        renderPeek('/objects?peek=pool:tank&peektab=config');
        const panel = screen.getByRole('dialog', {name: 'tank'});
        fireEvent.click(within(within(panel).getByTestId('pool-config')).getByRole('button', {name: 'delete pool'}));
        expect(screen.getByTestId('search')).not.toHaveTextContent('peek=');
    });

    test('a store deleted from its configuration tab: its panel closed', () => {
        renderPeek('/objects?peek=store:tar1&peektab=config');
        const panel = screen.getByRole('dialog', {name: 'tar1'});
        fireEvent.click(within(within(panel).getByTestId('store-config')).getByRole('button', {name: 'delete store'}));
        expect(screen.getByTestId('search')).not.toHaveTextContent('peek=');
    });

    test('a namespace lists its objects of a kind on the tab of that kind', () => {
        renderPeek('/objects?peek=namespace:ns1&peektab=volumes');
        const panel = screen.getByRole('dialog', {name: 'ns1'});
        expect(within(panel).getByTestId('namespace-objects')).toHaveTextContent('volumes of ns1');
        expect(within(panel).queryByTestId('namespace-usage')).toBeNull();
    });
});
