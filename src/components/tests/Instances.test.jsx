import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import {MemoryRouter, useLocation, useNavigate} from 'react-router-dom';
import {vi} from 'vitest';
import Instances, {actedOnLines, commonInstanceActions} from '../Instances';
import {trackRefused} from '../../app/action-tracker';
import useEventStore from '../../hooks/useEventStore.js';
import {useMenuState} from '../../hooks/useSidebarAlerts';
import {reloadHiddenColumns} from '../../ui/components/column-choice';

const {mockRetain, mockRelease} = vi.hoisted(() => ({mockRetain: vi.fn(), mockRelease: vi.fn()}));
vi.mock('../../eventSourceManager', () => ({
    retainEventReception: (...args) => {
        mockRetain(...args);
        return mockRelease;
    },
}));

// The confirmation dialogs are tested on their own: here, what is confirmed.
vi.mock('../ActionDialogManager', () => ({
    default: ({pendingAction, target, names, handleConfirm}) => (pendingAction === null ? null : (
        <div role="alertdialog" aria-label={`${pendingAction.action} ${target}`}>
            <ul aria-label="names">{(names ?? []).map((n) => <li key={n}>{n}</li>)}</ul>
            <button type="button" onClick={() => handleConfirm(pendingAction.action, {})}>Confirm</button>
        </div>
    )),
}));
// What the actions tray is told of what the selection held and the action left out.
vi.mock('../../app/action-tracker', async (importOriginal) => ({...(await importOriginal()), trackRefused: vi.fn()}));

const ZERO = '0001-01-01T00:00:00Z';
const STATUSES = {
    'ns1/svc/web': {
        n1: {avail: 'up', overall: 'up', provisioned: 'true', frozen_at: ZERO, stopped_at: ZERO, last_started_at: '2026-12-07T10:00:00Z', status_group: {fs: 'up', ip: 'up'}},
        n2: {avail: 'down', overall: 'down', provisioned: 'true', frozen_at: ZERO, stopped_at: ZERO, status_group: {ip: 'down', fs: 'down'}},
    },
    'ns1/svc/db': {n1: {avail: 'down', overall: 'warn', provisioned: 'false', frozen_at: '2026-12-07T09:00:00Z', stopped_at: ZERO}},
    'ns1/cfg/conf': {n1: {avail: 'n/a', overall: 'n/a', provisioned: 'n/a'}},
};
const MONITORS = {
    'n1:ns1/svc/web': {state: 'idle', global_expect: 'none', local_expect: 'started', is_ha_leader: true},
    'n2:ns1/svc/web': {state: 'idle'},
    'n1:ns1/svc/db': {state: 'start failed', global_expect: 'started'},
};
const CONFIGS = {'ns1/svc/web': {n1: {topology: 'failover', orchestrate: 'ha'}}};
// The objects, as their status says them: web up, db down and degraded, frozen; conf none of its own.
const OBJECTS = {
    'ns1/svc/web': {avail: 'up', overall: 'up', frozen: 'unfrozen', provisioned: 'true'},
    'ns1/svc/db': {avail: 'down', overall: 'warn', frozen: 'frozen', provisioned: 'false'},
};

function Search() {
    return <output data-testid="search">{decodeURIComponent(useLocation().search)}</output>;
}

describe('Instances', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        localStorage.setItem('authToken', 'tok');
        useEventStore.setState({objectStatus: OBJECTS, objectInstanceStatus: STATUSES, instanceMonitor: MONITORS, instanceConfig: CONFIGS});
        useMenuState.setState({objects: {'ns1/svc/web': {avail: 'up'}, 'ns1/svc/db': {avail: 'down'}}, volChildren: {}});
    });

    afterEach(() => {
        localStorage.clear();
        // The columns chosen kept in memory too: none for the next test.
        reloadHiddenColumns();
    });

    const renderView = (url = '/instances') => render(<MemoryRouter initialEntries={[url]}><Instances/><Search/></MemoryRouter>);
    const table = () => screen.getByRole('table', {name: 'The instances of the cluster'});
    const keys = () => within(table()).getAllByRole('row').slice(1).map((r) => r.getAttribute('data-instance')).filter(Boolean);
    const row = (key) => table().querySelector(`[data-instance="${key}"]`);

    test('a line per instance of every object on every node, live from the event stream', () => {
        renderView();
        expect(mockRetain).toHaveBeenCalledWith('tok', expect.arrayContaining(['InstanceStatusUpdated', 'InstanceMonitorUpdated']));
        expect(keys()).toEqual(['ns1/cfg/conf@n1', 'ns1/svc/db@n1', 'ns1/svc/web@n1', 'ns1/svc/web@n2']);
        const web = within(row('ns1/svc/web@n1'));
        expect(web.getByRole('button', {name: 'ns1/svc/web'})).toBeInTheDocument();
        expect(web.getByRole('button', {name: 'n1'})).toBeInTheDocument();
        expect(row('ns1/svc/web@n1')).toHaveTextContent('leader');
        expect(row('ns1/svc/web@n1')).toHaveTextContent('idle · started');
        expect(row('ns1/svc/web@n1').querySelector('td[data-orchestrate]')).toHaveTextContent(/^ha$/);
        expect(row('ns1/svc/web@n1').querySelector('td[data-topology]')).toHaveTextContent(/^failover$/);
        // Down, its object up on another node: passive, no issue.
        expect(row('ns1/svc/web@n2')).toHaveTextContent('passive');
        // Its monitor failed, a global expect, frozen, not provisioned, degraded.
        const db = row('ns1/svc/db@n1');
        expect(db).toHaveTextContent('start failed');
        expect(db).toHaveTextContent('started');
        // Not provisioned, the instance and its object: each its mark.
        expect(within(db).getAllByRole('img', {name: /not provisioned/i})).toHaveLength(2);
        expect(screen.getByText('4 / 4')).toBeInTheDocument();
    });

    test('the instances of an object together, the object once, its cell across their rows', () => {
        renderView();
        const spanned = [...table().querySelectorAll('td[data-object-span]:not([data-object-status]):not([data-orchestrate]):not([data-topology])')]
            .map((td) => [td.textContent, td.rowSpan, td.closest('tr').getAttribute('data-instance')]);
        expect(spanned).toEqual([['ns1/cfg/conf', 1, 'ns1/cfg/conf@n1'], ['ns1/svc/db', 1, 'ns1/svc/db@n1'], ['ns1/svc/web', 2, 'ns1/svc/web@n1']]);
        // The second instance of web: under the cell of the first, its own one for its card on a phone alone.
        const second = row('ns1/svc/web@n2');
        expect(second.querySelector('td[data-object-span]')).toBeNull();
        expect(within(second).getByRole('button', {name: 'ns1/svc/web', hidden: true}).closest('td')).toHaveClass('hidden', 'max-md:flex');
    });

    test('a body per object, its instances: hovered, the object cell lit with the row; arrows across the groups', () => {
        renderView();
        const bodies = [...table().querySelectorAll('tbody[data-object-group]')]
            .map((body) => [...body.querySelectorAll('tr')].map((r) => r.getAttribute('data-instance')));
        expect(bodies).toEqual([['ns1/cfg/conf@n1'], ['ns1/svc/db@n1'], ['ns1/svc/web@n1', 'ns1/svc/web@n2']]);
        // The hover of a group, in the classes of the table (index.css draws them).
        expect(table().className).toContain('[&>tbody[data-object-group]:hover>tr>td[data-object-span]]:bg-row-hover');
        expect(table().className).toContain('[&>tbody[data-object-group]:has(>tr>td[data-object-span]:hover)>tr]:bg-row-hover');
        // Down from the last instance of an object, the first of the next: the rows one list to the keys.
        const db = row('ns1/svc/db@n1');
        db.focus();
        fireEvent.keyDown(db, {key: 'ArrowDown'});
        expect(document.activeElement).toBe(row('ns1/svc/web@n1'));
        fireEvent.keyDown(document.activeElement, {key: 'End'});
        expect(document.activeElement).toBe(row('ns1/svc/web@n2'));
        fireEvent.keyDown(document.activeElement, {key: 'Home'});
        expect(document.activeElement).toBe(row('ns1/cfg/conf@n1'));
    });

    test('sorted by another column, the objects by their first instance, their instances together', () => {
        renderView();
        fireEvent.click(screen.getByRole('button', {name: /^Status/}));
        // down first: db@n1, then web, whose n2 is down, with its n1 up next to it; n/a last.
        expect(keys()).toEqual(['ns1/svc/db@n1', 'ns1/svc/web@n2', 'ns1/svc/web@n1', 'ns1/cfg/conf@n1']);
        expect(table().querySelector('[data-instance="ns1/svc/web@n2"] td[data-object-span]').rowSpan).toBe(2);
        expect(table().querySelector('[data-instance="ns1/svc/web@n2"] td[data-object-status]').rowSpan).toBe(2);
    });

    test('the orchestrate and the topology a column each, as on the objects list, once over the instances of an object; sorted by either', () => {
        renderView();
        expect(screen.getByRole('button', {name: /^Orchestrate/})).toBeInTheDocument();
        // Right after the object, read with its name.
        const headers = within(table()).getAllByRole('columnheader').map((th) => th.textContent.replace(/[▲▼]/g, '').trim()).filter(Boolean);
        expect(headers.slice(0, 4)).toEqual(['Object', 'Orchestrate', 'Topology', 'Object status']);
        const cells = [...row('ns1/svc/web@n1').querySelectorAll('td')].slice(1, 5).map((td) => td.textContent);
        expect(cells).toEqual(['ns1/svc/web', 'ha', 'failover', 'up']);
        // web: its configuration known on n1 alone, said once across both its rows.
        const web = row('ns1/svc/web@n1');
        expect(web.querySelector('td[data-orchestrate]').rowSpan).toBe(2);
        expect(web.querySelector('td[data-topology]')).toHaveTextContent(/^failover$/);
        expect(web.querySelector('td[data-topology]').rowSpan).toBe(2);
        expect(row('ns1/svc/web@n2').querySelector('td[data-orchestrate]')).toBeNull();
        expect(row('ns1/svc/web@n2').querySelector('td[data-topology]')).toBeNull();
        // Filtered to n2, whose configuration is not known yet: the object's all the same.
        fireEvent.change(screen.getAllByRole('searchbox')[0], {target: {value: 'n2'}});
        expect(row('ns1/svc/web@n2').querySelector('td[data-topology]')).toHaveTextContent(/^failover$/);
        fireEvent.change(screen.getAllByRole('searchbox')[0], {target: {value: ''}});
        fireEvent.click(screen.getByRole('button', {name: /^Topology/}));
        // web alone has a topology: "–" before "failover", its instances together.
        expect(keys().slice(-2)).toEqual(['ns1/svc/web@n1', 'ns1/svc/web@n2']);
        expect(row('ns1/svc/db@n1').querySelector('td[data-topology]')).toHaveTextContent('–');
    });

    test('narrower, the orchestrate and the topology in one column, as the objects list folds them', () => {
        const original = window.matchMedia;
        window.matchMedia = (query) => ({
            matches: query === '(max-width:899.95px)',
            addEventListener() {},
            removeEventListener() {},
        });
        try {
            renderView();
            expect(screen.getByRole('button', {name: /^Orchestration/})).toBeInTheDocument();
            expect(screen.queryByRole('button', {name: /^Topology/})).toBeNull();
            expect(row('ns1/svc/web@n1').querySelector('td[data-orchestration]')).toHaveTextContent('ha · failover');
            expect(row('ns1/svc/web@n1').querySelector('td[data-orchestration]').rowSpan).toBe(2);
            expect(row('ns1/svc/web@n2').querySelector('td[data-orchestration]')).toBeNull();
            expect(row('ns1/svc/web@n1').querySelector('td[data-topology]')).toBeNull();
        } finally {
            window.matchMedia = original;
        }
    });

    test('a phone: the filters on a line, the count, the columns and Select on the next; selected, a bar of the selection', () => {
        const original = window.matchMedia;
        window.matchMedia = (query) => ({
            matches: query.includes('max-width'),
            addEventListener() {},
            removeEventListener() {},
        });
        try {
            renderView();
            expect(screen.queryByText('Select instances to act on them')).not.toBeInTheDocument();
            const tools = () => document.querySelector('[data-list-tools]');
            expect(within(tools()).getByText('4 / 4')).toBeInTheDocument();
            fireEvent.click(within(tools()).getByRole('button', {name: 'Select'}));
            fireEvent.click(within(row('ns1/svc/web@n1')).getByRole('checkbox'));
            const bar = document.querySelector('[data-selection-bar]');
            expect(bar).toHaveTextContent('1 selected');
            expect(within(bar).getByRole('button', {name: /Actions/})).toBeInTheDocument();
            fireEvent.click(within(bar).getByRole('button', {name: 'Cancel'}));
            expect(document.querySelector('[data-selection-bar]')).toBeNull();
            expect(within(row('ns1/svc/web@n1')).getByRole('checkbox')).not.toBeChecked();
        } finally {
            window.matchMedia = original;
        }
    });

    test('the status of the object, as the objects list draws it, once over its instances', () => {
        renderView();
        const status = (key) => row(key).querySelector('td[data-object-status]');
        expect(status('ns1/svc/web@n1')).toHaveTextContent(/^up$/);
        expect(status('ns1/svc/web@n1').rowSpan).toBe(2);
        // The second instance under the cell of the first: its own copy for its card on a phone alone.
        expect(status('ns1/svc/web@n2')).toBeNull();
        // db: down, degraded, frozen, not provisioned, as on the objects list.
        const db = within(status('ns1/svc/db@n1'));
        expect(status('ns1/svc/db@n1')).toHaveTextContent('down');
        expect(db.getByRole('img', {name: /degraded/i})).toBeInTheDocument();
        expect(db.getByRole('img', {name: /not provisioned/i})).toBeInTheDocument();
        // No status of its own: n/a.
        expect(status('ns1/cfg/conf@n1')).toHaveTextContent('n/a');
    });

    test('sorted and filtered by the status of the object', () => {
        renderView();
        fireEvent.click(screen.getByRole('button', {name: /^Object status/}));
        expect(keys()).toEqual(['ns1/svc/db@n1', 'ns1/cfg/conf@n1', 'ns1/svc/web@n1', 'ns1/svc/web@n2']);
        cleanup();
        renderView('/instances?objectStatus=up');
        expect(keys()).toEqual(['ns1/svc/web@n1', 'ns1/svc/web@n2']);
    });

    test('the overall state of each instance in a column of its own, sorted and filtered by it', () => {
        renderView();
        expect(screen.getByRole('button', {name: /^Overall/})).toBeInTheDocument();
        const overall = (key) => row(key).querySelector('td[data-overall]');
        // db: down, but warn overall; no degraded mark by its availability, its column says it.
        expect(overall('ns1/svc/db@n1')).toHaveTextContent('warn');
        const instanceStatus = overall('ns1/svc/db@n1').previousElementSibling;
        expect(within(instanceStatus).queryByRole('img', {name: /degraded/i})).not.toBeInTheDocument();
        // Its object degraded, said in the status of the object.
        expect(within(row('ns1/svc/db@n1').querySelector('td[data-object-status]')).getByRole('img', {name: /degraded/i})).toBeInTheDocument();
        expect(overall('ns1/svc/web@n1')).toHaveTextContent('up');
        expect(overall('ns1/cfg/conf@n1')).toHaveTextContent('n/a');
        fireEvent.click(screen.getByRole('button', {name: /^Overall/}));
        expect(keys()).toEqual(['ns1/svc/web@n2', 'ns1/svc/web@n1', 'ns1/cfg/conf@n1', 'ns1/svc/db@n1']);
        cleanup();
        renderView('/instances?overall=warn');
        expect(keys()).toEqual(['ns1/svc/db@n1']);
    });

    test('the status of each resource group of an instance, as its agent says it, in a column of its own', () => {
        renderView();
        const groups = (key) => row(key).querySelector('td[data-groups]');
        // In the order the actions run them: ip before fs.
        const of = (key) => [...groups(key).querySelectorAll('[data-group]')].map((li) => [li.dataset.group, li.dataset.groupStatus]);
        expect(of('ns1/svc/web@n1')).toEqual([['ip', 'up'], ['fs', 'up']]);
        expect(of('ns1/svc/web@n2')).toEqual([['ip', 'down'], ['fs', 'down']]);
        expect(groups('ns1/svc/web@n2').querySelector('[data-group="ip"]')).toHaveTextContent(/^ip\s*down$/);
        expect(groups('ns1/svc/web@n2').querySelector('[data-group="ip"] [data-state]').dataset.state).toBe('down');
        // None reported: a dash.
        expect(groups('ns1/cfg/conf@n1')).toHaveTextContent(/^–$/);
        fireEvent.click(screen.getByRole('button', {name: /^Groups/}));
        // Those of none first; the instances of web among themselves by theirs.
        expect(keys().slice(2)).toEqual(['ns1/svc/web@n2', 'ns1/svc/web@n1']);
    });

    test('a line clicked opens its instance panel, for its details', () => {
        renderView();
        fireEvent.click(row('ns1/svc/web@n2').querySelectorAll('td')[3]);
        expect(screen.getByTestId('search').textContent).toMatch(/peek=instance.*ns1\/svc\/web@n2/);
    });

    test('Problems, a filter as the others: down for no reason, in warn or degraded, its monitor failed', () => {
        renderView();
        // A popover among those of the facets, its two values counted.
        const problems = document.querySelector('[data-filter="Problems"]');
        expect(problems.closest('[data-filter-toolbar]')).not.toBeNull();
        expect(within(problems).getByText('All')).toBeInTheDocument();
        fireEvent.click(within(problems).getByRole('checkbox', {name: /with a problem/}));
        expect(keys()).toEqual(['ns1/svc/db@n1']);
        expect(screen.getByTestId('search')).toHaveTextContent('problem=yes');
        // One value at most: the other chosen, the first unchosen; chosen again, none.
        fireEvent.click(within(problems).getByRole('checkbox', {name: /no problem/}));
        expect(within(problems).getByRole('checkbox', {name: /with a problem/})).not.toBeChecked();
        expect(keys()).not.toContain('ns1/svc/db@n1');
        expect(screen.getByTestId('search')).toHaveTextContent('problem=no');
        fireEvent.click(within(problems).getByRole('checkbox', {name: /no problem/}));
        expect(keys()).toHaveLength(4);
        cleanup();
        // Those with none.
        renderView('/instances?problem=no');
        expect(keys()).not.toContain('ns1/svc/db@n1');
        cleanup();
        // An address of before: the instances with a problem.
        renderView('/instances?problems=1');
        expect(keys()).toEqual(['ns1/svc/db@n1']);
        expect(screen.getByTestId('search')).toHaveTextContent('problem=yes');
        expect(screen.getByTestId('search')).not.toHaveTextContent('problems=');
    });

    test('filtered from the address, by node and marks; by words; sorted', () => {
        renderView('/instances?node=n1&marks=leader');
        expect(keys()).toEqual(['ns1/svc/web@n1']);
        cleanupAndRender('/instances?kind=cfg');
        expect(keys()).toEqual(['ns1/cfg/conf@n1']);
        cleanupAndRender('/instances');
        fireEvent.change(screen.getAllByRole('searchbox')[0], {target: {value: 'db'}});
        expect(keys()).toEqual(['ns1/svc/db@n1']);
    });

    function cleanupAndRender(url) {
        cleanup();
        renderView(url);
    }

    test('Back to the list without filters: none, the filters of the page not written back over the address', () => {
        let navigate;
        const Nav = () => {
            navigate = useNavigate();
            return null;
        };
        render(<MemoryRouter initialEntries={['/instances', '/instances?node=n2']} initialIndex={1}><Instances/><Search/><Nav/></MemoryRouter>);
        expect(keys().every((k) => k.endsWith('@n2'))).toBe(true);
        act(() => navigate(-1));
        expect(keys()).toContain('ns1/svc/web@n1');
        expect(screen.getByTestId('search')).toHaveTextContent(/^$/);
    });

    test('instances selected: the actions every one takes, confirmed with their names', async () => {
        renderView();
        fireEvent.click(within(row('ns1/svc/web@n1')).getByRole('checkbox'));
        fireEvent.click(within(row('ns1/svc/db@n1')).getByRole('checkbox'));
        expect(screen.getAllByText('2 selected')[0]).toBeInTheDocument();
        await act(async () => fireEvent.click(screen.getAllByRole('button', {name: 'Actions on the instances selected'})[0]));
        await act(async () => fireEvent.click(screen.getByRole('menuitem', {name: /^Freeze/})));
        const dialog = screen.getByRole('alertdialog', {name: /^freeze/});
        expect(within(dialog).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['ns1/svc/db@n1', 'ns1/svc/web@n1']);
    });

    test('the lines acted on: the cluster\'s only when they are the whole selection, never swept along with others', () => {
        const line = (kind, key) => ({kind, key, marks: []});
        const cluster = [line('ccfg', 'cluster@n1'), line('ccfg', 'cluster@n2')];
        const web = line('svc', 'ns1/svc/web@n1');
        expect(actedOnLines([...cluster, web])).toEqual([web]);
        expect(actedOnLines(cluster)).toEqual(cluster);
        expect(actedOnLines([])).toEqual([]);
    });

    describe('the cluster\'s lines in a selection', () => {
        const clusterStatus = {n1: {avail: 'n/a', overall: 'n/a', frozen_at: ZERO, stopped_at: ZERO}, n2: {avail: 'n/a', overall: 'n/a', frozen_at: ZERO, stopped_at: ZERO}};
        const openActions = async () => act(async () => fireEvent.click(screen.getAllByRole('button', {name: 'Actions on the instances selected'})[0]));
        beforeEach(() => {
            useEventStore.setState({objectInstanceStatus: {...STATUSES, cluster: clusterStatus}});
            global.fetch = vi.fn(() => Promise.resolve({ok: true, status: 200, json: async () => ({}), clone() { return this; }}));
        });

        test('all selected: the action goes to the instances of the objects, the cluster\'s lines left out and said so, no node frozen', async () => {
            renderView('/instances?kind=svc,ccfg');
            fireEvent.click(within(table()).getAllByRole('checkbox')[0]);
            await openActions();
            // The actions of the services, not those the cluster\'s lines alone would leave.
            expect(screen.getAllByRole('menuitem', {name: /^Start/}).length).toBeGreaterThan(0);
            await act(async () => fireEvent.click(screen.getByRole('menuitem', {name: /^Freeze/})));
            const dialog = screen.getByRole('alertdialog', {name: /^freeze/});
            const names = within(dialog).getAllByRole('listitem').map((li) => li.textContent);
            expect(names.some((n) => n.startsWith('cluster@'))).toBe(false);
            expect(names).toContain('ns1/svc/web@n1');
            await act(async () => fireEvent.click(within(dialog).getByRole('button', {name: 'Confirm'})));

            const urls = global.fetch.mock.calls.map(([url]) => String(url));
            expect(urls.some((u) => /\/api\/node\/name\/[^/]+\/action\//.test(u))).toBe(false);
            expect(urls.some((u) => u.includes('ns1/svc/web'))).toBe(true);
            expect(trackRefused.mock.calls.map(([r]) => [r.action, r.subject, r.reason]).sort()).toEqual([
                ['freeze', 'cluster@n1', 'left out: the cluster is acted on alone'],
                ['freeze', 'cluster@n2', 'left out: the cluster is acted on alone'],
            ]);
        });

        test('the cluster\'s lines alone: their freeze offered, the freeze of their node', async () => {
            renderView('/instances?kind=ccfg');
            fireEvent.click(within(table()).getAllByRole('checkbox')[0]);
            await openActions();
            await act(async () => fireEvent.click(screen.getByRole('menuitem', {name: /^Freeze/})));
            const dialog = screen.getByRole('alertdialog', {name: /^freeze/});
            expect(within(dialog).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['cluster@n1', 'cluster@n2']);
            await act(async () => fireEvent.click(within(dialog).getByRole('button', {name: 'Confirm'})));
            const urls = global.fetch.mock.calls.map(([url]) => String(url));
            expect(urls.filter((u) => u.includes('/api/node/name/') && u.endsWith('/action/freeze')).length).toBe(2);
            expect(trackRefused).not.toHaveBeenCalled();
        });
    });

    test('commonInstanceActions: the actions all take; the cluster its freeze alone; clear where all failed', () => {
        const line = (kind, marks = []) => ({kind, marks});
        expect(commonInstanceActions([])).toEqual([]);
        expect(commonInstanceActions([line('ccfg'), line('svc')]).map((a) => a.name)).toEqual(['freeze', 'unfreeze']);
        expect(commonInstanceActions([line('cfg'), line('sec')]).map((a) => a.name)).toContain('key install');
        expect(commonInstanceActions([line('cfg'), line('svc')]).map((a) => a.name)).not.toContain('key install');
        expect(commonInstanceActions([line('svc', ['failed'])])[0].name).toBe('clear');
        expect(commonInstanceActions([line('svc', ['failed']), line('svc')]).map((a) => a.name)).not.toContain('clear');
    });

    describe('the columns chosen', () => {
        const headers = () => within(table()).getAllByRole('columnheader').slice(1).map((h) => h.textContent.replace(/[▲▼]/g, '').trim());
        const columns = () => screen.getByRole('group', {name: 'Columns'});
        const box = (name) => within(columns()).getByRole('checkbox', {name});
        const cells = (key) => [...row(key).querySelectorAll('td')].slice(1).map((td) => td.textContent);
        const ALL = ['Object', 'Orchestrate', 'Topology', 'Object status', 'Node', 'Status', 'Overall', 'Groups', 'Monitor', 'Last started'];
        const folded = (fn) => {
            const original = window.matchMedia;
            window.matchMedia = (query) => ({matches: query === '(max-width:899.95px)', addEventListener() {}, removeEventListener() {}});
            try {
                fn();
            } finally {
                window.matchMedia = original;
            }
        };

        test('every column at first, each ticked; the object and the node not to untick', () => {
            renderView();
            expect(headers()).toEqual(ALL);
            expect(within(columns()).getAllByRole('checkbox').map((c) => [c.closest('label').textContent, c.checked, c.disabled]))
                .toEqual(ALL.map((name) => [name, true, name === 'Object' || name === 'Node']));
            expect(document.querySelector('[data-column-picker] summary')).toHaveTextContent('Columns (10/10)');
        });

        test('one unticked, gone, its cells with it; kept in the browser, shown all again', () => {
            const {unmount} = renderView();
            fireEvent.click(box('Topology'));
            fireEvent.click(box('Object status'));
            fireEvent.click(box('Monitor'));
            expect(headers()).toEqual(['Object', 'Orchestrate', 'Node', 'Status', 'Overall', 'Groups', 'Last started']);
            expect(row('ns1/svc/web@n1').querySelector('td[data-topology]')).toBeNull();
            expect(row('ns1/svc/web@n1').querySelector('td[data-object-status]')).toBeNull();
            expect(cells('ns1/svc/web@n1').slice(0, 3)).toEqual(['ns1/svc/web', 'ha', 'n1']);
            expect(row('ns1/svc/web@n1')).not.toHaveTextContent('idle');
            // The second instance of web: its copies for its card, of the columns shown alone.
            expect(row('ns1/svc/web@n2').querySelectorAll('td')).toHaveLength(8);
            expect(document.querySelector('[data-column-picker] summary')).toHaveTextContent('Columns (7/10)');
            expect(JSON.parse(localStorage.getItem('om3.columns'))).toEqual({instances: ['topology', 'objectStatus', 'monitor']});
            unmount();
            reloadHiddenColumns();
            renderView();
            expect(headers()).toEqual(['Object', 'Orchestrate', 'Node', 'Status', 'Overall', 'Groups', 'Last started']);
            fireEvent.click(within(columns()).getByRole('button', {name: 'Reset to default columns'}));
            expect(headers()).toEqual(ALL);
            expect(localStorage.getItem('om3.columns')).toBeNull();
        });

        test('nothing to show: the empty line across the columns shown', () => {
            useEventStore.setState({objectInstanceStatus: {}, instanceMonitor: {}, instanceConfig: {}});
            localStorage.setItem('om3.columns', JSON.stringify({instances: ['started', 'overall']}));
            reloadHiddenColumns();
            renderView();
            expect(screen.getByText('No instance reported.').closest('td').colSpan).toBe(9);
        });

        test('folded, the orchestrate or the topology hidden: the other alone in the column, named as itself; both, no column', () => {
            folded(() => {
                localStorage.setItem('om3.columns', JSON.stringify({instances: ['orchestrate']}));
                reloadHiddenColumns();
                renderView();
                expect(headers().slice(0, 3)).toEqual(['Object', 'Topology', 'Object status']);
                expect(row('ns1/svc/web@n1').querySelector('td[data-orchestration]')).toHaveTextContent(/^failover$/);
                fireEvent.click(box('Topology'));
                expect(headers().slice(0, 2)).toEqual(['Object', 'Object status']);
                expect(row('ns1/svc/web@n1').querySelector('td[data-orchestration]')).toBeNull();
                fireEvent.click(box('Orchestrate'));
                expect(headers().slice(0, 2)).toEqual(['Object', 'Orchestrate']);
                expect(row('ns1/svc/web@n1').querySelector('td[data-orchestration]')).toHaveTextContent(/^ha$/);
            });
        });

        test('the column sorted on hidden: sorted on the object again', () => {
            renderView();
            fireEvent.click(screen.getByRole('button', {name: /^Status/}));
            expect(keys()).toEqual(['ns1/svc/db@n1', 'ns1/svc/web@n2', 'ns1/svc/web@n1', 'ns1/cfg/conf@n1']);
            fireEvent.click(box('Status'));
            expect(keys()).toEqual(['ns1/cfg/conf@n1', 'ns1/svc/db@n1', 'ns1/svc/web@n1', 'ns1/svc/web@n2']);
            // Shown again, not sorted on again.
            fireEvent.click(box('Status'));
            expect(keys()).toEqual(['ns1/cfg/conf@n1', 'ns1/svc/db@n1', 'ns1/svc/web@n1', 'ns1/svc/web@n2']);
        });
    });

    test('nothing reported: said so', () => {
        useEventStore.setState({objectInstanceStatus: {}, instanceMonitor: {}, instanceConfig: {}});
        renderView();
        expect(screen.getByText('No instance reported.')).toBeInTheDocument();
    });
});
