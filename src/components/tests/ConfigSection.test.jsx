import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import ConfigSection from '../ConfigSection';
import {clearKeywordsCache} from '../ConfigText';
import {clearDesignerCache} from '../ObjectDesigner';
import {clearGrants} from '../../hooks/useGrants';
import {useActionTracker} from '../../app/action-tracker';
import {clearConfigStamps} from '../../app/config-stamps';
import {clearEditDrafts} from '../../app/edit-drafts';
import useEventStore from '../../hooks/useEventStore.js';

/*
 * The configuration of an object: read, shown, edited, uploaded and designed, as
 * the daemon answers or fails to; its writes in the actions tray.
 */

const OBJ = '/api/object/path/ns1/svc/web';
const STORED = '[DEFAULT]\nnodes = *\n\n[fs#1]\ntype = flag\n';
const json = (status, body) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});

let requests;
// Answers of their own, by `METHOD path` (the query left out): a function of the url.
let routes;
// The file as stored, as the daemon reads it.
let stored;

beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('authToken', 'tok');
    clearGrants();
    clearKeywordsCache();
    clearDesignerCache();
    clearConfigStamps();
    clearEditDrafts();
    useActionTracker.setState({tracked: [], revealed: 0});
    useEventStore.setState({objectStatus: {}, objectInstanceStatus: {}});
    requests = [];
    routes = {};
    stored = STORED;
    global.fetch = vi.fn((url, options = {}) => {
        const method = options.method ?? 'GET';
        requests.push({method, url, body: options.body});
        const own = routes[`${method} ${url.split('?')[0]}`];
        if (own) return own(url);
        if (url.includes('/auth/whoami')) return Promise.resolve(json(200, {grant: {root: null}}));
        if (url.includes('/config/validate')) return Promise.resolve(json(200, {items: []}));
        if (method === 'GET' && url.includes('/config/file')) {
            return Promise.resolve(new Response(stored, {status: 200, headers: {'OM-Last-Modified': '2026-10-23T10:00:00Z'}}));
        }
        if (method === 'GET' && url.includes('/config/keywords')) return Promise.resolve(json(200, {items: [
            {option: 'nodes', section: 'DEFAULT', text: 'The nodes', converter: 'string'},
        ]}));
        if (method === 'GET') return Promise.resolve(json(200, {items: []}));
        return Promise.resolve(new Response(null, {status: 204, headers: {'OM-Last-Modified': '2026-10-23T10:00:00Z'}}));
    });
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

const reads = () => requests.filter((r) => r.method === 'GET' && r.url.includes('/config/file'));
const writes = () => requests.filter((r) => r.method !== 'GET' && !r.url.includes('/config/validate'));
const tray = () => useActionTracker.getState().tracked.map((e) => [e.label, e.state, e.error ?? null]);
const failing = () => Promise.reject(new TypeError('Failed to fetch'));

const props = (over = {}) => ({
    decodedObjectName: 'ns1/svc/web',
    configNode: 'n1',
    setConfigNode: vi.fn(),
    openSnackbar: vi.fn(),
    configDialogOpen: true,
    setConfigDialogOpen: vi.fn(),
    inline: true,
    ...over,
});
const renderConfig = (over) => {
    const p = props(over);
    return {...render(<ConfigSection {...p}/>), props: p};
};
const shown = () => screen.findByRole('group', {name: 'Configuration file'});
const designDialog = () => screen.queryAllByRole('dialog').find((d) => within(d).queryByRole('heading', {name: 'Configuration design'}));
const openDesign = async (user) => {
    await act(() => user.click(screen.getByRole('button', {name: 'Design the configuration'})));
    await screen.findByRole('navigation', {name: 'Sections'});
    return designDialog();
};
const changeNodes = (dialog, value) => fireEvent.change(within(dialog).getByRole('textbox', {name: 'Value of nodes'}), {target: {value}});

describe('ConfigSection: the file read', () => {
    test('refused: why said, no file shown', async () => {
        routes[`GET ${OBJ}/config/file`] = () => Promise.resolve(json(500, {detail: 'boom'}));
        renderConfig();
        expect(await screen.findByText('Failed to fetch config: HTTP 500')).toBeInTheDocument();
        expect(screen.queryByRole('group', {name: 'Configuration file'})).toBeNull();
    });

    test('not reached: why said', async () => {
        routes[`GET ${OBJ}/config/file`] = failing;
        renderConfig();
        expect(await screen.findByText('Failed to fetch config: Failed to fetch')).toBeInTheDocument();
    });

    test('no node to read it from: said so, nothing read', async () => {
        renderConfig({configNode: null});
        expect(screen.getByText('No instance selected to view configuration.')).toBeInTheDocument();
        expect(screen.getByRole('button', {name: 'Edit configuration file'})).toBeDisabled();
        expect(reads()).toEqual([]);
    });

    test('a section of the file asked, absent from it: said so', async () => {
        renderConfig({section: 'app#1'});
        expect(await screen.findByText('No section [app#1] in the configuration.')).toBeInTheDocument();
        // A section alone: no upload nor design of the whole file.
        expect(screen.queryByRole('button', {name: 'Upload new configuration file'})).toBeNull();
    });

    test('read again when the trigger moves', async () => {
        const {rerender, props: p} = renderConfig();
        await shown();
        expect(reads()).toHaveLength(1);
        rerender(<ConfigSection {...p} configRefreshTrigger={1}/>);
        await waitFor(() => expect(reads()).toHaveLength(2));
    });

    test('the secrets shown read in clear, masked again on their own; hidden at once', async () => {
        const user = userEvent.setup();
        renderConfig();
        await shown();
        expect(screen.getByText('Secret values are shown as ********.')).toBeInTheDocument();
        await act(() => user.click(screen.getByRole('button', {name: 'Show secrets'})));
        await waitFor(() => expect(reads().at(-1).url).toBe(`${OBJ}/config/file?redact-secrets=false`));
        expect(await screen.findByText(/^Secrets masked again in/)).toBeInTheDocument();
        await act(() => user.click(screen.getByRole('button', {name: 'Hide secrets'})));
        await waitFor(() => expect(reads().at(-1).url).toBe(`${OBJ}/config/file?redact-secrets=true`));
        expect(await screen.findByText('Secret values are shown as ********.')).toBeInTheDocument();
    });
});

describe('ConfigSection: in a dialog of its own', () => {
    test('a button opens it; Close closes it', async () => {
        const user = userEvent.setup();
        const setConfigDialogOpen = vi.fn();
        const {rerender, props: p} = renderConfig({inline: false, configDialogOpen: false, setConfigDialogOpen});
        expect(screen.queryByRole('dialog')).toBeNull();
        await act(() => user.click(screen.getByRole('button', {name: 'View configuration'})));
        expect(setConfigDialogOpen).toHaveBeenLastCalledWith(true);
        rerender(<ConfigSection {...p} configDialogOpen/>);
        const dialog = await screen.findByRole('dialog', {name: 'Configuration'});
        expect(await within(dialog).findByRole('group', {name: 'Configuration file'})).toBeInTheDocument();
        // The footer's, the last: the title bar has one of its own.
        await act(() => user.click(within(dialog).getAllByRole('button', {name: 'Close'}).at(-1)));
        expect(setConfigDialogOpen).toHaveBeenLastCalledWith(false);
    });
});

describe('ConfigSection: the file edited', () => {
    const startEditing = async (user) => {
        await shown();
        await act(() => user.click(screen.getByRole('button', {name: 'Edit configuration file'})));
        return screen.findByRole('textbox', {name: 'Configuration file'});
    };
    const edit = async (user) => {
        fireEvent.change(await startEditing(user), {target: {value: `${STORED}#\n`}});
    };
    const save = (user) => act(() => user.click(screen.getByRole('button', {name: 'Save'})));

    test('the file not read for the edit: why said, no editor', async () => {
        const user = userEvent.setup();
        renderConfig();
        await shown();
        routes[`GET ${OBJ}/config/file`] = (url) => (url.endsWith('redact-secrets=false') ? failing() : Promise.resolve(new Response(stored)));
        await act(() => user.click(screen.getByRole('button', {name: 'Edit configuration file'})));
        expect(await screen.findByText('Failed to fetch config: Failed to fetch')).toBeInTheDocument();
        expect(screen.queryByRole('textbox', {name: 'Configuration file'})).toBeNull();
    });

    test('cancelled: back to the file shown, nothing written', async () => {
        const user = userEvent.setup();
        renderConfig();
        await edit(user);
        await act(() => user.click(screen.getByRole('button', {name: 'Cancel'})));
        expect(screen.queryByRole('textbox', {name: 'Configuration file'})).toBeNull();
        expect(await shown()).toBeInTheDocument();
        expect(writes()).toEqual([]);
    });

    test('the session ended: said, nothing written', async () => {
        const user = userEvent.setup();
        const {props: p} = renderConfig();
        await edit(user);
        localStorage.removeItem('authToken');
        await save(user);
        expect(p.openSnackbar).toHaveBeenCalledWith('Auth token not found.', 'error');
        expect(writes()).toEqual([]);
    });

    test('changed by someone else since it started: nothing written, started over on demand', async () => {
        const user = userEvent.setup();
        renderConfig();
        await edit(user);
        stored = `${STORED}[fs#2]\ntype = flag\n`;
        await save(user);
        expect(await screen.findByText(/changed by someone else since you started editing/)).toBeInTheDocument();
        expect(writes()).toEqual([]);
        await act(() => user.click(screen.getByRole('button', {name: 'Start over from the current file'})));
        await waitFor(() => expect(screen.getByRole('textbox', {name: 'Configuration file'})).toHaveValue(stored));
        expect(screen.queryByText(/changed by someone else/)).toBeNull();
    });

    test('written by someone else between the check and the write (412): said as a conflict, refused in the tray', async () => {
        const user = userEvent.setup();
        routes[`PUT ${OBJ}/config/file`] = () => Promise.resolve(json(412, {title: 'Precondition Failed', detail: 'modified since'}));
        renderConfig();
        await edit(user);
        await save(user);
        expect(await screen.findByText(/changed by someone else since you started editing/)).toBeInTheDocument();
        expect(screen.getByRole('button', {name: 'Start over from the current file'})).toBeInTheDocument();
        expect(tray()).toEqual([['Update the configuration', 'refused', expect.stringContaining('HTTP 412 modified since')]]);
    });

    test('refused with no detail: the status said', async () => {
        const user = userEvent.setup();
        routes[`PUT ${OBJ}/config/file`] = () => Promise.resolve(new Response('not json', {status: 500}));
        renderConfig();
        await edit(user);
        await save(user);
        expect(await screen.findByText('Failed to update config: HTTP 500')).toBeInTheDocument();
        expect(tray()).toEqual([['Update the configuration', 'refused', expect.stringContaining('HTTP 500')]]);
    });

    test('the write not reaching the daemon: said, the edit kept', async () => {
        const user = userEvent.setup();
        routes[`PUT ${OBJ}/config/file`] = failing;
        renderConfig();
        await edit(user);
        await save(user);
        expect(await screen.findByText('Failed to update config: Failed to fetch')).toBeInTheDocument();
        expect(screen.getByRole('textbox', {name: 'Configuration file'})).toHaveValue(`${STORED}#\n`);
        expect(tray()).toEqual([['Update the configuration', 'refused', expect.stringContaining('Failed to fetch')]]);
    });
});

describe('ConfigSection: an object with no configuration yet', () => {
    test('said so; the first edit starts empty and creates it, with an id', async () => {
        const user = userEvent.setup();
        renderConfig({absent: true, configNode: null});
        expect(screen.getByText('No configuration yet: it is created with the first change written.')).toBeInTheDocument();
        expect(screen.queryByRole('button', {name: 'Show secrets'})).toBeNull();
        await act(() => user.click(screen.getByRole('button', {name: 'Edit configuration file'})));
        const editor = await screen.findByRole('textbox', {name: 'Configuration file'});
        expect(editor).toHaveValue('');
        fireEvent.change(editor, {target: {value: '[DEFAULT]\nnodes = *\n'}});
        await act(() => user.click(screen.getByRole('button', {name: 'Save'})));
        await waitFor(() => expect(writes()).toHaveLength(1));
        expect(writes()[0]).toMatchObject({method: 'POST', url: `${OBJ}/config/file?wait=30s`});
        expect(writes()[0].body).toMatch(/^\[DEFAULT\]\nid = [0-9a-f-]{36}\nnodes = \*\n/);
        // Nothing read to check it against: none there.
        expect(reads()).toEqual([]);
    });

    test('designed from the sections every design starts with, created with the keywords set', async () => {
        const user = userEvent.setup();
        renderConfig({absent: true, configNode: null});
        const dialog = await openDesign(user);
        await act(() => user.click(within(within(dialog).getByRole('group', {name: 'Edit as'})).getByRole('button', {name: 'Text'})));
        fireEvent.change(within(dialog).getByRole('textbox', {name: 'Configuration'}), {target: {value: '[DEFAULT]\nnodes = n1\n'}});
        await act(() => user.click(within(dialog).getByRole('button', {name: /^Apply \d+ changes?$/})));
        await waitFor(() => expect(writes()).toHaveLength(1));
        expect(writes()[0].method).toBe('POST');
        expect(decodeURIComponent(writes()[0].url)).toMatch(new RegExp(`^${OBJ}/config/file\\?set=DEFAULT\\.nodes=n1.*&wait=30s$`));
        expect(writes()[0].body).toMatch(/^\[DEFAULT\]\nid = [0-9a-f-]{36}\n/);
        await waitFor(() => expect(tray()).toEqual([['Create the configuration', 'succeeded', null]]));
    });
});

describe('ConfigSection: a file uploaded', () => {
    const upload = async (user) => {
        await shown();
        await act(() => user.click(screen.getByRole('button', {name: 'Upload new configuration file'})));
        await act(() => user.upload(document.querySelector('#update-config-file-upload'), new File([STORED], 'web.conf')));
        expect(screen.getByText('web.conf')).toBeInTheDocument();
    };

    test('cancelled: the dialog closed, nothing sent', async () => {
        const user = userEvent.setup();
        renderConfig();
        await upload(user);
        await act(() => user.click(within(screen.getByRole('dialog', {name: 'Update configuration'})).getByRole('button', {name: 'Cancel'})));
        await waitFor(() => expect(screen.queryByRole('dialog', {name: 'Update configuration'})).toBeNull());
        expect(writes()).toEqual([]);
    });

    test('the session ended: said, nothing sent', async () => {
        const user = userEvent.setup();
        const {props: p} = renderConfig();
        await upload(user);
        localStorage.removeItem('authToken');
        await act(() => user.click(screen.getByRole('button', {name: 'Update'})));
        expect(p.openSnackbar).toHaveBeenCalledWith('Auth token not found.', 'error');
        expect(writes()).toEqual([]);
    });

    const update = (user) => act(() => user.click(screen.getByRole('button', {name: 'Update'})));
    const dialog = () => screen.queryByRole('dialog', {name: 'Update configuration'});

    test('written over the file it was opened on, given its time', async () => {
        const user = userEvent.setup();
        renderConfig();
        await upload(user);
        await update(user);
        await waitFor(() => expect(dialog()).toBeNull());
        expect(writes().map((r) => decodeURIComponent(r.url))).toEqual([`${OBJ}/config/file?wait=30s&if_unmodified_since=2026-10-23T10:00:00Z`]);
    });

    test('the configuration changed by someone else since the dialog opened: said, nothing sent, uploaded over it on demand', async () => {
        const user = userEvent.setup();
        renderConfig();
        await upload(user);
        stored = `${STORED}size = 1g\n`;
        await update(user);
        expect(await within(dialog()).findByText(/changed by someone else since you opened this dialog/)).toBeInTheDocument();
        expect(within(dialog()).getByText('web.conf')).toBeInTheDocument();
        expect(writes()).toEqual([]);
        await act(() => user.click(within(dialog()).getByRole('button', {name: 'Upload over it'})));
        await waitFor(() => expect(dialog()).toBeNull());
        expect(writes()).toHaveLength(1);
        expect(writes()[0].url).not.toContain('force');
    });

    test('uploaded over a change, then refused as held by another object: forced, the change not said again', async () => {
        const user = userEvent.setup();
        let held = true;
        routes[`PUT ${OBJ}/config/file`] = () => Promise.resolve(held
            ? json(409, {title: 'Held by another object', detail: 'held by ns1/svc/db'})
            : new Response(null, {status: 204}));
        renderConfig();
        await upload(user);
        stored = `${STORED}size = 1g\n`;
        await update(user);
        await act(async () => user.click(await within(dialog()).findByRole('button', {name: 'Upload over it'})));
        const force = await within(dialog()).findByRole('button', {name: 'Write anyway (--force)'});
        held = false;
        await act(() => user.click(force));
        await waitFor(() => expect(dialog()).toBeNull());
        expect(writes()).toHaveLength(2);
        expect(writes()[1].url).toContain('force=true');
    });

    test('changed between the check and the write (412): said, the file kept', async () => {
        const user = userEvent.setup();
        routes[`PUT ${OBJ}/config/file`] = () => Promise.resolve(json(412, {title: 'Precondition Failed', detail: 'modified since'}));
        renderConfig();
        await upload(user);
        await update(user);
        expect(await within(dialog()).findByText(/changed by someone else since you opened this dialog/)).toBeInTheDocument();
        expect(within(dialog()).getByText('web.conf')).toBeInTheDocument();
    });

    test('the current configuration not read: said, nothing sent, uploaded on demand', async () => {
        const user = userEvent.setup();
        renderConfig();
        await shown();
        routes[`GET ${OBJ}/config/file`] = (url) => (url.endsWith('redact-secrets=false') ? failing() : Promise.resolve(new Response(stored)));
        await upload(user);
        await update(user);
        expect(await within(dialog()).findByText(/could not be read, to check that nobody changed it: Failed to fetch/)).toBeInTheDocument();
        expect(writes()).toEqual([]);
        await act(() => user.click(within(dialog()).getByRole('button', {name: 'Upload over it'})));
        await waitFor(() => expect(writes()).toHaveLength(1));
    });

    test('not reaching the daemon: refused in the tray, said in the dialog, the file kept', async () => {
        const user = userEvent.setup();
        routes[`PUT ${OBJ}/config/file`] = failing;
        renderConfig();
        await upload(user);
        await act(() => user.click(screen.getByRole('button', {name: 'Update'})));
        await waitFor(() => expect(tray()).toEqual([['Update the configuration', 'refused', expect.stringContaining('Failed to fetch')]]));
        expect(await within(dialog()).findByText(/Failed to fetch/)).toBeInTheDocument();
        expect(within(dialog()).getByText('web.conf')).toBeInTheDocument();
    });
});

describe('ConfigSection: the design', () => {
    test('the file not read: why said in the dialog', async () => {
        const user = userEvent.setup();
        renderConfig();
        await shown();
        routes[`GET ${OBJ}/config/file`] = (url) => (url.endsWith('redact-secrets=false') ? failing() : Promise.resolve(new Response(stored)));
        await act(() => user.click(screen.getByRole('button', {name: 'Design the configuration'})));
        const dialog = await screen.findByRole('dialog', {name: 'Configuration design'});
        expect(await within(dialog).findByText('Failed to fetch config: Failed to fetch')).toBeInTheDocument();
    });

    test('as text: the design written out, read back as typed; comments said not kept', async () => {
        const user = userEvent.setup();
        renderConfig();
        await shown();
        const dialog = await openDesign(user);
        await act(() => user.click(within(within(dialog).getByRole('group', {name: 'Edit as'})).getByRole('button', {name: 'Text'})));
        const text = within(dialog).getByRole('textbox', {name: 'Configuration'});
        expect(text.value).toMatch(/^\[DEFAULT\]\nnodes = \*\n/);
        fireEvent.change(text, {target: {value: '# mine\n[DEFAULT]\nnodes = n1 n2\n\n[fs#1]\ntype = flag\n'}});
        expect(within(dialog).getByText(/Only the keyword changes are written/)).toBeInTheDocument();
        expect(within(dialog).getByRole('region', {name: 'Changes'})).toHaveTextContent('Set nodes = n1 n2');
        await act(() => user.click(within(dialog).getByRole('button', {name: 'Apply 1 change'})));
        await waitFor(() => expect(writes()).toHaveLength(1));
        expect(decodeURIComponent(writes()[0].url)).toBe(`${OBJ}/config?set=DEFAULT.nodes=n1 n2&wait=30s&if_unmodified_since=2026-10-23T10:00:00Z`);
    });

    test('as text, a key it requires deleted: unset, not set again empty by the designer hidden', async () => {
        const user = userEvent.setup();
        stored = '[DEFAULT]\nnodes = *\n\n[fs#1]\ntype = flag\nmnt = /srv\n';
        routes[`GET ${OBJ}/config/keywords`] = (url) => Promise.resolve(json(200, {items: url.includes('driver=fs.flag')
            ? [{section: 'fs', option: 'type', required: true}, {section: 'fs', option: 'mnt', types: ['flag'], required: true}]
            : [{option: 'nodes', section: 'DEFAULT', text: 'The nodes', converter: 'string'}]}));
        renderConfig();
        await shown();
        const dialog = await openDesign(user);
        await waitFor(() => expect(requests.some((r) => r.url.includes('driver=fs.flag'))).toBe(true));
        await act(() => user.click(within(within(dialog).getByRole('group', {name: 'Edit as'})).getByRole('button', {name: 'Text'})));
        fireEvent.change(within(dialog).getByRole('textbox', {name: 'Configuration'}), {target: {value: '[DEFAULT]\nnodes = *\n\n[fs#1]\ntype = flag\n'}});
        await act(async () => {});
        const changes = within(dialog).getByRole('region', {name: 'Changes'});
        expect(changes).toHaveTextContent('Unset fs#1.mnt');
        expect(changes).not.toHaveTextContent('Set fs#1.mnt');
        await act(() => user.click(within(dialog).getByRole('button', {name: 'Apply 1 change'})));
        await waitFor(() => expect(writes()).toHaveLength(1));
        expect(decodeURIComponent(writes()[0].url)).toBe(`${OBJ}/config?unset=fs#1.mnt&wait=30s&if_unmodified_since=2026-10-23T10:00:00Z`);
    });

    test('cancelled: closed, nothing written', async () => {
        const user = userEvent.setup();
        renderConfig();
        await shown();
        const dialog = await openDesign(user);
        await act(() => user.click(within(dialog).getByRole('button', {name: 'Cancel'})));
        await waitFor(() => expect(designDialog()).toBeUndefined());
        expect(writes()).toEqual([]);
    });

    test('changed by someone else since it opened: nothing written, opened anew on demand', async () => {
        const user = userEvent.setup();
        renderConfig();
        await shown();
        const dialog = await openDesign(user);
        changeNodes(dialog, 'n1');
        stored = '[DEFAULT]\nnodes = n9\n';
        await act(() => user.click(within(dialog).getByRole('button', {name: 'Apply 1 change'})));
        const alert = await within(dialog).findByText(/changed by someone else since the design opened/);
        expect(writes()).toEqual([]);
        expect(alert).toBeInTheDocument();
        await act(() => user.click(within(dialog).getByRole('button', {name: 'Start over from the current file'})));
        await waitFor(() => expect(within(designDialog()).getByRole('textbox', {name: 'Value of nodes'})).toHaveValue('n9'));
        expect(within(designDialog()).queryByText(/changed by someone else/)).toBeNull();
    });

    test('written by someone else before the daemon wrote it (412): said as a conflict', async () => {
        const user = userEvent.setup();
        routes[`PATCH ${OBJ}/config`] = () => Promise.resolve(json(412, {title: 'Precondition Failed', detail: 'modified since'}));
        renderConfig();
        await shown();
        const dialog = await openDesign(user);
        changeNodes(dialog, 'n1');
        await act(() => user.click(within(dialog).getByRole('button', {name: 'Apply 1 change'})));
        expect(await within(dialog).findByText(/changed by someone else since the design opened/)).toBeInTheDocument();
        expect(within(dialog).getByRole('button', {name: 'Start over from the current file'})).toBeInTheDocument();
    });

    test('the session ended: said, nothing written', async () => {
        const user = userEvent.setup();
        const {props: p} = renderConfig();
        await shown();
        const dialog = await openDesign(user);
        changeNodes(dialog, 'n1');
        localStorage.removeItem('authToken');
        await act(() => user.click(within(dialog).getByRole('button', {name: 'Apply 1 change'})));
        expect(p.openSnackbar).toHaveBeenCalledWith('Auth token not found.', 'error');
        expect(writes()).toEqual([]);
    });

    test('not reaching the daemon: said in the dialog and the tray, the design kept', async () => {
        const user = userEvent.setup();
        routes[`PATCH ${OBJ}/config`] = failing;
        renderConfig();
        await shown();
        const dialog = await openDesign(user);
        changeNodes(dialog, 'n1');
        await act(() => user.click(within(dialog).getByRole('button', {name: 'Apply 1 change'})));
        expect(await within(dialog).findByText('Failed to fetch')).toBeInTheDocument();
        expect(tray()).toEqual([['Set nodes = n1', 'refused', expect.stringContaining('Failed to fetch')]]);
        expect(within(dialog).getByRole('textbox', {name: 'Value of nodes'})).toHaveValue('n1');
    });
});

describe('ConfigSection: what the earlier tests leave out', () => {
    const startEditing = async (user) => {
        await act(() => user.click(screen.getByRole('button', {name: 'Edit configuration file'})));
        return screen.findByRole('textbox', {name: 'Configuration file'});
    };
    const save = (user) => act(() => user.click(screen.getByRole('button', {name: 'Save'})));

    test('a section absent from the file, edited: started from its header alone', async () => {
        const user = userEvent.setup();
        renderConfig({section: 'app#1'});
        await screen.findByText('No section [app#1] in the configuration.');
        expect(await startEditing(user)).toHaveValue('[app#1]\n');
    });

    test('a section edited and saved: the whole file written, that section replaced in its place', async () => {
        const user = userEvent.setup();
        renderConfig({section: 'fs#1'});
        await shown();
        const editor = await startEditing(user);
        expect(editor).toHaveValue('[fs#1]\ntype = flag\n');
        fireEvent.change(editor, {target: {value: '[fs#1]\ntype = flag\nmnt = /srv\n'}});
        await save(user);
        await waitFor(() => expect(writes()).toHaveLength(1));
        expect(writes()[0].method).toBe('PUT');
        expect(writes()[0].body).toBe('[DEFAULT]\nnodes = *\n\n[fs#1]\ntype = flag\nmnt = /srv\n');
    });

    test('the file read for the edit refused: its status said, no editor', async () => {
        const user = userEvent.setup();
        renderConfig();
        await shown();
        routes[`GET ${OBJ}/config/file`] = (url) => Promise.resolve(url.endsWith('redact-secrets=false') ? json(500, {}) : new Response(stored));
        await act(() => user.click(screen.getByRole('button', {name: 'Edit configuration file'})));
        expect(await screen.findByText('Failed to fetch config: HTTP 500')).toBeInTheDocument();
    });

    test('the file read telling no time it was written: the write made on no condition of it', async () => {
        const user = userEvent.setup();
        routes[`GET ${OBJ}/config/file`] = () => Promise.resolve(new Response(stored, {status: 200}));
        renderConfig();
        await shown();
        fireEvent.change(await startEditing(user), {target: {value: `${STORED}#\n`}});
        await save(user);
        await waitFor(() => expect(writes()).toHaveLength(1));
        expect(writes()[0].url).toBe(`${OBJ}/config/file?wait=30s`);
    });

    test('changed meanwhile, the daemon says (409): started over on demand, its words in the tray', async () => {
        const user = userEvent.setup();
        routes[`PUT ${OBJ}/config/file`] = () => Promise.resolve(json(409, {title: 'Conflict', detail: 'changed meanwhile'}));
        renderConfig();
        await shown();
        fireEvent.change(await startEditing(user), {target: {value: `${STORED}#\n`}});
        await save(user);
        expect(await screen.findByRole('button', {name: 'Start over from the current file'})).toBeInTheDocument();
        expect(tray()).toEqual([['Update the configuration', 'refused', 'HTTP 409 changed meanwhile']]);
    });

    test('a value held by another object (409): no start over; root writes it anyway', async () => {
        const user = userEvent.setup();
        let held = true;
        routes[`PUT ${OBJ}/config/file`] = () => Promise.resolve(held
            ? json(409, {title: 'Held by another object', detail: 'the ip is held by ns1/svc/db'})
            : new Response(null, {status: 204}));
        renderConfig();
        await shown();
        fireEvent.change(await startEditing(user), {target: {value: `${STORED}#\n`}});
        await save(user);
        const force = await screen.findByRole('button', {name: 'Write anyway (--force)'});
        expect(screen.queryByRole('button', {name: 'Start over from the current file'})).toBeNull();
        held = false;
        await act(() => user.click(force));
        await waitFor(() => expect(writes()).toHaveLength(2));
        expect(writes()[1].url).toContain('force=true');
    });

    describe('a file uploaded', () => {
        const upload = async (user) => {
            await act(() => user.click(screen.getByRole('button', {name: 'Upload new configuration file'})));
            const content = '[DEFAULT]\nnodes = *\n';
            const file = new File([content], 'web.conf');
            // jsdom gives a File no text() of its own, as browsers do.
            file.text = async () => content;
            await act(() => user.upload(document.querySelector('#update-config-file-upload'), file));
            await act(() => user.click(screen.getByRole('button', {name: 'Update'})));
        };

        test('for an object of no configuration yet: created with it, an id of its own', async () => {
            const user = userEvent.setup();
            renderConfig({absent: true, configNode: null});
            await upload(user);
            await waitFor(() => expect(writes()).toHaveLength(1));
            expect(writes()[0].method).toBe('POST');
            expect(writes()[0].body).toMatch(/^\[DEFAULT\]\nid = [0-9a-f-]{36}\nnodes = \*\n/);
            await waitFor(() => expect(tray()).toEqual([['Create the configuration', 'succeeded', null]]));
        });

        test('refused with no word of why: its status said in the dialog, kept open', async () => {
            const user = userEvent.setup();
            routes[`PUT ${OBJ}/config/file`] = () => Promise.resolve(new Response('', {status: 400}));
            renderConfig();
            await shown();
            await upload(user);
            const dialog = screen.getByRole('dialog', {name: 'Update configuration'});
            expect(await within(dialog).findByText('HTTP 400')).toBeInTheDocument();
        });

        test('refused as a value held by another object: root writes it anyway', async () => {
            const user = userEvent.setup();
            let held = true;
            routes[`PUT ${OBJ}/config/file`] = () => Promise.resolve(held
                ? json(409, {title: 'Held by another object', detail: 'held by ns1/svc/db'})
                : new Response(null, {status: 204}));
            renderConfig();
            await shown();
            await upload(user);
            const dialog = screen.getByRole('dialog', {name: 'Update configuration'});
            const force = await within(dialog).findByRole('button', {name: 'Write anyway (--force)'});
            held = false;
            await act(() => user.click(force));
            await waitFor(() => expect(writes()).toHaveLength(2));
            expect(writes()[1].url).toContain('force=true');
        });
    });

    test('the design refused with no word of why: its status said; held by another object, written anyway by root', async () => {
        const user = userEvent.setup();
        let answer = () => new Response('', {status: 500});
        routes[`PATCH ${OBJ}/config`] = () => Promise.resolve(answer());
        renderConfig();
        await shown();
        const dialog = await openDesign(user);
        changeNodes(dialog, 'n1');
        await act(() => user.click(within(dialog).getByRole('button', {name: 'Apply 1 change'})));
        expect(await within(dialog).findByText('HTTP 500')).toBeInTheDocument();
        answer = () => json(409, {title: 'Held by another object', detail: 'held by ns1/svc/db'});
        await act(() => user.click(within(dialog).getByRole('button', {name: 'Apply 1 change'})));
        const force = await within(dialog).findByRole('button', {name: 'Write anyway (--force)'});
        answer = () => new Response(null, {status: 204});
        await act(() => user.click(force));
        await waitFor(() => expect(writes()).toHaveLength(3));
        expect(writes()[2].url).toContain('force=true');
    });

    test('the secrets shown then hidden at once, the read in clear answering last: the masked file shown, never the clear one', async () => {
        const user = userEvent.setup();
        renderConfig();
        await shown();
        // The read in clear held back until the masked one is done, then aborted or answering late.
        let release;
        routes[`GET ${OBJ}/config/file`] = (url) => (url.endsWith('redact-secrets=false')
            ? new Promise((resolve) => {
                release = () => resolve(new Response('[DEFAULT]\nsecret = clear\n', {status: 200}));
            })
            : Promise.resolve(new Response('[DEFAULT]\nsecret = ********\n', {status: 200})));
        await act(() => user.click(screen.getByRole('button', {name: 'Show secrets'})));
        await act(() => user.click(screen.getByRole('button', {name: 'Hide secrets'})));
        await waitFor(async () => expect(await shown()).toHaveTextContent('secret = ********'));
        await act(async () => release());
        expect(await shown()).toHaveTextContent('secret = ********');
        expect(await shown()).not.toHaveTextContent('clear');
    });

    test('the nodes of the object, as its status says, those its keywords are evaluated as', async () => {
        const user = userEvent.setup();
        useEventStore.setState({objectStatus: {'ns1/svc/web': {scope: ['n1', 'n2']}}});
        renderConfig();
        await shown();
        await act(() => user.click(screen.getByRole('button', {name: 'Evaluate the keywords'})));
        const dialog = await screen.findByRole('dialog', {name: 'Keywords of ns1/svc/web, evaluated'});
        expect(within(dialog).getByRole('option', {name: 'n2'})).toBeInTheDocument();
    });

    test('the design offering what root alone sets to root only', async () => {
        const user = userEvent.setup();
        const {unmount} = renderConfig();
        await shown();
        let dialog = await openDesign(user);
        await waitFor(() => expect(within(dialog).getAllByRole('button', {name: "Show the keywords only root may set"}).length).toBeGreaterThan(0));
        unmount();
        clearGrants();
        routes['GET /api/auth/whoami'] = () => Promise.resolve(json(200, {grant: {guest: ['ns1']}}));
        renderConfig();
        await shown();
        dialog = await openDesign(user);
        await act(async () => {});
        expect(within(dialog).queryByRole('button', {name: "Show the keywords only root may set"})).toBeNull();
    });

    test('its keywords evaluated in a dialog, closed again; the configuration validated on demand', async () => {
        const user = userEvent.setup();
        renderConfig();
        await shown();
        await act(() => user.click(screen.getByRole('button', {name: 'Evaluate the keywords'})));
        const dialog = await screen.findByRole('dialog', {name: 'Keywords of ns1/svc/web, evaluated'});
        await act(() => user.click(within(dialog).getAllByRole('button', {name: 'Close'})[0]));
        await waitFor(() => expect(screen.queryByRole('dialog', {name: 'Keywords of ns1/svc/web, evaluated'})).toBeNull());
        await act(() => user.click(screen.getByRole('button', {name: 'Validate the configuration'})));
        await waitFor(() => expect(requests.some((r) => r.url.includes('/config/validate'))).toBe(true));
    });
});
