import {act, render as renderInDom, screen, within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {vi} from 'vitest';
import {ObjectResources, ObjectSchedules} from '../ObjectTabs';
import useEventStore from '../../hooks/useEventStore.js';
import {retainEventReception} from '../../eventSourceManager.jsx';

vi.mock('../../eventSourceManager.jsx', async (importOriginal) => ({
    ...(await importOriginal()),
    retainEventReception: vi.fn(() => vi.fn()),
}));

const render = (ui) => renderInDom(<MemoryRouter>{ui}</MemoryRouter>);

const NEVER = '0001-01-01T00:00:00Z';

/** The daemon answers `body` to any read; the addresses read kept. */
let read;
const answer = (body) => {
    read = [];
    global.fetch = vi.fn((url) => {
        read.push(url);
        return Promise.resolve(new Response(JSON.stringify(body), {status: 200, headers: {'Content-Type': 'application/json'}}));
    });
};

describe('ObjectTabs, what the answers may leave out', () => {
    beforeEach(() => {
        localStorage.setItem('authToken', 'tok');
        vi.mocked(retainEventReception).mockClear();
    });

    afterEach(() => {
        localStorage.clear();
        act(() => useEventStore.setState({instanceConfig: {}}));
    });

    test('a task run already, needing a collector, told by no node: its run, its requirement, no node link', async () => {
        answer({
            kind: 'ScheduleList',
            items: [{
                kind: 'ScheduleItem',
                data: {
                    action: 'pushinfo', key: 'pushinfo_schedule', schedule: '@60',
                    last_run_at: new Date(Date.now() - 60_000).toISOString(), next_run_at: NEVER,
                    require: '', require_collector: true, require_provisioned: false,
                },
            }],
        });
        render(<ObjectSchedules path="ns1/svc/web"/>);
        const table = await screen.findByRole('table', {name: 'Schedules'});
        const cells = within(within(table).getAllByRole('row')[1]).getAllByRole('cell');
        expect(cells[1]).toHaveTextContent(/^$/);
        expect(cells[3]).not.toHaveTextContent(/^–$/);
        expect(cells[3].querySelector('time')).not.toBeNull();
        expect(cells[4]).toHaveTextContent(/^–$/);
        expect(cells[5]).toHaveTextContent(/^collector$/);
    });

    test('signed out, the configurations of the instances are not asked for', async () => {
        localStorage.removeItem('authToken');
        answer({kind: 'ResourceInfoList', items: []});
        render(<ObjectResources path="ns1/svc/web"/>);
        await screen.findByText(/./, {selector: 'table, [role=alert], p'});
        expect(retainEventReception).not.toHaveBeenCalled();
    });

    test('a configuration telling no checksum, then one: read again as any change', async () => {
        act(() => useEventStore.setState({instanceConfig: {'ns1/svc/web': {n1: {resources: {'ip#0': {}}}}}}));
        answer({kind: 'ResourceInfoList', items: [{node: 'n1', object: 'ns1/svc/web', rid: 'ip#0', key: 'ipaddr', value: '10.0.0.11'}]});
        render(<ObjectResources path="ns1/svc/web" node="n1"/>);
        await screen.findByRole('table', {name: 'Resource information'});
        expect(read).toHaveLength(1);
        act(() => useEventStore.setState({instanceConfig: {'ns1/svc/web': {n1: {csum: 'b', resources: {'ip#0': {}}}}}}));
        await vi.waitFor(() => expect(read).toHaveLength(2));
    });
});
