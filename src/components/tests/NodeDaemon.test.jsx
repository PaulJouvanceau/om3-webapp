import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import '../../i18n';
import {NodeDaemon} from '../NodeDaemon';
import useEventStore from '../../hooks/useEventStore.js';
import {useActionTracker} from '../../app/action-tracker';

const {mockRetain, mockRelease} = vi.hoisted(() => ({mockRetain: vi.fn(), mockRelease: vi.fn()}));
vi.mock('../../eventSourceManager', () => ({
    retainEventReception: (...args) => {
        mockRetain(...args);
        return mockRelease;
    },
    startLoggerReception: () => {},
    closeLoggerEventSource: () => {},
}));
// The logs stream is tested on its own: here, which node and which kind it reads.
vi.mock('../LogsViewer', () => ({
    default: ({nodename, nodenames, filters = []}) => (
        <div data-testid="logs">{`logs of ${nodenames?.join('+') ?? nodename} where ${filters.join(', ')}`}</div>
    ),
}));
// The ticks of the polls: none here, the reads made once, then on demand.
vi.mock('../../hooks/useLiveChanges', async (importOriginal) => ({
    ...(await importOriginal()),
    usePollTicks: () => 0,
}));

/** What the actions tray holds, the latest first: label, subject, state. */
const trayEntries = () => useActionTracker.getState().tracked.map((e) => [e.label, e.subject, e.state]);

/** A daemon telling little of itself: no address, no servers, no collector url; a stream of no peers. */
const daemonOf = () => ({
    pid: 42,
    started_at: '2026-11-01T10:00:00Z',
    listener: {state: 'running', created_at: 'c1', updated_at: 'u1'},
    dns: {state: 'running'},
    collector: {state: 'starting'},
    scheduler: {state: 'failed', max_running: 2},
    heartbeat: {streams: [
        {id: 'hb#1.rx', type: 'unicast', state: 'running', created_at: 'h1', peer: {'': {is_beating: true}}},
        {id: 'hb#2.rx', type: 'multicast', state: 'running', created_at: 'h2'},
    ]},
});

describe('NodeDaemon', () => {
    let api;
    let requests;
    /** The answers of the reads, by path, past the API: a function of the request. */
    let override;

    beforeEach(() => {
        useActionTracker.setState({tracked: [], revealed: 0});
        vi.clearAllMocks();
        localStorage.setItem('authToken', 'tok');
        requests = [];
        override = {};
        api = {
            'cluster/status': {cluster: {node: {n1: {daemon: daemonOf()}}}},
            'daemon/orchestration': {items: [
                {orchestration_id: 'o1', path: '', expect: 'frozen', state: 'failed', error: 'boom', started_at: '2026-11-01T10:00:00Z', ended_at: '2026-11-01T10:01:00Z'},
                {orchestration_id: 'o2', path: 'ns1/svc/web', expect: 'started', state: 'done', ended_at: '2026-11-01T09:01:00Z'},
            ]},
            'daemon/exec': {items: [
                {exec_id: 'e1', command: 'om node checks', origin: 'scheduler', state: 'running'},
                {exec_id: 'e2', path: 'ns1/svc/web', command: 'om ns1/svc/web instance status', origin: 'api', state: 'running', started_at: '2026-11-01T10:00:00Z'},
                {exec_id: 'e3', command: 'om node pushasset', state: 'exited', exit_code: 1, started_at: '2026-11-01T09:00:00Z'},
                {exec_id: 'e4', command: 'om node sysreport', state: 'exited', exit_code: 0, started_at: '2026-11-01T08:00:00Z'},
            ]},
            'daemon/dns/dump': {items: []},
        };
        global.fetch = vi.fn(async (url, options = {}) => {
            const method = options.method ?? 'GET';
            requests.push({method, url});
            const path = url.replace('/api/node/name/n1/', '').replace(/^\/api\//, '').split('?')[0];
            if (override[path]) return override[path]({method, url});
            if (method !== 'GET') return new Response(null, {status: 200});
            return new Response(JSON.stringify(api[path]), {status: 200, headers: {'Content-Type': 'application/json'}});
        });
        useEventStore.setState({heartbeatStatus: {}});
    });

    afterEach(() => {
        localStorage.clear();
    });

    const view = (search = '') => render(
        <MemoryRouter initialEntries={[`/nodes${search}`]}>
            <NodeDaemon node="n1"/>
        </MemoryRouter>
    );
    const chip = (name) => within(screen.getByRole('tablist', {name: 'Daemon views'})).getByRole('tab', {name: new RegExp(`^${name}`)});
    const confirm = () => fireEvent.click(within(screen.getByRole('dialog', {name: /^Confirm: /})).getByRole('button', {name: 'Confirm'}));

    test('components telling nothing beyond their state: no detail; a state neither up nor down a warning; one failed, the overview down', async () => {
        view();
        const components = await screen.findByRole('table', {name: 'Components'});
        const row = (name) => within(components).getByRole('row', {name: new RegExp(`^${name}`)});
        expect(row('API listener')).not.toHaveTextContent(':');
        expect(row('Collector')).toHaveTextContent(/^Collectorstartingstarting/);
        expect(row('Collector').querySelector('.text-state-warn')).not.toBeNull();
        expect(row('Scheduler').querySelector('.text-state-down')).not.toBeNull();
        expect(row('Scheduler')).toHaveTextContent('max 2');
        expect(chip('Overview').querySelector('.text-state-down')).not.toBeNull();
    });

    test('a stream of no peers listed, one of a peer of no name said with a dash', async () => {
        view();
        const heartbeats = await screen.findByRole('table', {name: 'Heartbeats'});
        expect(within(heartbeats).getByRole('row', {name: /hb#1\.rx/})).toHaveTextContent('Beating–');
        expect(within(heartbeats).getByRole('row', {name: /hb#2\.rx/})).toHaveTextContent(/multicast/);
        // Both running, every peer they have beating: two of two.
        expect(chip('Overview')).toHaveAccessibleName(/2 of 2 heartbeat streams beating/);
    });

    test('no session: no events asked for', async () => {
        localStorage.removeItem('authToken');
        view();
        await screen.findByRole('table', {name: 'Components'});
        expect(mockRetain).not.toHaveBeenCalled();
    });

    test('refreshed: every list read again', async () => {
        view();
        await screen.findByRole('table', {name: 'Components'});
        const before = requests.length;
        fireEvent.click(screen.getByRole('button', {name: 'Refresh'}));
        await waitFor(() => expect(requests.length).toBe(before + 4));
        expect(requests.slice(before).map((r) => r.url).sort()).toEqual([
            '/api/cluster/status?selector=cluster',
            '/api/node/name/n1/daemon/dns/dump',
            '/api/node/name/n1/daemon/exec',
            '/api/node/name/n1/daemon/orchestration',
        ]);
    });

    test('the lists not read: their chips in the error tone', async () => {
        for (const path of ['daemon/orchestration', 'daemon/exec', 'daemon/dns/dump']) override[path] = () => new Response('{}', {status: 500});
        view();
        await screen.findByRole('table', {name: 'Components'});
        await waitFor(() => expect(chip('Executions')).toHaveClass('text-state-down'));
        expect(chip('Orchestrations')).toHaveClass('text-state-down');
        expect(chip('DNS')).toHaveClass('text-state-down');
    });

    test('the executions: the running first, the latest first among them; an exit in error red; the node\'s own said so, its logs of the node', async () => {
        view('?view=executions');
        const execs = await screen.findByRole('table', {name: 'Executions'});
        const rows = within(execs).getAllByRole('row').slice(1);
        expect(rows.map((r) => within(r).getAllByRole('cell')[1].textContent)).toEqual([
            'om ns1/svc/web instance status', 'om node checks', 'om node pushasset', 'om node sysreport',
        ]);
        expect(rows[1]).toHaveTextContent('(the node)');
        expect(within(rows[2]).getByText('exited (1)')).toHaveClass('text-state-down');
        expect(within(rows[3]).getByText('exited (0)')).not.toHaveClass('text-state-down');
        fireEvent.click(within(rows[1]).getByRole('button', {name: 'Logs'}));
        expect(screen.getByRole('dialog', {name: 'Logs of the exec e1 of n1'})).toBeInTheDocument();
    });

    test('an orchestration failed: its error beside its state; of the node, its logs of the node', async () => {
        view('?view=orchestrations');
        const orchestrations = await screen.findByRole('table', {name: 'Orchestrations'});
        const [row, older] = within(orchestrations).getAllByRole('row').slice(1);
        // The latest first, one of no start time last.
        expect(older).toHaveTextContent('ns1/svc/web');
        expect(row).toHaveTextContent('failed: boom');
        expect(row).toHaveTextContent('(the node)');
        fireEvent.click(within(row).getByRole('button', {name: 'Logs'}));
        expect(screen.getByRole('dialog', {name: 'Logs of the orchestration o1 of n1'})).toBeInTheDocument();
    });

    test('an action asked, then dismissed by Escape: nothing sent', async () => {
        view();
        await screen.findByRole('table', {name: 'Components'});
        fireEvent.click(screen.getByRole('button', {name: 'Actions on the listener api.inet'}));
        fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', {name: 'Restart'}));
        const dialog = screen.getByRole('dialog', {name: /^Confirm: /});
        fireEvent.keyDown(dialog, {key: 'Escape'});
        expect(screen.queryByRole('dialog', {name: /^Confirm: /})).toBeNull();
        fireEvent.click(screen.getByRole('button', {name: 'Actions on the listener api.inet'}));
        fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', {name: 'Restart'}));
        fireEvent.click(within(screen.getByRole('dialog', {name: /^Confirm: /})).getByRole('button', {name: 'Cancel'}));
        expect(requests.some((r) => r.method === 'POST')).toBe(false);
    });

    test('the node dropped, its live heartbeats gone: none shown, not those of the cluster status read before', async () => {
        act(() => useEventStore.setState({heartbeatStatus: {n1: daemonOf().heartbeat}}));
        view();
        const heartbeats = await screen.findByRole('table', {name: 'Heartbeats'});
        await waitFor(() => expect(within(heartbeats).getByRole('row', {name: /hb#1\.rx/})).toBeInTheDocument());
        act(() => useEventStore.setState({heartbeatStatus: {}}));
        await waitFor(() => expect(screen.queryByRole('row', {name: /hb#1\.rx/})).toBeNull());
        // Back: its own again.
        act(() => useEventStore.setState({heartbeatStatus: {n1: daemonOf().heartbeat}}));
        expect(await screen.findByRole('row', {name: /hb#1\.rx/})).toBeInTheDocument();
    });

    test('a stream restarted while its events tell it: followed until they show it created anew', async () => {
        const live = daemonOf().heartbeat;
        act(() => useEventStore.setState({heartbeatStatus: {n1: live}}));
        view();
        await screen.findByRole('table', {name: 'Heartbeats'});
        fireEvent.click(screen.getByRole('button', {name: 'Actions on hb#1.rx'}));
        fireEvent.click(within(screen.getByRole('menu', {name: 'Actions on hb#1.rx'})).getByRole('menuitem', {name: 'Restart'}));
        confirm();
        await waitFor(() => expect(trayEntries()).toEqual([['Restart', 'the hb#1.rx heartbeat stream of n1', 'running']]));
        const restarted = structuredClone(live);
        restarted.streams[0].created_at = 'h1-again';
        act(() => useEventStore.setState({heartbeatStatus: {n1: restarted}}));
        await waitFor(() => expect(trayEntries()).toEqual([['Restart', 'the hb#1.rx heartbeat stream of n1', 'succeeded']]));
    });

    test.each([
        ['dropped by the daemon (410)', () => new Response(null, {status: 410})],
        ['read ended', () => new Response(JSON.stringify({state: 'exited'}), {status: 200})],
    ])('an execution terminated, followed until %s', async (_, answer) => {
        override['daemon/exec/id/e2'] = answer;
        view('?view=executions');
        const execs = await screen.findByRole('table', {name: 'Executions'});
        fireEvent.click(within(within(execs).getAllByRole('row')[1]).getByRole('button', {name: 'Terminate'}));
        confirm();
        await waitFor(() => expect(trayEntries()).toEqual([['Terminate', '"om ns1/svc/web instance status" on n1', 'succeeded']]));
    });

    test('an execution terminated, still running when read: followed on', async () => {
        override['daemon/exec/id/e2'] = () => new Response(JSON.stringify({state: 'running'}), {status: 200});
        view('?view=executions');
        const execs = await screen.findByRole('table', {name: 'Executions'});
        fireEvent.click(within(within(execs).getAllByRole('row')[1]).getByRole('button', {name: 'Terminate'}));
        confirm();
        await waitFor(() => expect(requests.some((r) => r.url.endsWith('daemon/exec/id/e2'))).toBe(true));
        expect(trayEntries()).toEqual([['Terminate', '"om ns1/svc/web instance status" on n1', 'running']]);
    });

    test('the listener restarted, the status not read at first: followed on, done once read', async () => {
        let reads = 0;
        override['cluster/status'] = ({method}) => {
            reads += 1;
            // The view's own read, then the first of the follow refused.
            if (method === 'GET' && reads === 2) return new Response('{}', {status: 503});
            return new Response(JSON.stringify(api['cluster/status']), {status: 200});
        };
        view();
        await screen.findByRole('table', {name: 'Components'});
        fireEvent.click(screen.getByRole('button', {name: 'Actions on the listener api.inet'}));
        fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', {name: 'Restart'}));
        api['cluster/status'].cluster.node.n1.daemon.listener.updated_at = 'u2';
        confirm();
        await waitFor(() => expect(trayEntries()).toEqual([['Restart', 'the api.inet listener of n1', 'succeeded']]), {timeout: 5000});
        expect(reads).toBeGreaterThanOrEqual(3);
    });
});
