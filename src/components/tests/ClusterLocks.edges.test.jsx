import {useEffect} from 'react';
import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {vi} from 'vitest';
import {ClusterLocks} from '../ClusterLocks';
import {AuthProvider, Login, useAuthDispatch} from '../../context/AuthProvider.jsx';
import {useActionTracker} from '../../app/action-tracker';

/** What the actions tray holds, the latest first: label, subject, state, reason. */
const tray = () => useActionTracker.getState().tracked.map((e) => [e.label, e.subject, e.state, e.error ?? null]);

const lock = (name, id, extra = {}) => ({
    name, id, node: 'n1', holder: `om pool claim ${name}`,
    acquired_at: '2026-10-21T10:00:00Z', expires_at: '2026-10-21T10:00:30Z', expires_in: '29.5s', ...extra,
});

const json = (body, status = 200) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});

describe('ClusterLocks, what the answers may leave out', () => {
    let requests;
    let locks;
    /** How a POST is answered; by default granted. */
    let acquire;
    /** How a DELETE is answered; by default released. */
    let release;

    beforeEach(() => {
        vi.useFakeTimers({shouldAdvanceTime: true});
        useActionTracker.setState({tracked: []});
        localStorage.setItem('authToken', 'tok');
        requests = [];
        locks = [lock('alloc', 'id-1')];
        acquire = async (body) => json(lock(body.name, `id-${body.name}`));
        release = async () => new Response(null, {status: 204});
        global.fetch = vi.fn(async (url, options = {}) => {
            const method = options.method ?? 'GET';
            requests.push(`${method} ${decodeURIComponent(url)}`);
            if (method === 'POST') return acquire(JSON.parse(options.body));
            if (method === 'DELETE') return release();
            return json({kind: 'ClusterLockList', items: locks});
        });
    });

    afterEach(() => {
        vi.useRealTimers();
        localStorage.clear();
    });

    const renderLocks = () => render(<MemoryRouter><ClusterLocks/></MemoryRouter>);
    const table = () => screen.getByRole('table', {name: 'Cluster locks'});
    const rows = () => within(table()).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell').map((c) => c.textContent));
    const advance = (ms) => act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
    });

    test('an answer listing no items at all: no lock held', async () => {
        global.fetch = vi.fn(async () => json({kind: 'ClusterLockList', items: null}));
        renderLocks();
        expect(await screen.findByText('No lock is held.')).toBeInTheDocument();
    });

    test('a lock without its node nor any end told: dashes, not blanks nor NaN', async () => {
        locks = [lock('alloc', 'id-1', {node: '', expires_in: undefined, expires_at: undefined})];
        renderLocks();
        await waitFor(() => expect(rows()).toHaveLength(1));
        const [row] = rows();
        expect([row[2], row[4]]).toEqual(['–', '–']);
    });

    test('the confirmation names the node when the lock tells no holder, a question mark when neither', async () => {
        locks = [lock('alloc', 'id-1', {holder: ''}), lock('bare', 'id-2', {holder: '', node: ''})];
        renderLocks();
        await waitFor(() => expect(rows()).toHaveLength(2));
        fireEvent.click(screen.getByRole('button', {name: 'Release alloc'}));
        expect(screen.getByRole('dialog', {name: 'Release the lock alloc?'})).toHaveTextContent('taken back from n1,');
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', {name: 'Cancel'}));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', {name: 'Release bare'}));
        expect(screen.getByRole('dialog', {name: 'Release the lock bare?'})).toHaveTextContent('taken back from ?,');
    });

    test('the confirmation closed by Escape or cancelled: nothing released', async () => {
        renderLocks();
        await waitFor(() => expect(rows()).toHaveLength(1));
        fireEvent.click(screen.getByRole('button', {name: 'Release alloc'}));
        fireEvent.keyDown(screen.getByRole('dialog'), {key: 'Escape'});
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', {name: 'Release alloc'}));
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', {name: 'Cancel'}));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(requests.filter((r) => r.startsWith('DELETE'))).toEqual([]);
    });

    test('a release unanswered, the name held again under another id: the one asked counted released', async () => {
        renderLocks();
        await waitFor(() => expect(rows()).toHaveLength(1));
        release = async () => {
            // Released on the daemon, granted again to another, the answer lost.
            locks = [lock('alloc', 'id-9')];
            throw new TypeError('Failed to fetch');
        };
        fireEvent.click(screen.getByRole('button', {name: 'Release alloc'}));
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', {name: 'Release'}));
        await advance(100);
        await waitFor(() => expect(tray()).toEqual([['Release', 'the lock alloc', 'succeeded', null]]));
    });

    test('a release unanswered, the read after it listing no items: released', async () => {
        renderLocks();
        await waitFor(() => expect(rows()).toHaveLength(1));
        release = async () => {
            locks = null;
            throw new TypeError('Failed to fetch');
        };
        fireEvent.click(screen.getByRole('button', {name: 'Release alloc'}));
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', {name: 'Release'}));
        await advance(100);
        await waitFor(() => expect(tray()).toEqual([['Release', 'the lock alloc', 'succeeded', null]]));
    });

    describe('acquired on demand', () => {
        const openAcquire = async () => {
            await waitFor(() => expect(rows()).toHaveLength(1));
            fireEvent.click(screen.getByRole('button', {name: 'Acquire'}));
            return screen.getByRole('dialog', {name: 'Acquire a cluster lock'});
        };
        const name = (dialog, value) => fireEvent.change(within(dialog).getByLabelText('Name'), {target: {value}});
        const submit = (dialog) => fireEvent.click(within(dialog).getByRole('button', {name: 'Acquire'}));

        test('held by the user signed in, from the webapp, by default', async () => {
            function SignedIn({user}) {
                const dispatch = useAuthDispatch();
                useEffect(() => dispatch({type: Login, data: user}), [dispatch, user]);
                return null;
            }
            render(
                <AuthProvider>
                    <SignedIn user="alice"/>
                    <MemoryRouter><ClusterLocks/></MemoryRouter>
                </AuthProvider>,
            );
            const dialog = await openAcquire();
            expect(within(dialog).getByLabelText('Holder')).toHaveValue('alice, from the webapp');
        });

        test('no answer: the failure said in the form and the tray, in its own words', async () => {
            acquire = async () => {
                throw new TypeError('Failed to fetch');
            };
            renderLocks();
            const dialog = await openAcquire();
            name(dialog, 'maintenance');
            submit(dialog);
            expect(await within(dialog).findByText('Failed to fetch')).toBeInTheDocument();
            expect(tray()).toEqual([['Acquire', 'the lock maintenance', 'refused', 'Failed to fetch']]);
        });

        test('held by another, the daemon telling no detail: the refusal said by its status', async () => {
            acquire = async () => new Response('', {status: 409});
            renderLocks();
            const dialog = await openAcquire();
            name(dialog, 'alloc');
            submit(dialog);
            await waitFor(() => expect(within(dialog).getAllByRole('alert').at(-1)).toHaveTextContent('Not granted: Request failed with status 409.'));
        });

        test('while it is asked, Escape does not close the form', async () => {
            let grant;
            acquire = (body) => new Promise((resolve) => {
                grant = () => resolve(json(lock(body.name, 'id-m')));
            });
            renderLocks();
            const dialog = await openAcquire();
            name(dialog, 'maintenance');
            submit(dialog);
            await waitFor(() => expect(requests).toContain('POST /api/cluster/lock'));
            fireEvent.keyDown(dialog, {key: 'Escape'});
            expect(screen.getByRole('dialog', {name: 'Acquire a cluster lock'})).toBeInTheDocument();
            await act(async () => grant());
            await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        });
    });
});
