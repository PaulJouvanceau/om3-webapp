import React from 'react';
import {fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {MemoryRouter, Route, Routes, useLocation} from 'react-router-dom';
import {vi} from 'vitest';
import CreateObjectPage from '../CreateObjectPage';
import {clearDesignerCache} from '../ObjectDesigner';
import useEventStore from '../../hooks/useEventStore.js';
import {useActionTracker} from '../../app/action-tracker';

const stream = vi.hoisted(() => ({retain: null, release: null}));
vi.mock('../../eventSourceManager', () => {
    stream.release = vi.fn();
    stream.retain = vi.fn(() => stream.release);
    return {retainEventReception: (...args) => stream.retain(...args)};
});

vi.mock('../../hooks/useGrants', () => ({
    useGrants: () => ({root: null}),
    useIsRoot: () => true,
}));

/** Where the router is: the objects list a creation opens, or the page itself. */
function Where() {
    const location = useLocation();
    return <output data-testid="where">{`${location.pathname}${location.search}`}</output>;
}

const renderPage = (entry) => render(
    <MemoryRouter initialEntries={[entry]}>
        <Routes>
            <Route path="/create" element={<CreateObjectPage/>}/>
            <Route path="*" element={null}/>
        </Routes>
        <Where/>
    </MemoryRouter>
);

const where = () => screen.getByTestId('where').textContent;
const region = () => screen.getByRole('region', {name: /^New object/});

describe('CreateObjectPage', () => {
    beforeEach(() => {
        useActionTracker.setState({tracked: [], revealed: 0});
        clearDesignerCache();
        sessionStorage.clear();
        localStorage.setItem('authToken', 'tok');
        global.fetch = vi.fn((url, options = {}) => Promise.resolve({
            ok: true,
            status: options.method === 'POST' ? 204 : 200,
            text: () => Promise.resolve(''),
            json: () => Promise.resolve({items: []}),
        }));
        useEventStore.setState({objectStatus: {'test-ns/svc/test1': {avail: 'up'}}, objectInstanceStatus: {}});
    });

    afterEach(() => {
        localStorage.clear();
        sessionStorage.clear();
    });

    test('opened in a tab of its own, it holds the stream of the objects itself, released once left', async () => {
        stream.retain.mockClear();
        stream.release.mockClear();
        const {unmount} = renderPage('/create?kind=svc&ns=test-ns&draft=s1');
        expect(stream.retain).toHaveBeenCalledWith('tok');
        unmount();
        expect(stream.release).toHaveBeenCalledTimes(1);
    });

    test('opens on the kind and namespace its address says, a draft of its own named in it; an object known refused', async () => {
        renderPage('/create?kind=cfg&ns=test-ns');
        await waitFor(() => expect(where()).toMatch(/[?&]draft=\w+/));
        expect(region().querySelector('[data-kind=cfg]')).toHaveAttribute('aria-pressed', 'true');
        expect(within(region()).getByRole('button', {name: 'test-ns', pressed: true})).toBeInTheDocument();
        fireEvent.click(region().querySelector('[data-kind=svc]'));
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'test1'}});
        expect(screen.getByText('test-ns/svc/test1 already exists.')).toBeInTheDocument();
    });

    test('from the users: a user alone, no other kind offered, made in the system namespace, no other to choose', async () => {
        renderPage('/create?kind=usr&ns=system&only=kind&draft=u1');
        await waitFor(() => expect(where()).toMatch(/[?&]draft=u1/));
        expect(within(region()).queryByRole('group', {name: 'Kind'})).toBeNull();
        expect(within(region()).queryByRole('group', {name: 'My namespaces'})).toBeNull();
        expect(region()).toHaveTextContent('Users are made in the system namespace, where om keeps them.');
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'alice'}});
        expect(region()).toHaveTextContent('system/usr/alice');
    });

    test.each([['svc', 'test-ns/svc/data'], ['vol', 'test-ns/vol/data'], ['cfg', 'test-ns/cfg/data'], ['sec', 'test-ns/sec/data'], ['registry', 'test-ns/registry/data']])('from the list of the %s: that kind alone, in the namespace chosen', async (kind, path) => {
        renderPage(`/create?kind=${kind}&ns=test-ns&only=kind&draft=k${kind}`);
        await waitFor(() => expect(where()).toMatch(/[?&]draft=/));
        expect(within(region()).queryByRole('group', {name: 'Kind'})).toBeNull();
        expect(within(region()).getByRole('button', {name: 'test-ns', pressed: true})).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'data'}});
        expect(region()).toHaveTextContent(path);
    });

    test('a user, whatever namespace chosen, made in the system one; another kind picked, the namespace chosen back', async () => {
        renderPage('/create?kind=cfg&ns=test-ns&draft=u2');
        await waitFor(() => expect(where()).toMatch(/[?&]draft=u2/));
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'bob'}});
        fireEvent.click(region().querySelector('[data-kind=usr]'));
        expect(within(region()).queryByRole('group', {name: 'My namespaces'})).toBeNull();
        expect(region()).toHaveTextContent('system/usr/bob');
        fireEvent.click(region().querySelector('[data-kind=sec]'));
        expect(within(region()).getByRole('button', {name: 'test-ns', pressed: true})).toBeInTheDocument();
        expect(region()).toHaveTextContent('test-ns/sec/bob');
    });

    test('a draft of another kind, opened again from the users: a user all the same', async () => {
        const {unmount} = renderPage('/create?kind=svc&ns=test-ns&draft=u3');
        await waitFor(() => expect(where()).toMatch(/[?&]draft=u3/));
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'carol'}});
        unmount();
        renderPage('/create?kind=usr&ns=system&only=kind&draft=u3');
        await waitFor(() => expect(region()).toHaveTextContent('system/usr/carol'));
        expect(within(region()).queryByRole('group', {name: 'Kind'})).toBeNull();
    });

    test('each step in the address: Next pushes it, the way back goes a step back', async () => {
        renderPage('/create?kind=svc&ns=test-ns&draft=d1');
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'web'}});
        fireEvent.click(screen.getByRole('button', {name: 'Next'}));
        await waitFor(() => expect(where()).toContain('step=from'));
        fireEvent.click(screen.getByRole('button', {name: 'Next'}));
        await waitFor(() => expect(where()).toContain('step=configure'));
        fireEvent.click(screen.getByRole('button', {name: 'Back'}));
        await waitFor(() => expect(where()).toContain('step=from'));
    });

    test('created from All, the object opens over All, its filters kept; a datastore on its keys', async () => {
        sessionStorage.setItem('om3-webapp.create.d2.from', '/objects?list=any&namespace=test-ns&peek=node:n1');
        renderPage('/create?kind=sec&ns=test-ns&draft=d2');
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'tls'}});
        fireEvent.click(screen.getByRole('button', {name: 'Create'}));
        await waitFor(() => expect(where()).toBe('/objects?list=any&namespace=test-ns&sel=test-ns%2Fsec%2Ftls&tab=keys'));
        expect(sessionStorage.getItem('om3-webapp.create.d2.from')).toBeNull();
    });

    test('a namespace configuration created: the panel of its namespace opened on its configuration', async () => {
        sessionStorage.setItem('om3-webapp.create.n1.from', '/objects?list=any&sel=test-ns%2Fsvc%2Ftest1');
        renderPage('/create?kind=nscfg&ns=prod&draft=n1');
        fireEvent.click(screen.getByRole('button', {name: 'Next'}));
        await waitFor(() => expect(where()).toContain('step=from'));
        fireEvent.click(screen.getByRole('button', {name: 'Next'}));
        await waitFor(() => expect(where()).toContain('step=configure'));
        fireEvent.click(screen.getByRole('button', {name: 'Create'}));
        await waitFor(() => expect(where()).toBe('/objects?list=any&peek=namespace%3Aprod&peektab=config'));
    });

    test('created from a list of another kind, or from nowhere: over the list of its own', async () => {
        renderPage('/create?kind=sec&ns=test-ns&draft=d3');
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'tls'}});
        fireEvent.click(screen.getByRole('button', {name: 'Create'}));
        await waitFor(() => expect(where()).toBe('/objects?list=secrets&sel=test-ns%2Fsec%2Ftls&tab=keys'));
    });

    test('a service created: over the services, the first list, which the address leaves unnamed', async () => {
        sessionStorage.setItem('om3-webapp.create.d6.from', '/objects?list=services&namespace=test-ns');
        renderPage('/create?kind=svc&ns=test-ns&draft=d6');
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'web'}});
        fireEvent.click(screen.getByRole('button', {name: 'Next'}));
        fireEvent.click(await screen.findByRole('button', {name: 'Next'}));
        fireEvent.click(await screen.findByRole('button', {name: 'Create'}));
        await waitFor(() => expect(where()).toBe('/objects?namespace=test-ns&sel=test-ns%2Fsvc%2Fweb'));
    });

    test('no kind nor namespace in its address, or a kind not created here: a service of the root namespace', async () => {
        renderPage('/create?kind=ccfg&draft=d7');
        expect(region().querySelector('[data-kind=svc]')).toHaveAttribute('aria-pressed', 'true');
        expect(within(region()).getByRole('button', {name: 'root', pressed: true})).toBeInTheDocument();
    });

    test('back to the first step: the step gone from the address', async () => {
        renderPage('/create?kind=svc&ns=test-ns&draft=d8');
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'web'}});
        fireEvent.click(screen.getByRole('button', {name: 'Next'}));
        await waitFor(() => expect(where()).toContain('step=from'));
        fireEvent.click(screen.getByRole('button', {name: 'Back'}));
        await waitFor(() => expect(where()).not.toContain('step='));
        expect(where()).toContain('draft=d8');
    });

    test('no session: the stream of the objects not asked for', () => {
        localStorage.removeItem('authToken');
        stream.retain.mockClear();
        const {unmount} = renderPage('/create?kind=svc&ns=test-ns&draft=d9');
        expect(stream.retain).not.toHaveBeenCalled();
        unmount();
    });

    test('cancelled, back where it was opened from; opened in a tab of its own, to the objects', async () => {
        sessionStorage.setItem('om3-webapp.create.d4.from', '/objects?list=volumes');
        const {unmount} = renderPage('/create?kind=vol&ns=test-ns&draft=d4');
        fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
        expect(where()).toBe('/objects?list=volumes');
        unmount();
        renderPage('/create?kind=vol&ns=test-ns&draft=d5');
        fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
        expect(where()).toBe('/objects');
    });
    test('no storage in the tab: a draft all the same; cancelled, to the objects, where it was opened from not known', async () => {
        const refused = () => {
            throw new DOMException('The operation is insecure.', 'SecurityError');
        };
        vi.stubGlobal('sessionStorage', {getItem: vi.fn(refused), setItem: vi.fn(refused), removeItem: vi.fn(refused), clear: () => {}});
        try {
            render(
                <MemoryRouter initialEntries={[{pathname: '/create', search: '?kind=svc&ns=test-ns', state: {from: '/objects?list=volumes'}}]}>
                    <Routes>
                        <Route path="/create" element={<CreateObjectPage/>}/>
                        <Route path="*" element={null}/>
                    </Routes>
                    <Where/>
                </MemoryRouter>
            );
            await waitFor(() => expect(where()).toMatch(/[?&]draft=\w+/));
            expect(sessionStorage.setItem).toHaveBeenCalledWith(expect.stringMatching(/^om3-webapp\.create\.\w+\.from$/), '/objects?list=volumes');
            fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
            expect(where()).toBe('/objects');
            expect(sessionStorage.removeItem).toHaveBeenCalled();
        } finally {
            vi.unstubAllGlobals();
        }
    });
});
