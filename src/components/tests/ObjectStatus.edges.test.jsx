import {useState} from 'react';
import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import {MemoryRouter} from 'react-router-dom';
import ObjectStatus from '../ObjectStatus';
import {PanelHeaderContext} from '../../app/panel-header';
import useEventStore from '../../hooks/useEventStore.js';
import {useMenuState} from '../../hooks/useSidebarAlerts';
import {useActionTracker} from '../../app/action-tracker';
import dns from '../../app/tests/fixtures/system-svc-dns.json';

const {mockApiFetch, mockRetain} = vi.hoisted(() => ({mockApiFetch: vi.fn(), mockRetain: vi.fn()}));

vi.mock('../../services/api.jsx', () => ({
    apiFetch: mockApiFetch,
    getResponseErrorMessage: async (response) => response.detail ?? '',
}));
vi.mock('../../eventSourceManager.jsx', () => ({
    retainEventReception: (...args) => {
        mockRetain(...args);
        return () => {};
    },
}));

/** Answers the object, its nodes not frozen as the stream of the menu says them. */
const answer = (object) => {
    useMenuState.setState({nodeStatus: Object.fromEntries(Object.keys(object.instance).map((node) => [node, {}]))});
    mockApiFetch.mockImplementation(() => Promise.resolve({data: object}));
};

const pick = (label) => fireEvent.click(screen.getByRole('menuitem', {name: label}));
const confirm = (action) => fireEvent.click(within(screen.getByRole('dialog', {name: new RegExp(action, 'i')})).getByRole('button', {name: 'Confirm'}));

describe('ObjectStatus, edges', () => {
    let posted;

    beforeEach(() => {
        vi.clearAllMocks();
        localStorage.setItem('authToken', 'tok');
        useActionTracker.setState({tracked: [], revealed: 0});
        posted = [];
        global.fetch = vi.fn((url, options) => {
            posted.push(`${options.method} ${url}`);
            return Promise.resolve({ok: true, status: 200});
        });
    });

    afterEach(() => {
        localStorage.clear();
        useMenuState.setState({nodeStatus: {}, objects: {}});
        useEventStore.setState({instanceMonitor: {}, instanceConfig: {}, objectStatus: {}});
    });

    test('no session token: the board read, no stream claimed', async () => {
        localStorage.clear();
        answer(dns);
        render(<ObjectStatus path="system/svc/dns"/>);
        await screen.findByRole('table');
        expect(mockRetain).not.toHaveBeenCalled();
    });

    test('an older read failing after a later one answered: dropped, no error said', async () => {
        answer(dns);
        render(<ObjectStatus path="system/svc/dns"/>);
        await screen.findByRole('table');
        const reads = () => mockApiFetch.mock.calls.length;
        const before = reads();
        let failOlder;
        mockApiFetch.mockImplementationOnce(() => new Promise((_, reject) => {
            failOlder = () => reject(new Error('timed out'));
        }));
        act(() => useEventStore.setState((s) => ({objectStatus: {...s.objectStatus, 'system/svc/dns': {avail: 'warn'}}})));
        await waitFor(() => expect(reads()).toBe(before + 1));
        act(() => useEventStore.setState((s) => ({objectStatus: {...s.objectStatus, 'system/svc/dns': {avail: 'up'}}})));
        await waitFor(() => expect(reads()).toBe(before + 2));
        await act(async () => failOlder());
        expect(screen.queryByText(/timed out/)).not.toBeInTheDocument();
        expect(screen.getByRole('table')).toBeInTheDocument();
    });

    test('an orchestration in progress of no id: its badge, its abort', async () => {
        act(() => useEventStore.setState({instanceMonitor: {'dev3n1:system/svc/dns': {global_expect: 'frozen'}}}));
        answer(dns);
        render(<ObjectStatus path="system/svc/dns" onOrchestrationLogs={vi.fn()}/>);
        await screen.findByRole('table');
        fireEvent.click(screen.getByRole('button', {name: 'Orchestration in progress: frozen'}));
        expect(screen.getByRole('menuitem', {name: 'Abort'})).toBeInTheDocument();
    });

    test('a child whose availability is not known: its mark said unknown', async () => {
        useEventStore.setState({instanceConfig: {'system/svc/dns': {dev3n1: {children: ['system/svc/ghost']}}}});
        answer(dns);
        render(<MemoryRouter><ObjectStatus path="system/svc/dns"/></MemoryRouter>);
        await screen.findByRole('table');
        const relation = document.querySelector('[data-relation="system/svc/ghost"]');
        expect(relation).toHaveTextContent(/^unknownsystem\/svc\/ghost$/);
    });

    test('in a panel, an object saying none of its policies: no badge, the actions in the title bar', async () => {
        const {topology: _t, orchestrate: _o, placement_policy: _p, ...bare} = dns;
        answer(bare);
        function InPanel() {
            const [title, setTitle] = useState(null);
            const [actions, setActions] = useState(null);
            return (
                <>
                    <div ref={setTitle}/>
                    <div data-testid="bar-actions" ref={setActions}/>
                    <PanelHeaderContext.Provider value={{title, actions}}>
                        <ObjectStatus path="system/svc/dns"/>
                    </PanelHeaderContext.Provider>
                </>
            );
        }
        render(<InPanel/>);
        await screen.findByRole('table');
        expect(screen.queryByLabelText('Policies')).toBeNull();
        expect(within(screen.getByTestId('bar-actions')).getByRole('button', {name: 'Actions'})).toBeInTheDocument();
    });

    test('the note of an object stopped on purpose starts it, where its orchestration decides', async () => {
        const at = '2026-10-28T10:00:00Z';
        answer({
            avail: 'down', overall: 'down', topology: 'failover', orchestrate: 'ha',
            instance: {n1: {
                status: {avail: 'down', overall: 'down', stopped_at: at, resource: {'fs#1': {status: 'down', type: 'fs.flag'}}},
                monitor: {state: 'idle', updated_at: at},
            }},
        });
        render(<ObjectStatus path="root/svc/s"/>);
        await screen.findAllByText(/stopped on purpose/);
        const note = screen.getAllByText(/stopped on purpose/).map((e) => e.closest('li')).find((li) => li && within(li).queryByRole('button', {name: 'Start'}));
        fireEvent.click(within(note).getByRole('button', {name: 'Start'}));
        expect(screen.getByRole('dialog', {name: /start/i})).toHaveTextContent('root/svc/s');
        confirm('start');
        await waitFor(() => expect(posted).toEqual(['POST /api/object/path/root/svc/s/action/start']));
    });

    test('two instances of three picked: said by their nodes', async () => {
        const three = structuredClone(dns);
        three.instance.dev3n3 = structuredClone(three.instance.dev3n2);
        three.scope = [...three.scope, 'dev3n3'];
        answer(three);
        render(<ObjectStatus path="system/svc/dns"/>);
        await screen.findByRole('table');
        fireEvent.click(screen.getByRole('checkbox', {name: 'Select the instance on dev3n1'}));
        fireEvent.click(screen.getByRole('checkbox', {name: 'Select the instance on dev3n2'}));
        fireEvent.click(screen.getByRole('button', {name: /^Actions on/}));
        pick('Freeze');
        expect(screen.getByRole('dialog', {name: /freeze/i})).toHaveTextContent('system/svc/dns on dev3n1, dev3n2');
    });

    test('a resource of no type picked: the actions of its group offered', async () => {
        const untyped = structuredClone(dns);
        for (const instance of Object.values(untyped.instance)) delete instance.status.resource['container#janitor'].type;
        answer(untyped);
        render(<ObjectStatus path="system/svc/dns"/>);
        await screen.findByRole('table');
        fireEvent.click(screen.getByRole('checkbox', {name: 'Select container#janitor on all its nodes'}));
        fireEvent.click(screen.getByRole('button', {name: /^Actions on/}));
        pick('Start');
        confirm('start');
        await waitFor(() => expect(posted).toEqual([
            'POST /api/node/name/dev3n1/instance/path/system/svc/dns/action/start?rid=container%23janitor',
            'POST /api/node/name/dev3n2/instance/path/system/svc/dns/action/start?rid=container%23janitor',
        ]));
    });

    test('a backup into a store picked: its sync update asks for no peer to sync to, as the instance panel and the Resources page', async () => {
        const stored = structuredClone(dns);
        for (const instance of Object.values(stored.instance)) {
            instance.status.resource['sync#bk'] = {status: 'n/a', type: 'sync.store', label: 'backup'};
        }
        answer(stored);
        render(<ObjectStatus path="system/svc/dns"/>);
        await screen.findByRole('table');
        fireEvent.click(screen.getByRole('checkbox', {name: 'Select sync#bk on all its nodes'}));
        fireEvent.click(screen.getByRole('button', {name: /^Actions on/}));
        const update = screen.getByRole('menuitem', {name: /^Sync update/});
        expect(update).not.toHaveTextContent('peers');
        fireEvent.click(update);
        const dialog = screen.getByRole('dialog', {name: /sync update/i});
        // Its options, folded: those of a store's, no --target.
        fireEvent.click(within(dialog).getByText('Options'));
        expect(within(dialog).getByText('--force')).toBeInTheDocument();
        expect(within(dialog).queryByText('--target')).toBeNull();
    });
});
