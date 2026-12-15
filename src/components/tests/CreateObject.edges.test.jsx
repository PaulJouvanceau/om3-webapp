import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {afterEach, beforeAll, beforeEach, describe, expect, test, vi} from 'vitest';
import CreateObject from '../CreateObject';
import {clearDesignerCache} from '../ObjectDesigner';
import useEventStore from '../../hooks/useEventStore.js';
import {useActionTracker} from '../../app/action-tracker';
import {endSession} from '../../app/session-end';

const grants = vi.hoisted(() => ({current: {root: null}}));
vi.mock('../../hooks/useGrants', () => ({
    useGrants: () => grants.current,
    useIsRoot: () => Object.prototype.hasOwnProperty.call(grants.current, 'root'),
}));

const SOURCE = '[DEFAULT]\nid = 11111111-1111-4111-8111-111111111111\nnodes = *\n\n[fs#1]\ntype = flag\n';

describe('CreateObject, its less trodden paths', () => {
    /** The requests made, their method, address and body. */
    let requests;
    let answers;
    const onCreated = vi.fn();

    beforeAll(() => {
        // The list of the combobox keeps its active option in view: jsdom has no layout.
        Element.prototype.scrollIntoView ??= vi.fn();
    });

    beforeEach(() => {
        useActionTracker.setState({tracked: [], revealed: 0});
        vi.clearAllMocks();
        clearDesignerCache();
        sessionStorage.clear();
        grants.current = {root: null};
        localStorage.setItem('authToken', 'tok');
        requests = [];
        answers = {};
        global.fetch = vi.fn((url, options = {}) => {
            requests.push({method: options.method ?? 'GET', url, body: options.body});
            const answer = answers[`${options.method ?? 'GET'} ${url}`] ?? {status: options.method === 'POST' ? 204 : 404, text: ''};
            if (answer.reject) return Promise.reject(answer.reject);
            return Promise.resolve({
                ok: answer.status < 300,
                status: answer.status,
                text: () => Promise.resolve(answer.text ?? ''),
                json: () => Promise.resolve(JSON.parse(answer.text || '{}')),
            });
        });
        useEventStore.setState({objectStatus: {}, objectInstanceStatus: {}, instanceMonitor: {}});
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
        localStorage.clear();
        sessionStorage.clear();
    });

    const open = (props = {}) => render(
        <CreateObject
            onClose={vi.fn()}
            namespaces={['ns1', 'root']}
            paths={['ns1/svc/web', 'ns1/cfg/settings']}
            onCreated={onCreated}
            {...props}
        />
    );
    const type = (label, value) => fireEvent.change(screen.getByLabelText(label), {target: {value}});
    const next = () => fireEvent.click(screen.getByRole('button', {name: 'Next'}));
    const create = () => fireEvent.click(screen.getByRole('button', {name: 'Create'}));
    const posts = () => requests.filter((r) => r.method === 'POST' && r.url.includes('/config/file'));
    const provisions = () => requests.filter((r) => r.method === 'POST' && r.url.includes('/action/')).map((r) => r.url);
    const card = (selector) => document.querySelector(selector);
    const source = (name) => fireEvent.click(card(`[data-source=${name}]`));
    const pickCopy = (path) => {
        fireEvent.click(screen.getByRole('combobox', {name: 'Object to copy'}));
        fireEvent.click(screen.getByRole('option', {name: path}));
    };

    describe('the namespace', () => {
        test('in a narrow window, picked in a select; a new one proposed there, then one of the list again', () => {
            const matchMedia = vi.fn((query) => ({matches: true, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn()}));
            vi.stubGlobal('matchMedia', matchMedia);
            try {
                open({defaultNamespace: 'ns1'});
                expect(screen.queryByRole('group', {name: 'My namespaces'})).toBeNull();
                const select = screen.getByRole('combobox', {name: 'Namespace'});
                expect([...select.options].map((o) => o.textContent)).toEqual(['ns1', 'root', 'New namespace']);
                expect(select).toHaveValue('ns1');
                fireEvent.change(select, {target: {value: select.options[2].value}});
                type('Name of the new namespace', 'team9');
                type('Name', 'web');
                expect(screen.getByText('team9/svc/web')).toBeInTheDocument();
                fireEvent.change(select, {target: {value: 'ns1'}});
                expect(screen.queryByLabelText('Name of the new namespace')).toBeNull();
                expect(screen.getByText('ns1/svc/web')).toBeInTheDocument();
            } finally {
                vi.unstubAllGlobals();
            }
        });

        test('opened before the grants are read: once they are, its namespace picked, no new one asked for', () => {
            grants.current = {};
            const {rerender} = open({defaultNamespace: 'ns1'});
            expect(screen.queryByLabelText('Name of the new namespace')).toBeNull();
            grants.current = {root: null};
            rerender(<CreateObject onClose={vi.fn()} namespaces={['ns1', 'root']} paths={[]} onCreated={onCreated} defaultNamespace="ns1"/>);
            const mine = screen.getByRole('group', {name: 'My namespaces'});
            expect(within(mine).getByRole('button', {name: 'ns1'})).toHaveAttribute('aria-pressed', 'true');
            expect(within(mine).getByRole('button', {name: 'New namespace'})).toHaveAttribute('aria-pressed', 'false');
            expect(screen.queryByLabelText('Name of the new namespace')).toBeNull();
        });

        test('a namespace of none of the list, one may be made: the name of a new one, as it was typed', () => {
            open({defaultNamespace: 'team9'});
            expect(screen.getByLabelText('Name of the new namespace')).toHaveValue('team9');
            expect(within(screen.getByRole('group', {name: 'My namespaces'})).getByRole('button', {name: 'New namespace'}))
                .toHaveAttribute('aria-pressed', 'true');
        });

        test('in a narrow window, the namespace not offered: a choice asked for, the only one offered picked', () => {
            vi.stubGlobal('matchMedia', vi.fn((query) => ({matches: true, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn()})));
            try {
                grants.current = {};
                const {rerender} = open();
                grants.current = {admin: ['ns1']};
                rerender(<CreateObject onClose={vi.fn()} namespaces={['ns1', 'root']} paths={[]} onCreated={onCreated}/>);
                const select = screen.getByRole('combobox', {name: 'Namespace'});
                expect([...select.options].map((o) => o.textContent)).toEqual(['Choose a namespace', 'ns1']);
                expect(select.options[0]).toBeDisabled();
                expect(select.selectedIndex).toBe(0);
                expect(screen.queryByLabelText('Name of the new namespace')).toBeNull();
                fireEvent.change(select, {target: {value: 'ns1'}});
                expect(select).toHaveValue('ns1');
                expect([...select.options].map((o) => o.textContent)).toEqual(['ns1']);
                type('Name', 'web');
                expect(screen.getByText('ns1/svc/web')).toBeInTheDocument();
            } finally {
                vi.unstubAllGlobals();
            }
        });

        test('a card of the list clicked: that namespace picked, a new one proposed given up', () => {
            open({defaultNamespace: 'ns1'});
            const mine = screen.getByRole('group', {name: 'My namespaces'});
            fireEvent.click(within(mine).getByRole('button', {name: 'New namespace'}));
            expect(screen.getByLabelText('Name of the new namespace')).toBeInTheDocument();
            fireEvent.click(within(mine).getByRole('button', {name: 'root'}));
            expect(within(mine).getByRole('button', {name: 'root'})).toHaveAttribute('aria-pressed', 'true');
            expect(within(mine).getByRole('button', {name: 'New namespace'})).toHaveAttribute('aria-pressed', 'false');
            expect(screen.queryByLabelText('Name of the new namespace')).toBeNull();
            // The root namespace: its services named alone, as om names them.
            type('Name', 'db2');
            expect(screen.getByText('db2')).toBeInTheDocument();
        });

        test('a new namespace om refuses: said on it, nothing goes further', () => {
            open({defaultNamespace: 'ns1'});
            fireEvent.click(within(screen.getByRole('group', {name: 'My namespaces'})).getByRole('button', {name: 'New namespace'}));
            type('Name of the new namespace', '-team');
            type('Name', 'web');
            expect(screen.getByText('Must start with a letter or a digit.')).toBeInTheDocument();
            next();
            expect(screen.queryByRole('radiogroup', {name: 'Start from'})).toBeNull();
        });
    });

    describe('the draft kept in the tab', () => {
        test('one unreadable: a new creation started, the draft written anew', () => {
            sessionStorage.setItem('draft-bad', '{not json');
            open({draftKey: 'draft-bad', defaultNamespace: 'ns1'});
            expect(screen.getByLabelText('Name')).toHaveValue('');
            type('Name', 'db');
            expect(JSON.parse(sessionStorage.getItem('draft-bad'))).toMatchObject({kind: 'svc', namespace: 'ns1', name: 'db'});
        });

        test('the session ended, the page still shown: no draft written back once forgotten', () => {
            open({draftKey: 'draft-ended', defaultNamespace: 'ns1'});
            type('Name', 'db');
            expect(sessionStorage.getItem('draft-ended')).not.toBeNull();
            act(() => {
                sessionStorage.removeItem('draft-ended');
                endSession();
            });
            type('Name', 'dbx');
            expect(sessionStorage.getItem('draft-ended')).toBeNull();
        });

        test('the storage refusing it: the creation goes on all the same', async () => {
            vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
                throw new DOMException('full', 'QuotaExceededError');
            });
            vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
                throw new DOMException('denied', 'SecurityError');
            });
            open({draftKey: 'draft-1', defaultNamespace: 'ns1'});
            type('Name', 'db');
            next();
            next();
            create();
            await waitFor(() => expect(onCreated).toHaveBeenCalledWith('ns1/svc/db'));
            expect(Storage.prototype.setItem).toHaveBeenCalled();
            expect(Storage.prototype.removeItem).toHaveBeenCalledWith('draft-1');
        });

        test('the address at the configuration, a copy chosen that is not read: back to the source, the address corrected', () => {
            sessionStorage.setItem('draft-2', JSON.stringify({kind: 'svc', namespace: 'ns1', name: 'db', source: 'copy', copyFrom: '', step: 'configure'}));
            const onStepChange = vi.fn();
            open({draftKey: 'draft-2', step: 'configure', onStepChange});
            expect(onStepChange).toHaveBeenCalledWith('from', {replace: true});
            expect(onStepChange).not.toHaveBeenCalledWith('what', expect.anything());
        });
    });

    describe('the source', () => {
        test('Enter on a source not chosen: chosen, not gone on with', () => {
            open({defaultNamespace: 'ns1'});
            type('Name', 'db');
            next();
            fireEvent.keyDown(card('[data-source=file]'), {key: 'Enter'});
            expect(card('[data-source=file]')).toHaveAttribute('aria-checked', 'true');
            expect(card('[data-source=empty]')).toHaveAttribute('aria-checked', 'false');
            expect(screen.getByRole('radiogroup', {name: 'Start from'})).toBeInTheDocument();
            expect(screen.getByRole('button', {name: 'Next'})).toBeDisabled();
        });

        test('the object to copy cleared: nothing read nor being read, nothing to go on with', async () => {
            answers['GET /api/object/path/ns1/svc/web/config/file?redact-secrets=false'] = {status: 200, text: SOURCE};
            open({defaultNamespace: 'ns1'});
            type('Name', 'web2');
            next();
            source('copy');
            pickCopy('ns1/svc/web');
            await waitFor(() => expect(screen.getByRole('button', {name: 'Next'})).toBeEnabled());
            fireEvent.change(screen.getByRole('combobox', {name: 'Object to copy'}), {target: {value: 'ns1/svc/w'}});
            expect(screen.queryByText(/ns1\/svc\/web read/)).toBeNull();
            expect(screen.queryByText('Reading')).toBeNull();
            expect(screen.getByRole('button', {name: 'Next'})).toBeDisabled();
        });

        test('a file dragged over: the place to drop it marked, unmarked once left', () => {
            open({defaultNamespace: 'ns1'});
            type('Name', 'db');
            next();
            source('file');
            const zone = card('[data-drop-zone]');
            expect(fireEvent.dragOver(zone)).toBe(false);
            expect(zone).toHaveClass('border-accent');
            fireEvent.dragLeave(zone);
            expect(zone).not.toHaveClass('border-accent');
        });

        test('a file that cannot be read: why said, nothing to go on with', async () => {
            open({defaultNamespace: 'ns1'});
            type('Name', 'db');
            next();
            source('file');
            const file = new File(['x'], 'db.conf', {type: 'text/plain'});
            file.text = () => Promise.reject(new Error('permission denied'));
            fireEvent.drop(card('[data-drop-zone]'), {dataTransfer: {files: [file]}});
            expect(await screen.findByText('The file could not be read: permission denied')).toBeInTheDocument();
            expect(screen.getByRole('button', {name: 'Next'})).toBeDisabled();
        });
    });

    describe('the creation', () => {
        test('a datastore of a name om refuses: not sent, the name focused to fix it', () => {
            open({defaultKind: 'sec', defaultNamespace: 'ns1'});
            type('Name', 'Web');
            const button = screen.getByRole('button', {name: 'Create'});
            button.focus();
            create();
            expect(posts()).toEqual([]);
            expect(screen.getByLabelText('Name')).toHaveFocus();
        });

        test('the daemon not reached: said in the dialog, nothing created', async () => {
            answers['POST /api/object/path/ns1/svc/db/config/file?wait=30s'] = {reject: new Error('Failed to fetch')};
            open({defaultNamespace: 'ns1'});
            type('Name', 'db');
            next();
            next();
            create();
            expect(await screen.findByText('The object could not be created: Failed to fetch')).toBeInTheDocument();
            expect(onCreated).not.toHaveBeenCalled();
            expect(useActionTracker.getState().tracked.map((e) => [e.action, e.subject, e.state, e.error]))
                .toContainEqual(['create', 'ns1/svc/db', 'refused', 'Failed to fetch']);
            expect(screen.getByRole('button', {name: 'Create'})).toBeEnabled();
        });

        test('deployed, its instance known already: provisioned at once', async () => {
            useEventStore.setState({
                objectStatus: {'ns1/svc/db': {avail: 'down'}},
                instanceMonitor: {'node1:ns1/svc/db': {state: 'idle'}},
            });
            open({defaultNamespace: 'ns1'});
            type('Name', 'db');
            next();
            next();
            fireEvent.click(screen.getByRole('button', {name: 'Deploy'}));
            await waitFor(() => expect(onCreated).toHaveBeenCalledWith('ns1/svc/db'));
            expect(provisions()).toEqual(['/api/object/path/ns1/svc/db/action/provision']);
        });

        test('deployed, the object never reported: created, its provision said given up in the actions tray', async () => {
            vi.useFakeTimers({shouldAdvanceTime: true});
            open({defaultNamespace: 'ns1'});
            type('Name', 'db');
            next();
            next();
            fireEvent.click(screen.getByRole('button', {name: 'Deploy'}));
            await waitFor(() => expect(posts()).toHaveLength(1));
            await act(async () => {
                await vi.advanceTimersByTimeAsync(30000);
            });
            await waitFor(() => expect(onCreated).toHaveBeenCalledWith('ns1/svc/db'));
            expect(provisions()).toEqual([]);
            expect(useActionTracker.getState().tracked.map((e) => [e.action, e.subject, e.state, e.error]))
                .toContainEqual(['provision', 'ns1/svc/db', 'refused', 'timeout']);
        });
    });

    test('something typed: the browser asked before the tab is closed; nothing typed, not', () => {
        const {unmount} = open({defaultNamespace: 'ns1'});
        const quiet = new Event('beforeunload', {cancelable: true});
        window.dispatchEvent(quiet);
        expect(quiet.defaultPrevented).toBe(false);
        type('Name', 'db');
        const asked = new Event('beforeunload', {cancelable: true});
        window.dispatchEvent(asked);
        expect(asked.defaultPrevented).toBe(true);
        unmount();
        const after = new Event('beforeunload', {cancelable: true});
        window.dispatchEvent(after);
        expect(after.defaultPrevented).toBe(false);
    });

    describe('less common again', () => {
        const view = (name) => fireEvent.click(document.querySelector(`[data-segment=${name}]`));

        test('a new namespace proposed again while typed: the name typed kept', () => {
            open({defaultNamespace: 'ns1'});
            const mine = screen.getByRole('group', {name: 'My namespaces'});
            fireEvent.click(within(mine).getByRole('button', {name: 'New namespace'}));
            type('Name of the new namespace', 'team9');
            fireEvent.click(within(mine).getByRole('button', {name: 'New namespace'}));
            expect(screen.getByLabelText('Name of the new namespace')).toHaveValue('team9');
        });

        test('the object to copy not read, the daemon saying nothing: its status said', async () => {
            answers['GET /api/object/path/ns1/svc/web/config/file?redact-secrets=false'] = {status: 500, text: ''};
            open({defaultNamespace: 'ns1'});
            type('Name', 'web2');
            next();
            source('copy');
            pickCopy('ns1/svc/web');
            expect(await screen.findByText('The configuration of ns1/svc/web could not be read: HTTP 500')).toBeInTheDocument();
        });

        test('the creation refused, the daemon saying nothing: its status said', async () => {
            answers['POST /api/object/path/ns1/svc/db/config/file?wait=30s'] = {status: 500, text: ''};
            open({defaultNamespace: 'ns1'});
            type('Name', 'db');
            next();
            next();
            create();
            expect(await screen.findByText('The object could not be created: HTTP 500')).toBeInTheDocument();
        });

        test('a draft of a configuration found again: its design read from it', async () => {
            const text = '[DEFAULT]\nnodes = n1\n';
            sessionStorage.setItem('draft-3', JSON.stringify({
                kind: 'svc', namespace: 'ns1', name: 'db', source: 'file', fileName: 'db.conf', fileText: text,
                config: text, view: 'design', step: 'configure', filledFrom: 'file:db.conf',
            }));
            open({draftKey: 'draft-3', step: 'configure', onStepChange: vi.fn()});
            expect(await screen.findByRole('textbox', {name: 'Value of nodes'})).toHaveValue('n1');
        });

        test('a service made a volume: its env section kept', async () => {
            open({defaultNamespace: 'ns1'});
            fireEvent.click(card('[data-kind=vol]'));
            type('Name', 'db');
            next();
            next();
            const sections = await screen.findByRole('navigation', {name: 'Sections'});
            expect(within(sections).getByRole('button', {name: /^env/})).toBeInTheDocument();
        });

        test('a key other than Enter or an arrow on a source: nothing chosen', () => {
            open({defaultNamespace: 'ns1'});
            type('Name', 'db');
            next();
            fireEvent.keyDown(card('[data-source=file]'), {key: 'a'});
            expect(card('[data-source=empty]')).toHaveAttribute('aria-checked', 'true');
            expect(card('[data-source=file]')).toHaveAttribute('aria-checked', 'false');
        });

        test('Enter on the file chosen, none read yet: the files offered to choose from', () => {
            open({defaultNamespace: 'ns1'});
            type('Name', 'db');
            next();
            source('file');
            const input = card('[data-drop-zone] input[type=file]');
            const click = vi.spyOn(input, 'click').mockImplementation(() => {});
            fireEvent.keyDown(card('[data-source=file]'), {key: 'Enter'});
            expect(click).toHaveBeenCalled();
        });

        test('a file chosen from the picker: read, to go on with; none chosen, nothing', async () => {
            open({defaultNamespace: 'ns1'});
            type('Name', 'db');
            next();
            source('file');
            const input = card('[data-drop-zone] input[type=file]');
            fireEvent.change(input, {target: {files: []}});
            expect(screen.getByRole('button', {name: 'Next'})).toBeDisabled();
            const file = new File(['x'], 'db.conf');
            file.text = () => Promise.resolve('[DEFAULT]\nnodes = n1\n');
            fireEvent.change(input, {target: {files: [file]}});
            await waitFor(() => expect(screen.getByRole('button', {name: 'Next'})).toBeEnabled());
            expect(screen.getByText(/db\.conf/)).toBeInTheDocument();
        });

        test('a file dropped on the configuration written: its text in place', async () => {
            open({defaultNamespace: 'ns1'});
            type('Name', 'db');
            next();
            next();
            view('text');
            const file = new File(['x'], 'other.conf');
            file.text = () => Promise.resolve('[DEFAULT]\nnodes = n2\n');
            fireEvent.drop(card('[data-drop-zone]'), {dataTransfer: {files: [file]}});
            await waitFor(() => expect(screen.getByLabelText('Configuration')).toHaveValue('[DEFAULT]\nnodes = n2\n'));
        });

        test('a datastore asked at a later step: back to the first', () => {
            const onStepChange = vi.fn();
            open({defaultKind: 'sec', defaultNamespace: 'ns1', step: 'from', onStepChange});
            expect(onStepChange).toHaveBeenCalledWith('what', {replace: true});
        });

        test('a configuration the daemon would refuse: Enter in a field creates nothing', async () => {
            answers['POST /api/object/path/ns1/svc/db/config/validate'] = {status: 200, text: JSON.stringify({kind: 'ConfigAlertList', items: [
                {level: 'error', kind: 'denied', key: 'DEFAULT.nodes', comment: 'requires the root grant'},
            ]})};
            open({defaultNamespace: 'ns1'});
            type('Name', 'db');
            next();
            next();
            view('text');
            fireEvent.change(screen.getByLabelText('Configuration'), {target: {value: '[DEFAULT]\nnodes = n1\n'}});
            await waitFor(() => expect(screen.getByRole('button', {name: 'Create'})).toBeDisabled(), {timeout: 8000});
            fireEvent.submit(screen.getByLabelText('Configuration').closest('form'));
            expect(posts()).toEqual([]);
        });
    });
});
