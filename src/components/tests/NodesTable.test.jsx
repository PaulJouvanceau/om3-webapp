import React from 'react';
import {render, screen, waitFor, fireEvent, act, within} from '@testing-library/react';
import {listFilters} from '../../app/list-filters';
import {BrowserRouter} from 'react-router-dom';
import {vi} from 'vitest';
import NodesTable from '../NodesTable.jsx';
import i18n from '../../i18n';
import {useActionTracker} from '../../app/action-tracker';
import {checkedRows} from '../../app/checked-rows';
import {reloadHiddenColumns} from '../../ui/components/column-choice';

/** The actions posted, not the reads of the view (its node info). */
const actionPosts = () => global.fetch.mock.calls.filter(([, options]) => options?.method === 'POST');

/** What the actions tray holds, the latest first: action, subject, state, reason. */
const tray = () => useActionTracker.getState().tracked.map((e) => [e.action, e.subject, e.state, e.error ?? null]);

// ── Hoisted mock variables ────────────────────────────────────────────────
const {
    mockUseEventStore,
    mockRetainEventReception,
    mockReleaseEventReception,
    mockStartLoggerReception,
    mockCloseLoggerEventSource,
    mockNavigate,
    mockLogger,
} = vi.hoisted(() => ({
    mockUseEventStore: vi.fn(),
    mockRetainEventReception: vi.fn(),
    mockReleaseEventReception: vi.fn(),
    mockStartLoggerReception: vi.fn(),
    mockCloseLoggerEventSource: vi.fn(),
    mockNavigate: vi.fn(),
    mockLogger: {
        error: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        debug: vi.fn(),
    },
}));

// ── Mocks ──────────────────────────────────────────────────────────────────
vi.mock('../NodeRow.jsx', async (importOriginal) => ({
    ...(await importOriginal()),
    default: (props) => (
        <tr data-testid={`row-${props.nodename}`}>
            <td><input type="checkbox" aria-label={`select ${props.nodename}`} checked={props.isSelected} onChange={(e) => props.onSelect(e, props.nodename)}/>
            </td>
            <td>{props.nodename}</td>
            <td>{props.monitor?.state || 'idle'}</td>
            <td>{props.stats?.score || 0}</td>
            <td>{props.stats?.load_15m || 0}</td>
            <td>{props.stats?.mem_avail || 0}</td>
            <td>{props.stats?.swap_avail || 0}</td>
            <td>{props.agent?.version || ''}</td>
            <td>
                <span data-testid={`props-${props.nodename}`}>
                    {Object.keys(props).sort().join(',')}
                </span>
            </td>
            <td>
                <button onClick={() => props.onOpen(props.nodename)}>Open {props.nodename}</button>
                {props.isOpen && <span>open</span>}
            </td>
        </tr>
    ),
}));

// The nodes of the cluster configuration; null, not read: the nodes reporting a status.
const mockClusterOrder = vi.hoisted(() => ({value: null}));
vi.mock('../../hooks/useClusterNodeOrder', () => ({useClusterNodeOrder: () => mockClusterOrder.value}));
// The grants of the user: root enrolls a node.
const mockGrants = vi.hoisted(() => ({value: {}}));
vi.mock('../../hooks/useGrants', () => ({
    useGrants: () => mockGrants.value,
    useIsRoot: () => Object.prototype.hasOwnProperty.call(mockGrants.value, 'root'),
}));

// The confirmation of a node action is tested on its own (NodeActionDialog.test): here, the action confirmed.
vi.mock('../NodeActionDialog', () => ({
    NodeActionDialog: ({pending: pendingAction, onConfirm: handleConfirm, target, onClose}) => {
        if (!pendingAction) return null;
        const action = pendingAction.action;
        const actionTitle = action.split(" ").map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
        return (
            <div role="dialog" data-testid={`dialog-${action}`}>
                <h2>Confirm {actionTitle} Action on {target}</h2>
                <button onClick={() => handleConfirm(action)} aria-label="Confirm">Confirm</button>
                <button onClick={onClose}>Cancel</button>
            </div>
        );
    },
}));

vi.mock('react-router-dom', async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        useNavigate: () => mockNavigate,
    };
});

// The node panel is tested on its own: here, which node it shows and on which tab.
vi.mock('../NodePanel', () => ({
    NodeDetailPanel: ({node, tab, onClose}) => (node === undefined ? null : (
        <div role="dialog" aria-label={`Node ${node}`}>
            {`${node} on ${tab ?? 'status'}`}
            <button onClick={onClose}>Close panel</button>
        </div>
    )),
}));

vi.mock('../../components/LogsViewer.jsx', () => ({
    default: ({nodename, type, height}) => (
        <div data-testid="logs-viewer">Logs for {nodename} ({type}), height: {height}</div>
    ),
}));

// The node answering the API, read once a session.
vi.mock('../../hooks/useApiNode', () => ({
    useApiNode: () => 'node-1',
}));

vi.mock('../../hooks/useEventStore.js', () => ({
    default: mockUseEventStore,
}));

vi.mock('../../eventSourceManager', () => ({
    retainEventReception: (...args) => {
        mockRetainEventReception(...args);
        return mockReleaseEventReception;
    },
    startLoggerReception: mockStartLoggerReception,
    closeLoggerEventSource: mockCloseLoggerEventSource,
}));

// The changes of the configurations of the nodes and the cluster, counted here: a test makes them go up.
const mockLive = vi.hoisted(() => ({counts: {node: 0, cluster: 0}, listeners: new Set()}));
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
        useNodeConfigChanges: () => use((c) => c.node),
        useClusterConfigChanges: () => use((c) => c.cluster),
    };
});

vi.mock('../../utils/logger', () => ({
    default: mockLogger,
}));

/** The checkboxes of the table, not those of the filters over it. */
const tableCheckboxes = async () => within(await screen.findByRole('table')).getAllByRole('checkbox');

describe('NodesTable', () => {
    const createDefaultStore = () => ({
        nodeStatus: {
            'node-1': {state: 'idle', frozen_at: null, booted_at: '2023-01-01T00:00:00Z'},
            'node-2': {state: 'busy', frozen_at: null, booted_at: '2023-01-02T00:00:00Z'},
            'node-3': {state: 'idle', frozen_at: null, booted_at: '2023-01-03T00:00:00Z'},
        },
        nodeAgent: {
            'node-1': {version: 'v1.0'},
            'node-2': {version: 'v2.0'},
            'node-3': {version: 'v3.0'},
        },
        nodeStats: {
            'node-1': {score: 42, load_15m: 1.5, mem_avail: 1000, swap_avail: 500},
            'node-2': {score: 18, load_15m: 2.0, mem_avail: 2000, swap_avail: 1000},
        },
        nodeMonitor: {
            'node-1': {state: 'idle', updated_at: '2023-01-03T00:00:00Z'},
            'node-2': {state: 'busy', updated_at: '2023-01-01T00:00:00Z'},
        },
    });

    const originalUserAgent = navigator.userAgent;
    const originalDevicePixelRatio = window.devicePixelRatio;

    beforeEach(() => {
        // The panel lives in the URL: no test inherits the one the test before opened.
        window.history.replaceState({}, '', '/nodes');
        mockUseEventStore.mockImplementation((selector) =>
            selector(createDefaultStore())
        );

        mockRetainEventReception.mockImplementation(() => {
        });
        mockReleaseEventReception.mockImplementation(() => {
        });
        mockStartLoggerReception.mockImplementation(() => {
        });
        mockCloseLoggerEventSource.mockImplementation(() => {
        });

        localStorage.setItem('authToken', 'test-token');
        // The columns chosen kept in memory too: none, the storage cleared after the test before.
        // Read here, the rows of that test unmounted: none drawn again without its store.
        reloadHiddenColumns();
        mockLive.counts = {node: 0, cluster: 0};
        useActionTracker.setState({tracked: [], revealed: 0});
        vi.clearAllMocks();
    });

    afterEach(() => {
        localStorage.clear();
        vi.restoreAllMocks();
        vi.resetAllMocks();
        delete global.fetch;
        vi.useRealTimers();

        Object.defineProperty(navigator, 'userAgent', {
            value: originalUserAgent,
            configurable: true,
        });
        Object.defineProperty(window, 'devicePixelRatio', {
            value: originalDevicePixelRatio,
            configurable: true,
        });
    });

    const renderWithRouter = (ui) => render(<BrowserRouter>{ui}</BrowserRouter>);

    /** Selects node-1 and picks the action in the menu of the selection: the only way to act from the view. */
    const actOnFirstNode = async (label) => {
        fireEvent.click(await screen.findByRole('checkbox', {name: 'select node-1'}));
        fireEvent.click(screen.getByRole('button', {name: 'Actions'}));
        fireEvent.click(await screen.findByRole('menuitem', {name: new RegExp(`^${label}$`, 'i')}));
    };

    const setStore = (overrides) => {
        const store = {...createDefaultStore(), ...overrides};
        mockUseEventStore.mockImplementation((sel) => sel(store));
        return store;
    };

    test('a node of the cluster dropped keeps its line, and the drops are heard', async () => {
        mockClusterOrder.value = ['node-1', 'node-2', 'node-3', 'node-4'];
        try {
            renderWithRouter(<NodesTable/>);
            expect(await screen.findByTestId('row-node-4')).toBeInTheDocument();
            expect(screen.getByTestId('row-node-1')).toBeInTheDocument();
            expect(mockRetainEventReception.mock.calls[0][1]).toContain('NodeMonitorDeleted');
        } finally {
            mockClusterOrder.value = null;
        }
    });

    test('tells the assistant the filters it applies, and the name searched', async () => {
        window.history.pushState({}, '', '/nodes?frozen=frozen&label=zone=a');
        try {
            const view = renderWithRouter(<NodesTable/>);
            await waitFor(() => expect(listFilters()).toEqual({
                list: 'nodes',
                applied: {
                    chosen: {state: [], frozen: ['frozen'], env: [], version: [], label: ['zone=a']}, contains: {name: ''},
                    offered: expect.objectContaining({frozen: expect.any(Array), state: expect.any(Array)}),
                },
            }));
            // The name searched, trimmed as the list trims it.
            fireEvent.change(screen.getByRole('searchbox', {name: 'Name'}), {target: {value: ' node-1  '}});
            await waitFor(() => expect(listFilters()?.applied.contains).toEqual({name: 'node-1'}));
            view.unmount();
            expect(listFilters()).toBeNull();
        } finally {
            window.history.pushState({}, '', '/');
        }
    });

    test('a node that reports nothing is not selected by all, nor by a range, nor acted on', async () => {
        // node-0 and node-4, of the cluster configuration, report nothing: first and last of the list.
        mockClusterOrder.value = ['node-0', 'node-1', 'node-2', 'node-3', 'node-4'];
        global.fetch = vi.fn().mockResolvedValue({ok: true, json: async () => ({})});
        try {
            renderWithRouter(<NodesTable/>);
            await screen.findByTestId('row-node-4');
            const all = screen.getByRole('checkbox', {name: 'Select all nodes'});
            fireEvent.click(all);
            expect(screen.getByText('3 selected')).toBeInTheDocument();
            expect(all).toBeChecked();
            expect(screen.getByRole('checkbox', {name: 'select node-0'})).not.toBeChecked();
            expect(screen.getByRole('checkbox', {name: 'select node-4'})).not.toBeChecked();
            fireEvent.click(all);
            // A range over the "?" lines: the nodes that report alone.
            fireEvent.click(screen.getByRole('checkbox', {name: 'select node-1'}));
            fireEvent.click(screen.getByRole('checkbox', {name: 'select node-3'}), {shiftKey: true});
            expect(screen.getByText('3 selected')).toBeInTheDocument();
            fireEvent.click(all);
            fireEvent.click(all);
            fireEvent.click(screen.getByRole('button', {name: 'Actions'}));
            fireEvent.click(await screen.findByRole('menuitem', {name: /^Freeze$/i}));
            fireEvent.click(screen.getByRole('button', {name: 'Confirm'}));
            await waitFor(() => expect(actionPosts()).toHaveLength(3));
            expect(actionPosts().map(([url]) => url).join(' ')).not.toMatch(/node-0|node-4/);
        } finally {
            mockClusterOrder.value = null;
        }
    });

    test('a node selected that stops reporting leaves the selection', async () => {
        const store = setStore();
        const {rerender} = renderWithRouter(<NodesTable/>);
        fireEvent.click(await screen.findByRole('checkbox', {name: 'select node-1'}));
        fireEvent.click(screen.getByRole('checkbox', {name: 'select node-2'}));
        expect(screen.getByText('2 selected')).toBeInTheDocument();
        mockClusterOrder.value = ['node-1', 'node-2', 'node-3'];
        try {
            const {['node-2']: _s, ...nodeStatus} = store.nodeStatus;
            const {['node-2']: _t, ...nodeStats} = store.nodeStats;
            const {['node-2']: _m, ...nodeMonitor} = store.nodeMonitor;
            setStore({nodeStatus, nodeStats, nodeMonitor});
            rerender(<BrowserRouter><NodesTable/></BrowserRouter>);
            await waitFor(() => expect(screen.getByText('1 selected')).toBeInTheDocument());
        } finally {
            mockClusterOrder.value = null;
        }
    });

    test('shows loader when no data, then renders rows', async () => {
        setStore({nodeStatus: {}, nodeAgent: {}, nodeStats: {}, nodeMonitor: {}});
        renderWithRouter(<NodesTable/>);
        expect(screen.getByRole('status')).toHaveTextContent('Loading nodes');
        expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });

    test('speaks French to a French browser', async () => {
        await i18n.changeLanguage('fr');
        try {
            renderWithRouter(<NodesTable/>);
            expect(await screen.findByText('Sélectionnez des nœuds pour agir dessus, ou ouvrez-en un')).toBeInTheDocument();
            expect(screen.getByRole('columnheader', {name: 'Charge (15m)'})).toBeInTheDocument();
        } finally {
            await i18n.changeLanguage('en');
        }
    });

    test('filtered as the other lists: by name, and by state, frozen, env, version and labels, each value counted; in the address', async () => {
        global.fetch = vi.fn(async () => ({
            ok: true,
            json: async () => ({
                'node-1': {env: 'PRD', labels: {zone: 'b'}},
                'node-2': {env: 'DEV', labels: {}},
                'node-3': {env: 'PRD', labels: {zone: 'a'}},
            }),
        }));
        renderWithRouter(<NodesTable/>);
        await screen.findByText('node-1');
        const names = () => screen.getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[1].textContent);
        const group = (name) => screen.getByRole('group', {name});
        const count = (filter, value) => within(group(filter)).getByRole('checkbox', {name: value}).closest('span.flex').textContent;
        // node-3 reports no monitor: its state unknown.
        expect(count('State', 'Unknown')).toMatch(/1$/);
        await waitFor(() => expect(count('Env', 'PRD')).toMatch(/2$/));
        fireEvent.click(within(group('Env')).getByRole('checkbox', {name: 'PRD'}));
        expect(names()).toEqual(['node-1', 'node-3']);
        await waitFor(() => expect(window.location.search).toBe('?env=PRD'));
        // The other filters counted under the env kept; a label, its key=value.
        expect(count('Label', 'zone=a')).toMatch(/1$/);
        expect(count('Version', 'v2.0')).toMatch(/0$/);
        // Select all: the nodes the filters keep.
        fireEvent.click(screen.getByRole('checkbox', {name: 'Select all nodes'}));
        expect(screen.getByText('2 selected')).toBeInTheDocument();
        // The name searched; a node it hides leaves the selection.
        fireEvent.change(screen.getByRole('searchbox', {name: 'Name'}), {target: {value: '3'}});
        expect(names()).toEqual(['node-3']);
        expect(screen.getByText('1 selected')).toBeInTheDocument();
        fireEvent.change(screen.getByRole('searchbox', {name: 'Name'}), {target: {value: 'none'}});
        expect(screen.getByText('No node matches.')).toBeInTheDocument();
    });

    test('filtered from the address', async () => {
        window.history.replaceState({}, '', '/nodes?state=busy');
        renderWithRouter(<NodesTable/>);
        await screen.findByText('node-2');
        expect(screen.getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[1].textContent)).toEqual(['node-2']);
    });

    test('a range ticked with Shift, the nodes shown alone: none the filters hide', async () => {
        window.history.replaceState({}, '', '/nodes?state=idle,unknown');
        renderWithRouter(<NodesTable/>);
        const checkboxes = await tableCheckboxes();
        fireEvent.click(checkboxes[1]);
        fireEvent.click(checkboxes[2], {shiftKey: true});
        expect(screen.getByText('2 selected')).toBeInTheDocument();
    });

    test('a range after a filter hid a node ticked before: the hidden node not ticked again, nor acted on', async () => {
        renderWithRouter(<NodesTable/>);
        await tableCheckboxes();
        fireEvent.click(screen.getByRole('checkbox', {name: 'select node-1'}));
        // The anchor, the selection then both.
        fireEvent.click(screen.getByRole('checkbox', {name: 'select node-3'}));
        expect(screen.getByText('2 selected')).toBeInTheDocument();
        fireEvent.change(screen.getByRole('searchbox', {name: 'Name'}), {target: {value: '3'}});
        await waitFor(() => expect(screen.queryByRole('checkbox', {name: 'select node-1'})).toBeNull());
        expect(screen.getByText('1 selected')).toBeInTheDocument();
        // A range from the anchor to itself: node-1, of the anchor's time but hidden since, not back.
        fireEvent.click(screen.getByRole('checkbox', {name: 'select node-3'}), {shiftKey: true});
        expect(screen.getByText('1 selected')).toBeInTheDocument();
    });

    test('the nodes ticked go with a question to the assistant, none once the list leaves', async () => {
        const {unmount} = renderWithRouter(<NodesTable/>);
        const checkboxes = await tableCheckboxes();
        fireEvent.click(checkboxes[1]);
        fireEvent.click(checkboxes[2]);
        await waitFor(() => expect(checkedRows()?.kind).toBe('nodes'));
        expect(checkedRows().ids).toHaveLength(2);
        unmount();
        expect(checkedRows()).toBeNull();
    });

    test('wide, the filters beside the table as facets, the tools at their head', async () => {
        const matchMedia = window.matchMedia;
        window.matchMedia = (query) => ({matches: query.includes('1536px'), addEventListener() {}, removeEventListener() {}});
        try {
            renderWithRouter(<NodesTable/>);
            await screen.findByText('node-1');
            const rail = screen.getByRole('complementary', {name: 'Filters'});
            expect(within(rail).getByRole('region', {name: 'State'})).toBeInTheDocument();
            expect(within(rail.querySelector('[data-rail-head]')).getByText('Select nodes to act on them, or open one')).toBeInTheDocument();
            expect(document.querySelector('[data-filter-toolbar]')).toBeNull();
        } finally {
            window.matchMedia = matchMedia;
        }
    });

    test('the env and the labels of each node read once, a column each, sorted by them', async () => {
        global.fetch = vi.fn(async () => ({
            ok: true,
            json: async () => ({
                'node-1': {env: 'PRD', labels: {zone: 'b'}},
                'node-2': {env: 'DEV', labels: {}},
                'node-3': {env: 'TST', labels: {zone: 'a'}},
            }),
        }));
        renderWithRouter(<NodesTable/>);
        await screen.findByText('node-1');
        await waitFor(() => expect(global.fetch).toHaveBeenCalledWith('/api/node/info', expect.objectContaining({headers: {Authorization: 'Bearer test-token'}})));
        const order = () => screen.getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[1].textContent);
        fireEvent.click(screen.getByRole('button', {name: /^Env/}));
        await waitFor(() => expect(order()).toEqual(['node-2', 'node-1', 'node-3']));
        fireEvent.click(screen.getByRole('button', {name: /^Labels/}));
        await waitFor(() => expect(order()).toEqual(['node-2', 'node-3', 'node-1']));
    });

    test('the env and the labels read again as the configuration of a node or of the cluster changes, the filters kept; a failed read keeps them', async () => {
        let info = {
            'node-1': {env: 'PRD', labels: {zone: 'b'}},
            'node-2': {env: 'DEV', labels: {}},
            'node-3': {env: 'PRD', labels: {}},
        };
        let refuse = false;
        global.fetch = vi.fn(async () => (refuse ? {ok: false, status: 500, json: async () => ({})} : {ok: true, json: async () => structuredClone(info)}));
        renderWithRouter(<NodesTable/>);
        await screen.findByText('node-1');
        await waitFor(() => expect(screen.getByRole('checkbox', {name: /^PRD/})).toBeInTheDocument());
        fireEvent.click(screen.getByRole('checkbox', {name: /^PRD/}));
        const shown = () => screen.queryAllByTestId(/^row-/).map((row) => row.dataset.testid);
        await waitFor(() => expect(shown()).toEqual(['row-node-1', 'row-node-3']));
        info = {...info, 'node-3': {env: 'DEV', labels: {zone: 'a'}}};
        bump((c) => {
            c.node += 1;
        });
        await waitFor(() => expect(shown()).toEqual(['row-node-1']));
        expect(global.fetch).toHaveBeenCalledTimes(2);
        expect(screen.getByRole('checkbox', {name: /^PRD/})).toBeChecked();
        refuse = true;
        bump((c) => {
            c.cluster += 1;
        });
        await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(3));
        await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
        expect(shown()).toEqual(['row-node-1']);
    });

    test('renders all node names', async () => {
        renderWithRouter(<NodesTable/>);
        expect(await screen.findByText('node-1')).toBeInTheDocument();
        expect(screen.getByText('node-2')).toBeInTheDocument();
        expect(screen.getByText('node-3')).toBeInTheDocument();
    });

    test('the actions show with a selection, and go with it', async () => {
        renderWithRouter(<NodesTable/>);
        const checkboxes = await tableCheckboxes();
        const actions = () => screen.queryByRole('button', {name: 'Actions'});

        expect(actions()).not.toBeInTheDocument();
        fireEvent.click(checkboxes[1]);
        expect(actions()).toBeInTheDocument();
        expect(screen.getByText('1 selected')).toBeInTheDocument();
        fireEvent.click(checkboxes[1]);
        expect(actions()).not.toBeInTheDocument();

        expect(checkboxes[0]).toBe(screen.getByRole('checkbox', {name: 'Select all nodes'}));
        fireEvent.click(checkboxes[0]);
        expect(checkboxes[0]).toBeChecked();
        expect(checkboxes[1]).toBeChecked();
        expect(checkboxes[2]).toBeChecked();
        expect(checkboxes[3]).toBeChecked();
        expect(actions()).toBeInTheDocument();

        fireEvent.click(checkboxes[0]);
        expect(checkboxes[1]).not.toBeChecked();
        expect(actions()).not.toBeInTheDocument();
    });

    describe('action execution', () => {
        test('opens confirmation dialog and cancels', async () => {
            renderWithRouter(<NodesTable/>);
            await actOnFirstNode('Freeze');
            await waitFor(() =>
                expect(screen.getByTestId('dialog-freeze')).toHaveTextContent('Confirm Freeze Action on 1 node')
            );
            fireEvent.click(screen.getByText('Cancel'));
            await waitFor(() => expect(screen.queryByTestId('dialog-freeze')).not.toBeInTheDocument());
        });

        test('a node action accepted is followed in the actions tray, no message of its own', async () => {
            global.fetch = vi.fn((url) => (url.includes('/daemon/exec/')
                ? new Promise(() => undefined)
                : Promise.resolve({ok: true, clone: () => ({json: async () => ({exec_id: 'e1', session_id: 's1'})})})));
            renderWithRouter(<NodesTable/>);
            await actOnFirstNode('Freeze');
            fireEvent.click(await screen.findByRole('button', {name: 'Confirm'}));
            await waitFor(() => expect(tray()).toEqual([['freeze', 'node-1', 'running', null]]));
            expect(screen.queryByRole('status', {name: /requested/i})).not.toBeInTheDocument();
        });

        test('shows error if token missing', async () => {
            localStorage.removeItem('authToken');
            renderWithRouter(<NodesTable/>);
            await actOnFirstNode('Freeze');
            fireEvent.click(await screen.findByRole('button', {name: 'Confirm'}));
            expect(await screen.findByRole('alert')).toHaveTextContent(/Authentication token not found/i);
        });

        test('partial success', async () => {
            global.fetch = vi.fn((url) =>
                url.includes('node-1')
                    ? Promise.resolve({ok: true, json: () => ({})})
                    : Promise.reject(new Error('HTTP error'))
            );
            renderWithRouter(<NodesTable/>);
            const checkboxes = await tableCheckboxes();
            fireEvent.click(checkboxes[1]);
            fireEvent.click(checkboxes[2]);
            const actionsBtn = screen.getByRole('button', {name: 'Actions'});
            await waitFor(() => expect(actionsBtn).toBeEnabled());
            fireEvent.click(actionsBtn);
            fireEvent.click(await screen.findByRole('menuitem', {name: /^Freeze$/i}));
            expect(screen.getByTestId('dialog-freeze')).toHaveTextContent('Confirm Freeze Action on 2 nodes');
            fireEvent.click(screen.getByRole('button', {name: 'Confirm'}));
            await waitFor(() => expect(tray()).toHaveLength(2));
            expect(tray()).toEqual(expect.arrayContaining([
                ['freeze', 'node-1', 'succeeded', null],
                ['freeze', 'node-2', 'refused', 'HTTP error'],
            ]));
        });

        test('total failure', async () => {
            global.fetch = vi.fn().mockRejectedValue(new Error('fail'));
            renderWithRouter(<NodesTable/>);
            await actOnFirstNode('Freeze');
            fireEvent.click(await screen.findByRole('button', {name: 'Confirm'}));
            await waitFor(() => expect(tray()).toEqual([['freeze', 'node-1', 'refused', 'fail']]));
        });

        test('a node already frozen in the selection is not frozen again, the others are', async () => {
            setStore({
                nodeStatus: {
                    ...createDefaultStore().nodeStatus,
                    'node-1': {...createDefaultStore().nodeStatus['node-1'], frozen_at: '2023-01-01T00:00:00Z'},
                },
            });
            global.fetch = vi.fn().mockResolvedValue({ok: true});
            renderWithRouter(<NodesTable/>);
            fireEvent.click(await screen.findByRole('checkbox', {name: 'select node-2'}));
            await actOnFirstNode('Freeze');
            fireEvent.click(screen.getByRole('button', {name: 'Confirm'}));
            await waitFor(() => expect(tray()).toEqual([['freeze', 'node-1', 'refused', 'already frozen']]));
            expect(actionPosts()).toHaveLength(1);
            expect(actionPosts()[0][0]).toContain('/node-2/');
        });

        test('a node not frozen in the selection is not unfrozen, the frozen ones are', async () => {
            setStore({
                nodeStatus: {
                    ...createDefaultStore().nodeStatus,
                    'node-2': {...createDefaultStore().nodeStatus['node-2'], frozen_at: '2023-01-01T00:00:00Z'},
                },
            });
            global.fetch = vi.fn().mockResolvedValue({ok: true});
            renderWithRouter(<NodesTable/>);
            fireEvent.click(await screen.findByRole('checkbox', {name: 'select node-2'}));
            await actOnFirstNode('Unfreeze');
            fireEvent.click(screen.getByRole('button', {name: 'Confirm'}));
            await waitFor(() => expect(tray()).toEqual([
                ['unfreeze', 'node-2', 'succeeded', null],
                ['unfreeze', 'node-1', 'refused', 'not frozen'],
            ]));
            expect(actionPosts()).toHaveLength(1);
            expect(actionPosts()[0][0]).toContain('/node-2/');
        });

        test('handles HTTP error response', async () => {
            global.fetch = vi.fn().mockResolvedValue({ok: false, status: 500});
            renderWithRouter(<NodesTable/>);
            await actOnFirstNode('Freeze');
            fireEvent.click(await screen.findByRole('button', {name: 'Confirm'}));
            await waitFor(() => expect(tray()).toEqual([['freeze', 'node-1', 'refused', expect.stringMatching(/^HTTP 500/)]]));
        });

        test('correct URL for restart daemon', async () => {
            global.fetch = vi.fn().mockResolvedValue({ok: true});
            renderWithRouter(<NodesTable/>);
            await actOnFirstNode('Restart');
            fireEvent.click(await screen.findByRole('button', {name: 'Confirm'}));
            await waitFor(() =>
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringMatching(/\/daemon\/action\/restart$/),
                    expect.objectContaining({method: 'POST'})
                )
            );
        });

        test('correct URL for daemon stop via menu', async () => {
            global.fetch = vi.fn().mockResolvedValue({ok: true});
            renderWithRouter(<NodesTable/>);
            const checkboxes = await tableCheckboxes();
            fireEvent.click(checkboxes[1]);
            const actionsBtn = screen.getByRole('button', {name: 'Actions'});
            await waitFor(() => expect(actionsBtn).toBeEnabled());
            fireEvent.click(actionsBtn);
            fireEvent.click(await screen.findByRole('menuitem', {name: /^Stop$/i}));
            fireEvent.click(screen.getByRole('button', {name: 'Confirm'}));
            await waitFor(() =>
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringMatching(/\/daemon\/action\/stop$/),
                    expect.any(Object)
                )
            );
        });

        test('correct URL for node-level freeze via menu', async () => {
            global.fetch = vi.fn().mockResolvedValue({ok: true});
            renderWithRouter(<NodesTable/>);
            const checkboxes = await tableCheckboxes();
            fireEvent.click(checkboxes[1]);
            const actionsBtn = screen.getByRole('button', {name: 'Actions'});
            await waitFor(() => expect(actionsBtn).toBeEnabled());
            fireEvent.click(actionsBtn);
            fireEvent.click(await screen.findByRole('menuitem', {name: /^Freeze$/i}));
            fireEvent.click(screen.getByRole('button', {name: 'Confirm'}));
            await waitFor(() =>
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringMatching(/\/action\/freeze$/),
                    expect.any(Object)
                )
            );
        });

        test('no dequeue: the daemon dequeues the actions the collector says queued, on each feed', async () => {
            renderWithRouter(<NodesTable/>);
            const checkboxes = await tableCheckboxes();
            fireEvent.click(checkboxes[1]);
            const actionsBtn = screen.getByRole('button', {name: 'Actions'});
            await waitFor(() => expect(actionsBtn).toBeEnabled());
            fireEvent.click(actionsBtn);
            await screen.findByRole('menuitem', {name: /^Drain$/i});
            expect(screen.queryByRole('menuitem', {name: /dequeue/i})).toBeNull();
        });

        test.each([
            ['Asset', /\/action\/push\/asset$/],
            ['Disks', /\/action\/push\/disk$/],
            ['Packages', /\/action\/push\/pkg$/],
            ['Capabilities', /\/action\/scan\/capabilities$/],
            ['Sysreport', /\/action\/sysreport$/],
            ['Drain', /\/action\/drain$/],
            ['Clear monitor', /\/action\/clear$/],
            ['SCSI', /\/action\/scsi\/scan$/],
            ['Restart', /\/daemon\/action\/restart$/],
            ['Shutdown', /\/daemon\/action\/shutdown$/],
        ])('correct URL for %s', async (label, urlPattern) => {
            global.fetch = vi.fn().mockResolvedValue({ok: true});
            renderWithRouter(<NodesTable/>);
            const checkboxes = await tableCheckboxes();
            fireEvent.click(checkboxes[1]);
            const actionsBtn = screen.getByRole('button', {name: 'Actions'});
            await waitFor(() => expect(actionsBtn).toBeEnabled());
            fireEvent.click(actionsBtn);
            fireEvent.click(await screen.findByRole('menuitem', {name: new RegExp(`^${label}$`, 'i')}));
            fireEvent.click(screen.getByRole('button', {name: 'Confirm'}));
            await waitFor(() =>
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringMatching(urlPattern),
                    expect.any(Object)
                )
            );
        });

        test('handleDialogConfirm with null pendingAction does nothing', async () => {
            global.fetch = vi.fn().mockResolvedValue({ok: true});
            renderWithRouter(<NodesTable/>);
            await actOnFirstNode('Freeze');
            fireEvent.click(screen.getByText('Cancel'));
            expect(actionPosts()).toEqual([]);
        });

        test('the feedback closes with its Close button', async () => {
            localStorage.removeItem('authToken');
            renderWithRouter(<NodesTable/>);
            await actOnFirstNode('Freeze');
            fireEvent.click(await screen.findByRole('button', {name: 'Confirm'}));
            const message = await screen.findByText(/Authentication token not found/i);
            const close = screen.getAllByRole('button', {name: 'Close'}).find((btn) => btn.closest('[role="alert"]'));
            expect(close).toBeDefined();
            fireEvent.click(close);
            await waitFor(() => expect(message).not.toBeInTheDocument());
        });

        test('the feedback hides itself after a while', async () => {
            localStorage.removeItem('authToken');
            renderWithRouter(<NodesTable/>);
            await actOnFirstNode('Freeze');
            vi.useFakeTimers();
            try {
                fireEvent.click(screen.getByRole('button', {name: 'Confirm'}));
                expect(screen.getByText(/Authentication token not found/i)).toBeInTheDocument();
                act(() => {
                    vi.advanceTimersByTime(5000);
                });
                expect(screen.queryByText(/Authentication token not found/i)).not.toBeInTheDocument();
            } finally {
                vi.useRealTimers();
            }
        });
    });

    describe('enroll', () => {
        afterEach(() => {
            mockGrants.value = {};
        });

        test('root enrolls a node: the accent of what creates, opening its dialog; others are not offered it', async () => {
            const {unmount} = renderWithRouter(<NodesTable/>);
            await tableCheckboxes();
            expect(screen.queryByRole('button', {name: 'Enroll'})).toBeNull();
            unmount();
            mockGrants.value = {root: null};
            renderWithRouter(<NodesTable/>);
            const enroll = await screen.findByRole('button', {name: 'Enroll'});
            expect(enroll).toHaveClass('bg-accent');
            fireEvent.click(enroll);
            expect(screen.getByRole('dialog', {name: 'Enroll a node'})).toBeInTheDocument();
        });
    });

    describe('scaled down to its room', () => {
        test('a step at a time while the table overflows its frame: labels, version, env, the figures grouped, the dates', async () => {
            const scroll = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(2000);
            const client = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
            try {
                renderWithRouter(<NodesTable/>);
                await screen.findByTestId('props-node-1');
                const headers = screen.getAllByRole('columnheader').slice(1).map((h) => h.textContent.replace(/[▲▼]/g, '').trim());
                expect(headers).toEqual(['Name', 'State', 'Metrics']);
            } finally {
                scroll.mockRestore();
                client.mockRestore();
            }
        });

        test('the page resized: laid out again from the whole table; resized to the same width, left as it is', async () => {
            // Every observer of the page told it was resized, as a browser tells them.
            const observers = new Set();
            const resized = () => observers.forEach((callback) => callback());
            vi.stubGlobal('ResizeObserver', class {
                constructor(callback) {
                    this.callback = callback;
                }

                observe() {
                    observers.add(this.callback);
                }

                disconnect() {
                    observers.delete(this.callback);
                }
            });
            let width = 2000;
            const scroll = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(() => width);
            const client = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
            try {
                const {unmount} = renderWithRouter(<NodesTable/>);
                await screen.findByTestId('props-node-1');
                const headers = () => screen.getAllByRole('columnheader').length;
                // Overflowing: scaled down to its smallest.
                expect(headers()).toBeLessThan(12);
                expect(observers.size).toBeGreaterThan(0);
                // The same width: nothing laid out again.
                act(() => resized());
                expect(headers()).toBeLessThan(12);
                // Wider, the table fitting now: laid out again from the whole table.
                width = 500;
                client.mockReturnValue(1600);
                act(() => resized());
                expect(headers()).toBe(12);
                unmount();
                expect(observers.size).toBe(0);
            } finally {
                scroll.mockRestore();
                client.mockRestore();
                vi.unstubAllGlobals();
            }
        });

        test('room enough, the whole table', async () => {
            renderWithRouter(<NodesTable/>);
            await screen.findByTestId('props-node-1');
            expect(screen.getAllByRole('columnheader')).toHaveLength(12);
        });
    });

    describe('the columns chosen', () => {
        const headers = () => within(screen.getByRole('table')).getAllByRole('columnheader').slice(1).map((h) => h.textContent.replace(/[▲▼]/g, '').trim());
        const columns = () => screen.getByRole('group', {name: 'Columns'});
        const box = (name) => within(columns()).getByRole('checkbox', {name});
        const ALL = ['Name', 'State', 'Score', 'Load (15m)', 'Memory available', 'Swap available', 'Version', 'Env', 'Labels', 'Booted at', 'Updated at'];

        test('every column at first, each ticked; the name not to untick', async () => {
            renderWithRouter(<NodesTable/>);
            await screen.findByTestId('props-node-1');
            expect(headers()).toEqual(ALL);
            expect(within(columns()).getAllByRole('checkbox').map((c) => [c.closest('label').textContent, c.checked, c.disabled]))
                .toEqual(ALL.map((name) => [name, true, name === 'Name']));
            expect(document.querySelector('[data-column-picker] summary')).toHaveTextContent('Columns (11/11)');
        });

        test('one unticked, gone, the rows told; kept in the browser, shown all again', async () => {
            const {unmount} = renderWithRouter(<NodesTable/>);
            await screen.findByTestId('props-node-1');
            fireEvent.click(box('Labels'));
            fireEvent.click(box('Swap available'));
            expect(headers()).toEqual(['Name', 'State', 'Score', 'Load (15m)', 'Memory available', 'Version', 'Env', 'Booted at', 'Updated at']);
            expect(document.querySelector('[data-column-picker] summary')).toHaveTextContent('Columns (9/11)');
            expect(JSON.parse(localStorage.getItem('om3.columns'))).toEqual({nodes: ['labels', 'swap_avail']});
            unmount();
            reloadHiddenColumns();
            renderWithRouter(<NodesTable/>);
            await screen.findByTestId('props-node-1');
            expect(headers()).toEqual(['Name', 'State', 'Score', 'Load (15m)', 'Memory available', 'Version', 'Env', 'Booted at', 'Updated at']);
            fireEvent.click(within(columns()).getByRole('button', {name: 'Reset to default columns'}));
            expect(headers()).toEqual(ALL);
            expect(localStorage.getItem('om3.columns')).toBeNull();
        });

        test('nothing matching: the empty line across the columns shown', async () => {
            localStorage.setItem('om3.columns', JSON.stringify({nodes: ['labels', 'env', 'version']}));
            reloadHiddenColumns();
            renderWithRouter(<NodesTable/>);
            await screen.findByTestId('props-node-1');
            fireEvent.change(screen.getAllByRole('searchbox')[0], {target: {value: 'nothing'}});
            expect(screen.getByText('No node matches.').closest('td').colSpan).toBe(9);
        });

        test('the column sorted on hidden: sorted on the name again', async () => {
            renderWithRouter(<NodesTable/>);
            fireEvent.click(screen.getByRole('button', {name: 'Version'}));
            fireEvent.click(screen.getByRole('button', {name: 'Version'}));
            await waitFor(() => expect(screen.getAllByTestId(/row-/)[0]).toHaveTextContent('node-3'));
            fireEvent.click(box('Version'));
            await waitFor(() => expect(screen.getAllByTestId(/row-/).map((r) => r.getAttribute('data-testid')))
                .toEqual(['row-node-1', 'row-node-2', 'row-node-3']));
            expect(screen.getByRole('columnheader', {name: 'Name'})).toHaveAttribute('aria-sort', 'ascending');
        });

        test('one hidden or shown again: laid out again from the whole table', async () => {
            // A hundred pixels a column, a thousand of room: ten columns fit.
            const scroll = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(() => document.querySelectorAll('th').length * 100);
            const client = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
            try {
                renderWithRouter(<NodesTable/>);
                await screen.findByTestId('props-node-1');
                // The labels and the version dropped for room.
                expect(headers()).toEqual(['Name', 'State', 'Score', 'Load (15m)', 'Memory available', 'Swap available', 'Env', 'Booted at', 'Updated at']);
                // Still offered, though not shown.
                expect(box('Labels')).toBeChecked();
                fireEvent.click(box('Booted at'));
                fireEvent.click(box('Updated at'));
                expect(headers()).toEqual(['Name', 'State', 'Score', 'Load (15m)', 'Memory available', 'Swap available', 'Version', 'Env', 'Labels']);
            } finally {
                scroll.mockRestore();
                client.mockRestore();
            }
        });
    });

    describe('menus', () => {
        test('passes each row its data and callbacks: no row actions, the panel holds them', async () => {
            renderWithRouter(<NodesTable/>);
            expect(await screen.findByTestId('props-node-1')).toHaveTextContent(
                'agent,commonVersion,daemonNodename,hidden,info,isOpen,isSelected,layout,monitor,nodename,onOpen,onSelect,stats,status'
            );
        });

        test('bulk menu lists the node actions by group, in a masonry of two columns, each with what it does, the harmful ones red', async () => {
            renderWithRouter(<NodesTable/>);
            fireEvent.click(await screen.findByRole('checkbox', {name: 'select node-2'}));
            fireEvent.click(screen.getByRole('button', {name: 'Actions'}));
            const menu = await screen.findByRole('menu', {name: 'Actions'});
            // The node, its inventory, its daemon, in that order, in a masonry of two columns in a wide window.
            expect([...menu.querySelectorAll('[data-menu-heading]')].map((h) => h.textContent)).toEqual(['Node', 'Inventory', 'Daemon']);
            expect(menu.querySelector('.md\\:columns-2')).not.toBeNull();
            const entries = within(menu).getAllByRole('menuitem');
            expect(entries.map((item) => item.getAttribute('aria-labelledby') && document.getElementById(item.getAttribute('aria-labelledby')).textContent)).toEqual([
                'Freeze', 'Unfreeze', 'Network setup',
                'Asset', 'Capabilities', 'Disks', 'Packages', 'SCSI', 'Sysreport',
                'Clear monitor', 'Restart', 'Shutdown', 'Stop', 'Drain', 'Evict',
            ]);
            // Freeze and unfreeze both, whatever the state; no abort, the badge of the orchestration offers it; no dequeue.
            expect(within(menu).queryByRole('menuitem', {name: /abort|dequeue/i})).toBeNull();
            // What each does, described; the harmful ones red.
            expect(within(menu).getByRole('menuitem', {name: 'Stop'})).toHaveAccessibleDescription('Stop the daemon; the instances keep running, unwatched.');
            expect(['Shutdown', 'Stop', 'Drain', 'Evict'].every((name) => within(menu).getByRole('menuitem', {name}).classList.contains('text-state-down'))).toBe(true);
            expect(within(menu).getByRole('menuitem', {name: 'Restart'})).not.toHaveClass('text-state-down');
        });

        test('an action on the nodes selected sent once, its dialog closed at once: a double click sends it not twice', async () => {
            global.fetch = vi.fn().mockResolvedValue({ok: true});
            renderWithRouter(<NodesTable/>);
            const checkboxes = await tableCheckboxes();
            fireEvent.click(checkboxes[1]);
            fireEvent.click(checkboxes[2]);
            const actionsBtn = screen.getByRole('button', {name: 'Actions'});
            await waitFor(() => expect(actionsBtn).toBeEnabled());
            fireEvent.click(actionsBtn);
            fireEvent.click(await screen.findByRole('menuitem', {name: /^Drain$/i}));
            const confirm = screen.getByRole('button', {name: 'Confirm'});
            fireEvent.click(confirm);
            expect(screen.queryByRole('dialog')).toBeNull();
            fireEvent.click(confirm);
            await waitFor(() => expect(actionPosts().filter(([url]) => /\/action\/drain$/.test(url))).toHaveLength(2));
            await new Promise((r) => setTimeout(r, 50));
            expect(actionPosts().filter(([url]) => /\/action\/drain$/.test(url))).toHaveLength(2);
        });

        test('evict: the cluster evicts the node, asked of the api node; not offered for the api node itself', async () => {
            global.fetch = vi.fn().mockResolvedValue({ok: true});
            renderWithRouter(<NodesTable/>);
            fireEvent.click(await screen.findByRole('checkbox', {name: 'select node-2'}));
            fireEvent.click(screen.getByRole('button', {name: 'Actions'}));
            fireEvent.click(await screen.findByRole('menuitem', {name: 'Evict'}));
            fireEvent.click(screen.getByRole('button', {name: 'Confirm'}));
            await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(
                '/api/cluster/evict',
                expect.objectContaining({method: 'POST', body: JSON.stringify({nodename: 'node-2'})}),
            ));
            // The api node, node-1, selected: leave off, said why.
            fireEvent.click(screen.getByRole('checkbox', {name: 'select node-1'}));
            fireEvent.click(screen.getByRole('button', {name: 'Actions'}));
            const leave = await screen.findByRole('menuitem', {name: 'Evict'});
            expect(leave).toBeDisabled();
            // Its cost badged, and why it is off.
            expect(leave).toHaveAccessibleDescription('down-time Ask it from the webapp of another node: this one serves the webapp.');
        });

        test('filters based on frozen/unfrozen state and closes via Escape', async () => {
            setStore({
                nodeStatus: {
                    ...createDefaultStore().nodeStatus,
                    'node-1': {...createDefaultStore().nodeStatus['node-1'], frozen_at: '2023-01-01T00:00:00Z'},
                },
            });
            renderWithRouter(<NodesTable/>);
            const checkboxes = await tableCheckboxes();
            fireEvent.click(checkboxes[1]);
            fireEvent.click(checkboxes[2]);
            fireEvent.click(screen.getByRole('button', {name: 'Actions'}));
            await waitFor(() => {
                expect(screen.getByRole('menuitem', {name: /^Unfreeze$/i})).toBeInTheDocument();
                expect(screen.getByRole('menuitem', {name: /^Freeze$/i})).toBeInTheDocument();
            });
            fireEvent.keyDown(screen.getByRole('menu'), {key: 'Escape'});
            await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
        });

        test('no menu while no node is selected: a hint says how to act', async () => {
            renderWithRouter(<NodesTable/>);
            await screen.findByText('node-1');
            expect(screen.queryByRole('button', {name: 'Actions'})).not.toBeInTheDocument();
            expect(screen.getByText('Select nodes to act on them, or open one')).toBeInTheDocument();
        });

        test('handleAction without nodename closes actions menu', async () => {
            renderWithRouter(<NodesTable/>);
            const checkboxes = await tableCheckboxes();
            fireEvent.click(checkboxes[1]);
            fireEvent.click(screen.getByRole('button', {name: 'Actions'}));
            await waitFor(() => expect(screen.getByRole('menu')).toBeInTheDocument());
            fireEvent.click(screen.getByRole('menuitem', {name: /^Freeze$/i}));
            await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
        });

        test('an action on one node selected is confirmed for that one', async () => {
            renderWithRouter(<NodesTable/>);
            await actOnFirstNode('Freeze');
            await waitFor(() => expect(screen.getByTestId('dialog-freeze')).toHaveTextContent('on 1 node'));
        });
    });

    describe('sorting', () => {
        test.each([
            ['State', /node-2/],
            ['Score', /node-3/],
            ['Load (15m)', /node-3/],
            ['Memory available', /node-3/],
            ['Swap available', /node-3/],
            ['Version', /node-1/],
        ])('ascending sort by %s', async (header, expectedFirst) => {
            renderWithRouter(<NodesTable/>);
            fireEvent.click(screen.getByRole('button', {name: header}));
            await waitFor(() => {
                const firstRow = screen.getAllByTestId(/row-/)[0];
                expect(firstRow).toHaveTextContent(expectedFirst);
            });
        });

        test('sort by name descending', async () => {
            renderWithRouter(<NodesTable/>);
            fireEvent.click(screen.getByRole('button', {name: 'Name'}));
            await waitFor(() => {
                const rows = screen.getAllByTestId(/row-/);
                expect(rows[0]).toHaveTextContent('node-3');
                expect(rows[2]).toHaveTextContent('node-1');
            });
        });

        test('toggles direction on same column, resets on new column', async () => {
            renderWithRouter(<NodesTable/>);
            const header = (name) => screen.getByRole('columnheader', {name});
            expect(header('Name')).toHaveAttribute('aria-sort', 'ascending');
            expect(header('Score')).toHaveAttribute('aria-sort', 'none');
            fireEvent.click(screen.getByRole('button', {name: 'Name'}));
            await waitFor(() => expect(header('Name')).toHaveAttribute('aria-sort', 'descending'));
            fireEvent.click(screen.getByRole('button', {name: 'Name'}));
            await waitFor(() => expect(header('Name')).toHaveAttribute('aria-sort', 'ascending'));
            fireEvent.click(screen.getByRole('button', {name: 'Name'}));
            fireEvent.click(screen.getByRole('button', {name: 'Score'}));
            await waitFor(() => expect(header('Score')).toHaveAttribute('aria-sort', 'ascending'));
            expect(header('Name')).toHaveAttribute('aria-sort', 'none');
        });

        test('sort by booted_at', async () => {
            renderWithRouter(<NodesTable/>);
            fireEvent.click(screen.getByRole('button', {name: 'Booted at'}));
            await waitFor(() => {
                const rows = screen.getAllByTestId(/row-/);
                expect(rows[0]).toHaveTextContent('node-1');
                expect(rows[2]).toHaveTextContent('node-3');
            });
        });

        test('sort by updated_at', async () => {
            setStore({
                nodeMonitor: {
                    'node-1': {state: 'idle', updated_at: '2023-01-03T00:00:00Z'},
                    'node-2': {state: 'busy', updated_at: '2023-01-01T00:00:00Z'},
                    'node-3': {state: 'idle', updated_at: '2023-01-02T00:00:00Z'},
                },
            });
            renderWithRouter(<NodesTable/>);
            fireEvent.click(screen.getByRole('button', {name: 'Updated at'}));
            await waitFor(() => {
                const rows = screen.getAllByTestId(/row-/);
                expect(rows[0]).toHaveTextContent('node-2');
                expect(rows[2]).toHaveTextContent('node-1');
            });
        });

        test('sort by version with empty strings', async () => {
            setStore({
                nodeAgent: {
                    ...createDefaultStore().nodeAgent,
                    'node-1': {version: ''},
                },
            });
            renderWithRouter(<NodesTable/>);
            fireEvent.click(screen.getByRole('button', {name: 'Version'}));
            await waitFor(() => {
                const rows = screen.getAllByTestId(/row-/);
                expect(rows[0]).toHaveTextContent('node-1');
            });
        });

        test('handles missing stats/monitor', async () => {
            setStore({
                nodeStats: {'node-1': {score: 100, load_15m: 1.0, mem_avail: 50, swap_avail: 30}},
                nodeMonitor: {'node-1': {state: 'idle'}},
            });
            renderWithRouter(<NodesTable/>);
            fireEvent.click(screen.getByRole('button', {name: 'Score'}));
            await waitFor(() => {
                const rows = screen.getAllByTestId(/row-/);
                expect(rows[0]).toHaveTextContent('node-2');
            });
        });
    });

    describe('node panel', () => {
        test('a row opens the panel of its node, marked open', async () => {
            renderWithRouter(<NodesTable/>);
            fireEvent.click(await screen.findByRole('button', {name: 'Open node-2'}));
            expect(screen.getByRole('dialog', {name: 'Node node-2'})).toHaveTextContent('node-2 on status');
            expect(within(screen.getByTestId('row-node-2')).getByText('open')).toBeInTheDocument();
            expect(window.location.search).toBe('?sel=node-2');
        });

        test('no logs column: the logs are a tab of the panel', async () => {
            renderWithRouter(<NodesTable/>);
            await screen.findByTestId('row-node-1');
            expect(screen.queryByRole('columnheader', {name: 'Logs'})).not.toBeInTheDocument();
        });

        test('closed, the URL forgets it', async () => {
            renderWithRouter(<NodesTable/>);
            fireEvent.click(await screen.findByRole('button', {name: 'Open node-1'}));
            fireEvent.click(screen.getByRole('button', {name: 'Close panel'}));
            expect(screen.queryByRole('dialog', {name: /^Node /})).not.toBeInTheDocument();
            expect(window.location.search).toBe('');
        });
    });

    test('cleans up event source on unmount', () => {
        const {unmount} = renderWithRouter(<NodesTable/>);
        unmount();
        expect(mockReleaseEventReception).toHaveBeenCalled();
    });

    test('renders the rows once data is there', () => {
        renderWithRouter(<NodesTable/>);
        expect(screen.getByText('node-1')).toBeInTheDocument();
        expect(screen.getByRole('table')).toBeInTheDocument();
    });
    describe('additional branch coverage', () => {
        test('bulk menu closes on a click outside', async () => {
            renderWithRouter(<NodesTable/>);
            const checkboxes = await tableCheckboxes();
            fireEvent.click(checkboxes[1]);
            const actionsBtn = screen.getByRole('button', {name: 'Actions'});
            fireEvent.click(actionsBtn);
            expect(actionsBtn).toHaveAttribute('aria-expanded', 'true');
            expect(screen.getByRole('menu')).toBeInTheDocument();
            fireEvent.pointerDown(document.body);
            await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
            expect(actionsBtn).toHaveAttribute('aria-expanded', 'false');
        });

        test.each([
            ['State', 'node-1', 'node-2'],
            ['Score', 'node-1', 'node-3'],
            ['Load (15m)', 'node-2', 'node-3'],
            ['Memory available', 'node-2', 'node-3'],
            ['Swap available', 'node-2', 'node-3'],
            ['Version', 'node-3', 'node-1'],
            ['Booted at', 'node-3', 'node-1'],
            ['Updated at', 'node-1', 'node-3'],
        ])('descending sort by %s', async (header, expectedFirst, expectedLast) => {
            renderWithRouter(<NodesTable/>);
            fireEvent.click(screen.getByRole('button', {name: header}));
            fireEvent.click(screen.getByRole('button', {name: header}));
            await waitFor(() => {
                const rows = screen.getAllByTestId(/row-/);
                expect(rows[0]).toHaveTextContent(expectedFirst);
                expect(rows[2]).toHaveTextContent(expectedLast);
            });
        });

        test('sort by booted_at with missing booted_at', async () => {
            setStore({
                nodeStatus: {
                    'node-1': {state: 'idle', frozen_at: null, booted_at: '2023-01-01T00:00:00Z'},
                    'node-2': {state: 'busy', frozen_at: null, booted_at: '2023-01-02T00:00:00Z'},
                    'node-3': {state: 'idle', frozen_at: null},
                },
                nodeStats: {},
                nodeMonitor: {},
            });
            renderWithRouter(<NodesTable/>);
            fireEvent.click(screen.getByRole('button', {name: 'Booted at'}));
            await waitFor(() => {
                const rows = screen.getAllByTestId(/row-/);
                expect(rows[0]).toHaveTextContent('node-3');
                expect(rows[1]).toHaveTextContent('node-1');
                expect(rows[2]).toHaveTextContent('node-2');
            });
        });

        test('sort by updated_at with missing updated_at', async () => {
            renderWithRouter(<NodesTable/>);
            fireEvent.click(screen.getByRole('button', {name: 'Updated at'}));
            await waitFor(() => {
                const rows = screen.getAllByTestId(/row-/);
                expect(rows[0]).toHaveTextContent('node-3');
                expect(rows[1]).toHaveTextContent('node-2');
                expect(rows[2]).toHaveTextContent('node-1');
            });
        });
    });

    describe('what the daemon tells in part', () => {
        afterEach(() => {
            mockGrants.value = {};
        });

        /** The rail beside the table, as on a wide screen. */
        const wide = () => {
            const matchMedia = window.matchMedia;
            window.matchMedia = (query) => ({matches: query.includes('1536px'), addEventListener() {}, removeEventListener() {}});
            return () => {
                window.matchMedia = matchMedia;
            };
        };

        test('the info answered as a list of items, as its spec says; a label of no value, its key alone', async () => {
            global.fetch = vi.fn(async () => ({
                ok: true,
                json: async () => ({items: [
                    {nodename: 'node-1', env: 'PRD', labels: {maint: ''}},
                    {nodename: 'node-2', env: 'DEV', labels: {zone: 'a'}},
                ]}),
            }));
            renderWithRouter(<NodesTable/>);
            await screen.findByText('node-1');
            const group = (name) => screen.getByRole('group', {name});
            await waitFor(() => expect(within(group('Env')).getByRole('checkbox', {name: 'PRD'})).toBeInTheDocument());
            expect(within(group('Label')).getByRole('checkbox', {name: 'maint'})).toBeInTheDocument();
            expect(within(group('Label')).getByRole('checkbox', {name: 'zone=a'})).toBeInTheDocument();
        });

        test('wide: the name searched in the rail, a filter cleared from its facet', async () => {
            window.history.replaceState({}, '', '/nodes?state=busy');
            const restore = wide();
            try {
                renderWithRouter(<NodesTable/>);
                await screen.findByText('node-2');
                const rail = screen.getByRole('complementary', {name: 'Filters'});
                const names = () => screen.getAllByTestId(/row-/).map((row) => within(row).getAllByRole('cell')[1].textContent);
                expect(names()).toEqual(['node-2']);
                fireEvent.click(within(rail).getByRole('button', {name: 'Clear the State filter'}));
                await waitFor(() => expect(names()).toEqual(['node-1', 'node-2', 'node-3']));
                fireEvent.change(within(rail).getByRole('searchbox', {name: 'Name'}), {target: {value: '3'}});
                expect(names()).toEqual(['node-3']);
            } finally {
                restore();
            }
        });

        test('root, nodes selected: the enroll kept off the line of the selection on a phone; its dialog closed again', async () => {
            mockGrants.value = {root: null};
            renderWithRouter(<NodesTable/>);
            const enroll = await screen.findByRole('button', {name: 'Enroll'});
            expect(enroll).not.toHaveClass('max-md:hidden');
            fireEvent.click(screen.getByRole('checkbox', {name: 'select node-1'}));
            expect(screen.getByRole('button', {name: 'Enroll'})).toHaveClass('max-md:hidden');
            fireEvent.click(screen.getByRole('button', {name: 'Enroll'}));
            const dialog = screen.getByRole('dialog', {name: 'Enroll a node'});
            fireEvent.click(within(dialog).getByRole('button', {name: 'Cancel'}));
            expect(screen.queryByRole('dialog', {name: 'Enroll a node'})).toBeNull();
        });

        test.each([
            ['State', 'node-2'],
            ['Score', 'node-2'],
            ['Load (15m)', 'node-2'],
            ['Memory available', 'node-2'],
            ['Swap available', 'node-2'],
            ['Version', 'node-2'],
            ['Env', 'node-2'],
            ['Booted at', 'node-2'],
            ['Updated at', 'node-2'],
        ])('nodes reporting nothing sorted by %s as nothing: after, descending', async (header, first) => {
            setStore({
                nodeStatus: {
                    'node-0': {},
                    'node-9': {},
                    'node-2': {booted_at: '2023-01-02T00:00:00Z'},
                },
                nodeAgent: {'node-2': {version: 'v2.0'}},
                nodeStats: {'node-2': {score: 18, load_15m: 2.0, mem_avail: 2000, swap_avail: 1000}},
                nodeMonitor: {'node-2': {state: 'zzz', updated_at: '2023-01-01T00:00:00Z'}},
            });
            global.fetch = vi.fn(async () => ({ok: true, json: async () => ({'node-2': {env: 'PRD'}})}));
            renderWithRouter(<NodesTable/>);
            await waitFor(() => expect(global.fetch).toHaveBeenCalled());
            await act(async () => {});
            fireEvent.click(screen.getByRole('button', {name: header}));
            fireEvent.click(screen.getByRole('button', {name: header}));
            await waitFor(() => expect(screen.getAllByTestId(/row-/)[0]).toHaveAttribute('data-testid', `row-${first}`));
            expect(screen.getAllByTestId(/row-/)).toHaveLength(3);
        });
    });
});
