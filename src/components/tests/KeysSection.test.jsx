import React from 'react';
import i18n from '../../i18n';
import {render, screen, waitFor, act, within, fireEvent, cleanup} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {vi} from 'vitest';
import KeysSection from '../KeysSection';
import {resetMaxKeySize} from '../../hooks/useMaxKeySize';
import {CA_PEM, LEAF_PEM} from '../../utils/tests/certificates.fixture';
import {useActionTracker} from '../../app/action-tracker';
import {URL_OBJECT} from '../../config/apiPath.js';

// ── Mocks ──────────────────────────────────────────────────────────────
vi.mock('../../hooks/useEventStore.js', () => ({default: vi.fn()}));
vi.mock('../../eventSourceManager.jsx', () => ({
    retainEventReception: vi.fn(() => () => {}),
    configureEventSource: vi.fn(),
}));
// The nodes of the cluster, those the keys are installed again on.
vi.mock('../../hooks/useClusterNodeOrder', () => ({useClusterNodeOrder: vi.fn(() => ['n1', 'n2'])}));

const mockLocalStorage = {
    getItem: vi.fn(() => 'mock-token'),
    setItem: vi.fn(),
    removeItem: vi.fn(),
};
Object.defineProperty(global, 'localStorage', {value: mockLocalStorage});

const user = userEvent.setup();
const openSnackbar = vi.fn();
// The writes said in the actions tray, newest first.
const tray = () => useActionTracker.getState().tracked.map((e) => [e.label, e.subject, e.state, e.error ?? null]);
// No success nor progress said by snackbar: the tray says it.
const noWriteSnackbar = () => expect(openSnackbar.mock.calls.filter(([, severity]) => severity !== 'error')).toEqual([]);
const queryLoading = (container = screen) => container.queryByRole('status', {name: /^Loading/});
const encodeText = (text) => new TextEncoder().encode(text);
const makeMockBlob = (uint8Array) => ({
    arrayBuffer: () => Promise.resolve(uint8Array.buffer.slice(uint8Array.byteOffset, uint8Array.byteOffset + uint8Array.byteLength)),
    size: uint8Array.byteLength,
    type: 'application/octet-stream',
});

const mockFetch = ({keys = [], keyBlob = null, methods = {}} = {}) => {
    global.fetch = vi.fn((url, options = {}) => {
        const method = options.method || 'GET';
        if (methods[method]) {
            const res = methods[method](url, options);
            if (res !== undefined) return res;
        }
        if (url.includes('/data/keys')) return Promise.resolve({ok: true, json: () => Promise.resolve({items: keys})});
        if (url.includes('/data/key')) {
            const blob = keyBlob ?? makeMockBlob(encodeText('hello world'));
            return Promise.resolve({ok: true, blob: () => Promise.resolve(blob)});
        }
        return Promise.resolve({ok: true, json: () => Promise.resolve({})});
    });
};

const renderAndWait = async (objectName, expectedCount) => {
    render(<KeysSection decodedObjectName={objectName} openSnackbar={openSnackbar}/>);
    if (expectedCount !== null) {
        await waitFor(() => {
            expect(screen.getByText((content) =>
                content.includes('Object keys') && content.includes(String(expectedCount))
            )).toBeInTheDocument();
        }, {timeout: 15000});
    }
    await waitFor(() => expect(queryLoading()).not.toBeInTheDocument());
};

/**
 * Opens the dialog of an action. A key is edited or removed from its own dialog,
 * which the click on its line opens: `onViewShown` runs once it is shown, before
 * the action is chosen in it.
 */
const openDialog = async (action, keyName = 'key1', {onViewShown} = {}) => {
    if (action === 'edit' || action === 'delete') {
        const row = (await screen.findByRole('rowheader', {name: keyName})).closest('tr');
        await act(async () => {
            await user.click(row);
        });
        const view = await screen.findByRole('dialog', {name: `View key: ${keyName}`});
        await waitFor(() => expect(within(view).queryByRole('status', {name: 'Loading key content'})).not.toBeInTheDocument());
        onViewShown?.();
        await act(async () => {
            await user.click(within(view).getByRole('button', {name: action === 'edit' ? 'Edit' : 'Remove'}));
        });
        return screen.findByRole('dialog', {name: action === 'edit' ? 'Update key' : 'Confirm key deletion'});
    }
    const btnMap = {
        create: () => screen.getByRole('button', {name: /add new key/i}),
        // The line of the key shows it.
        view: () => screen.findByRole('rowheader', {name: keyName}).then((h) => h.closest('tr')),
    };
    if (!btnMap[action]) throw new Error('Unknown action: ' + action);
    const btn = await btnMap[action]();
    await act(async () => {
        await user.click(btn);
    });
    return screen.findByRole('dialog');
};

/** A file browsed for: binary, it is sent as is (a text file is loaded in place to edit). */
const uploadFileInDialog = async (dialog) => {
    const fileInput = within(dialog).getByTestId('key-file-input');
    await act(async () => {
        await user.upload(fileInput, new File([new Uint8Array([0x00, 0x01, 0x02])], 'test.bin', {type: 'application/octet-stream'}));
    });
    await waitFor(() => expect(within(dialog).getByText('test.bin')).toBeInTheDocument());
};

const fillNameAndSubmit = async (dialog, name, btnName) => {
    const nameInput = within(dialog).getByRole('textbox', {name: /Key name/i});
    // An update keeps the name of its key: renamed, it is from the key view.
    if (nameInput.readOnly) {
        expect(nameInput).toHaveValue(name);
    } else {
        await act(async () => {
            await user.clear(nameInput);
            await user.type(nameInput, name);
        });
    }
    const submitBtn = within(dialog).getByRole('button', {name: new RegExp(btnName, 'i')});
    await act(async () => {
        await user.click(submitBtn);
    });
};

beforeEach(() => {
    vi.clearAllMocks();
    mockLocalStorage.getItem.mockReturnValue('mock-token');
    useActionTracker.setState({tracked: [], revealed: 0});
});

// ── Tests ──────────────────────────────────────────────────────────────
describe('KeysSection', () => {
    test.each([
        ['service path', 'root/svc/service1'],
        ['null', null],
        ['short path', 'cluster'],
        ['invalid kind', 'root/invalid/test'],
    ])('does not render for %s', async (_, objectName) => {
        render(<KeysSection decodedObjectName={objectName} openSnackbar={openSnackbar}/>);
        await waitFor(() => expect(screen.queryByText(/Object keys/i)).not.toBeInTheDocument());
    });

    test('the keys are on all the nodes: no node column; a line clicked shows its key, no tool on it', async () => {
        mockFetch({keys: [{name: 'k', node: 'n', size: 100}]});
        await renderAndWait('root/sec/sec1', 1);
        expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['', 'Name▲', 'Size', 'Used by']);
        expect(screen.queryByText('n')).not.toBeInTheDocument();
        // The names at the left, as the other columns.
        expect(screen.getByRole('rowheader', {name: 'k'})).toHaveClass('text-left');
        expect(screen.queryByRole('button', {name: 'View key k'})).not.toBeInTheDocument();
        const row = screen.getByRole('rowheader', {name: 'k'}).closest('tr');
        // Edited and removed from its dialog and the selection: no tool on the line.
        expect(within(row).queryByRole('button')).toBeNull();
        // Solid: "Add" in a wide window, the plus alone in a narrow one; named in full.
        const add = screen.getByRole('button', {name: 'Add new key'});
        expect(add).toHaveClass('bg-accent', 'max-md:w-7');
        expect(add).toHaveTextContent(/^Add$/);
    });

    test('narrow, the title and its buttons on a line, the help on the next, the title whole', async () => {
        mockFetch({keys: [{name: 'k', node: 'n', size: 100}]});
        await renderAndWait('root/sec/sec1', 1);
        const title = screen.getByRole('heading', {name: /Object keys/});
        expect(title).toHaveClass('whitespace-nowrap', 'max-md:mr-auto');
        expect(title.parentElement).toHaveClass('flex-wrap');
        const help = screen.getByText('Check keys to select them.').parentElement;
        expect(help).toHaveClass('max-md:order-last', 'max-md:basis-full', 'max-md:ml-0');
    });

    test('the key shown, edited or removed from its dialog: the dialog of the action in its place', async () => {
        mockFetch({keys: [{name: 'k', node: 'n', size: 5}], keyBlob: makeMockBlob(encodeText('hello'))});
        await renderAndWait('root/cfg/cfg1', 1);
        let view = await openDialog('view', 'k');
        expect(view).toHaveAccessibleName('View key: k');
        const remove = within(view).getByRole('button', {name: 'Remove'});
        expect(remove).toHaveClass('bg-state-down');
        await act(async () => {
            await user.click(within(view).getByRole('button', {name: 'Edit'}));
        });
        const update = await screen.findByRole('dialog', {name: 'Update key'});
        expect(screen.queryByRole('dialog', {name: 'View key: k'})).not.toBeInTheDocument();
        await waitFor(() => expect(within(update).getByDisplayValue('hello')).toBeInTheDocument());
        await act(async () => {
            await user.click(within(update).getByRole('button', {name: 'Cancel'}));
        });

        view = await openDialog('view', 'k');
        await act(async () => {
            await user.click(within(view).getByRole('button', {name: 'Remove'}));
        });
        const confirm = await screen.findByRole('dialog', {name: 'Confirm key deletion'});
        expect(confirm).toHaveTextContent('k');
        expect(screen.queryByRole('dialog', {name: 'View key: k'})).not.toBeInTheDocument();
    });

    test('of the keys removed together, one refused: the others still go, each said in the tray', async () => {
        const deleted = [];
        mockFetch({
            keys: [{name: 'k1', node: 'n', size: 1}, {name: 'k2', node: 'n', size: 2}],
            methods: {DELETE: (url) => {
                const name = new URL(url, 'http://x').searchParams.get('name');
                if (name === 'k1') return Promise.resolve({ok: false, status: 403, json: async () => ({detail: 'forbidden'})});
                deleted.push(name);
                return Promise.resolve({ok: true});
            }},
        });
        await renderAndWait('root/cfg/cfg1', 2);
        await act(async () => {
            await user.click(screen.getByRole('checkbox', {name: 'Select key k1'}));
            await user.click(screen.getByRole('checkbox', {name: 'Select key k2'}));
        });
        await act(async () => {
            await user.click(screen.getByRole('button', {name: 'Remove 2 keys'}));
        });
        const confirm = await screen.findByRole('dialog', {name: 'Confirm key deletion'});
        await act(async () => {
            await user.click(within(confirm).getByRole('button', {name: /Delete/}));
        });
        await waitFor(() => expect(tray()).toHaveLength(2));
        expect(tray()).toEqual([
            ['Delete key k2', 'root/cfg/cfg1', 'succeeded', null],
            ['Delete key k1', 'root/cfg/cfg1', 'refused', expect.stringMatching(/^HTTP 403/)],
        ]);
        expect(deleted).toEqual(['k2']);
    });

    test('the keys checked, installed again from the header; none checked, all of them', async () => {
        mockFetch({keys: [{name: 'k1', size: 1}, {name: 'k2', size: 1}]});
        await renderAndWait('root/cfg/cfg1', 2);
        await act(async () => user.click(screen.getByRole('button', {name: 'Reinstall'})));
        expect(screen.getByText('All the keys')).toBeInTheDocument();
        expect(screen.getByRole('menuitem', {name: /On every node \(2\)/})).toBeInTheDocument();
        await act(async () => user.keyboard('{Escape}'));
        await act(async () => user.click(screen.getByRole('checkbox', {name: 'Select key k2'})));
        await act(async () => user.click(screen.getByRole('button', {name: 'Reinstall'})));
        expect(screen.getByText('The key checked')).toBeInTheDocument();
        await act(async () => user.click(screen.getByRole('menuitem', {name: 'n2'})));
        expect(screen.getByRole('dialog', {name: /key install/i})).toHaveTextContent('1 key of root/cfg/cfg1 on n2');
    });

    test('a registry: its keys installed by no volume, no reinstall', async () => {
        mockFetch({keys: [{name: 'k1', size: 1}]});
        await renderAndWait('root/registry/hub', 1);
        expect(screen.queryByRole('button', {name: 'Reinstall'})).not.toBeInTheDocument();
    });

    test('the keys checked, removed together once confirmed; nothing checked, a hint', async () => {
        const deleted = [];
        mockFetch({
            keys: [{name: 'k1', node: 'n', size: 1}, {name: 'k2', node: 'n', size: 2}, {name: 'k3', node: 'n', size: 3}],
            methods: {DELETE: (url) => {
                deleted.push(new URL(url, 'http://x').searchParams.get('name'));
                return Promise.resolve({ok: true});
            }},
        });
        await renderAndWait('root/cfg/cfg1', 3);
        // In the header of the list, left of the keys installed again and of the Add button.
        const hint = screen.getByText('Check keys to select them.');
        const add = screen.getByRole('button', {name: 'Add new key'});
        const reinstall = screen.getByRole('button', {name: 'Reinstall'});
        const before = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
        expect(before(hint, reinstall) && before(reinstall, add)).toBe(true);
        await act(async () => {
            await user.click(screen.getByRole('checkbox', {name: 'Select key k1'}));
            await user.click(screen.getByRole('checkbox', {name: 'Select key k3'}));
        });
        // A checkbox checks: it does not show the key.
        expect(screen.queryByRole('dialog', {name: /View key/})).not.toBeInTheDocument();
        const remove = screen.getByRole('button', {name: 'Remove 2 keys'});
        expect(remove).toHaveClass('bg-state-down');
        expect(before(remove, reinstall) && before(reinstall, add)).toBe(true);
        expect(screen.queryByText('Check keys to select them.')).not.toBeInTheDocument();
        await act(async () => {
            await user.click(remove);
        });
        const confirm = await screen.findByRole('dialog', {name: 'Confirm key deletion'});
        expect(confirm).toHaveTextContent('delete the 2 keys k1, k3?');
        await act(async () => {
            await user.click(within(confirm).getByRole('button', {name: /Delete/}));
        });
        // One entry a key, newest first.
        await waitFor(() => expect(tray()).toEqual([
            ['Delete key k3', 'root/cfg/cfg1', 'succeeded', null],
            ['Delete key k1', 'root/cfg/cfg1', 'succeeded', null],
        ]));
        expect(deleted).toEqual(['k1', 'k3']);
    });

    test('the key edited, removed from its dialog: the confirmation in its place', async () => {
        mockFetch({keys: [{name: 'k', node: 'n', size: 5}], keyBlob: makeMockBlob(encodeText('hello'))});
        await renderAndWait('root/cfg/cfg1', 1);
        const update = await openDialog('edit', 'k');
        const remove = within(update).getByRole('button', {name: 'Remove'});
        expect(remove).toHaveClass('bg-state-down');
        await act(async () => {
            await user.click(remove);
        });
        const confirm = await screen.findByRole('dialog', {name: 'Confirm key deletion'});
        expect(confirm).toHaveTextContent('delete the key k?');
        expect(screen.queryByRole('dialog', {name: 'Update key'})).not.toBeInTheDocument();
    });

    test('all the keys selected at once by the checkbox of the header, mixed when some are', async () => {
        mockFetch({keys: [{name: 'k1', node: 'n', size: 1}, {name: 'k2', node: 'n', size: 2}]});
        await renderAndWait('root/cfg/cfg1', 2);
        const all = screen.getByRole('checkbox', {name: 'Select all the keys'});
        expect(all).not.toBeChecked();
        await act(async () => {
            await user.click(screen.getByRole('checkbox', {name: 'Select key k1'}));
        });
        expect(all.indeterminate).toBe(true);
        await act(async () => {
            await user.click(all);
        });
        expect(all).toBeChecked();
        expect(all.indeterminate).toBe(false);
        expect(screen.getByRole('checkbox', {name: 'Select key k2'})).toBeChecked();
        expect(screen.getByRole('button', {name: 'Remove 2 keys'})).toBeInTheDocument();
        await act(async () => {
            await user.click(all);
        });
        expect(screen.getByRole('checkbox', {name: 'Select key k1'})).not.toBeChecked();
        expect(screen.getByText('Check keys to select them.')).toBeInTheDocument();
    });

    test('sorted by name at first; by size, the largest first, again the other way', async () => {
        mockFetch({keys: [
            {name: 'b', node: 'n', size: 10},
            {name: 'c', node: 'n', size: 300},
            {name: 'a', node: 'n', size: 20},
        ]});
        await renderAndWait('root/cfg/cfg1', 3);
        const names = () => screen.getAllByRole('rowheader').map((h) => h.textContent);
        expect(names()).toEqual(['a', 'b', 'c']);
        expect(screen.getByRole('columnheader', {name: /Name/})).toHaveAttribute('aria-sort', 'ascending');
        await act(async () => {
            await user.click(screen.getByRole('button', {name: 'Size'}));
        });
        expect(names()).toEqual(['c', 'a', 'b']);
        expect(screen.getByRole('columnheader', {name: /Size/})).toHaveAttribute('aria-sort', 'descending');
        await act(async () => {
            await user.click(screen.getByRole('button', {name: /Size/}));
        });
        expect(names()).toEqual(['b', 'a', 'c']);
        await act(async () => {
            await user.click(screen.getByRole('button', {name: 'Name'}));
        });
        expect(names()).toEqual(['a', 'b', 'c']);
    });

    test('a text key copied, any key downloaded as stored, by name', async () => {
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', {value: {writeText}, configurable: true});
        const createObjectURL = vi.fn(() => 'blob:key');
        const revokeObjectURL = vi.fn();
        Object.assign(URL, {createObjectURL, revokeObjectURL});
        const clicks = [];
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
            clicks.push({href: this.getAttribute('href'), download: this.getAttribute('download')});
        });
        try {
            mockFetch({keys: [{name: 'app.conf', node: 'n', size: 5}], keyBlob: makeMockBlob(encodeText('hello'))});
            await renderAndWait('root/cfg/cfg1', 1);
            const view = await openDialog('view', 'app.conf');
            await waitFor(() => expect(queryLoading(within(view))).not.toBeInTheDocument());
            await act(async () => {
                await user.click(within(view).getByRole('button', {name: 'Copy the content'}));
            });
            expect(writeText).toHaveBeenCalledWith('hello');
            expect(await within(view).findByRole('button', {name: 'Copied'})).toBeInTheDocument();
            await act(async () => {
                await user.click(within(view).getByRole('button', {name: 'Download the key'}));
            });
            expect(clicks).toEqual([{href: 'blob:key', download: 'app.conf'}]);
            expect(revokeObjectURL).toHaveBeenCalledWith('blob:key');
        } finally {
            click.mockRestore();
            Object.defineProperty(navigator, 'clipboard', {value: undefined, configurable: true});
        }
    });

    test('a binary key: downloaded, not copied', async () => {
        Object.defineProperty(navigator, 'clipboard', {value: {writeText: vi.fn()}, configurable: true});
        try {
            mockFetch({keys: [{name: 'bk', node: 'n', size: 2}], keyBlob: makeMockBlob(new Uint8Array([0x00, 0x07]))});
            await renderAndWait('root/cfg/cfg1', 1);
            const view = await openDialog('view', 'bk');
            await waitFor(() => expect(queryLoading(within(view))).not.toBeInTheDocument());
            expect(within(view).queryByRole('button', {name: 'Copy the content'})).toBeNull();
            expect(within(view).getByRole('button', {name: 'Download the key'})).toBeInTheDocument();
        } finally {
            Object.defineProperty(navigator, 'clipboard', {value: undefined, configurable: true});
        }
    });

    test('renders for cfg and sec', async () => {
        mockFetch({keys: [{name: 'k', node: 'n', size: 100}]});
        await renderAndWait('root/cfg/cfg1', 1);
        expect(screen.getByText('k')).toBeInTheDocument();
    });

    test.each([
        ['full table', [{name: 'k1', node: 'n1', size: 10}, {
            name: 'k2',
            node: 'n2',
            size: 20
        }], ['k1', 'k2', '10 bytes', '20 bytes']],
        ['empty array', [], ['No keys available.']],
        ['no items field', {}, ['No keys available.']],
        ['non-array items', 'not-array', ['No keys available.']],
    ])('displays %s', async (_, keys, expectedTexts) => {
        const safeKeys = Array.isArray(keys) ? keys : keys;
        mockFetch({keys: safeKeys});
        const count = Array.isArray(safeKeys) ? safeKeys.length : 0;
        await renderAndWait('root/cfg/cfg1', count);
        for (const text of expectedTexts) {
            expect(screen.getByText(text)).toBeInTheDocument();
        }
    });

    test('shows loading spinner', async () => {
        global.fetch = vi.fn(() => new Promise(() => {
        }));
        render(<KeysSection decodedObjectName="root/cfg/cfg1" openSnackbar={openSnackbar}/>);
        expect(await screen.findByRole('status', {name: 'Loading keys'})).toBeInTheDocument();
    });

    test('displays fetch error', async () => {
        global.fetch = vi.fn(() => Promise.reject(new Error('Fail')));
        await renderAndWait('root/cfg/cfg1', 0);
        expect(screen.getByText(/Fail/i)).toBeInTheDocument();
    });

    test('displays HTTP error', async () => {
        global.fetch = vi.fn(() => Promise.resolve({ok: false, status: 500}));
        await renderAndWait('root/cfg/cfg1', 0);
        expect(await screen.findByText(/Failed to fetch keys: 500/i)).toBeInTheDocument();
    });

    test.each([
        ['create', 'Create', 'newKey', true, 'Add key newKey'],
        ['edit', 'Update', 'key1', true, 'Update key key1'],
        ['delete', 'Delete', 'key1', false, 'Delete key key1'],
    ])('%s success', async (action, btn, name, needsFile, label) => {
        mockFetch({keys: [{name: 'key1', node: 'n1', size: 10}]});
        await renderAndWait('root/cfg/cfg1', 1);
        const dialog = await openDialog(action);
        if (action !== 'delete') {
            if (needsFile) await uploadFileInDialog(dialog, action === 'edit' ? 'update' : 'create');
            await fillNameAndSubmit(dialog, name, btn);
        } else {
            await act(async () => {
                await user.click(within(dialog).getByRole('button', {name: /Delete/i}));
            });
        }
        await waitFor(() => expect(tray()).toEqual([[label, 'root/cfg/cfg1', 'succeeded', null]]));
        noWriteSnackbar();
    });

    test('create empty content mode', async () => {
        mockFetch({keys: [], methods: {POST: () => Promise.resolve({ok: true})}});
        await renderAndWait('root/cfg/cfg1', 0);
        const dialog = await openDialog('create');
        await act(async () => {
            await user.type(within(dialog).getByRole('textbox', {name: /Key name/i}), 'emptyKey');
        });
        expect(within(dialog).getByRole('button', {name: /Create/i})).not.toBeDisabled();
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: /Create/i}));
        });
        await waitFor(() => expect(tray()).toEqual([['Add key emptyKey', 'root/cfg/cfg1', 'succeeded', null]]));
    });

    test.each([
        ['create', 'POST', 'newKey', 'Create', 'Add key newKey'],
        ['edit', 'PUT', 'key1', 'Update', 'Update key key1'],
        ['delete', 'DELETE', 'key1', 'Delete', 'Delete key key1'],
    ])('%s HTTP error', async (action, method, name, btn, label) => {
        mockFetch({
            keys: [{name: 'key1', node: 'n1', size: 10}],
            methods: {[method]: () => Promise.resolve({ok: false, status: 400})},
        });
        await renderAndWait('root/cfg/cfg1', 1);
        const dialog = await openDialog(action);
        if (action !== 'delete') {
            await uploadFileInDialog(dialog, action === 'edit' ? 'update' : 'create');
            await fillNameAndSubmit(dialog, name, btn);
        } else {
            await act(async () => {
                await user.click(within(dialog).getByRole('button', {name: /Delete/i}));
            });
        }
        await waitFor(() => expect(tray()).toEqual([[label, 'root/cfg/cfg1', 'refused', expect.stringMatching(/^HTTP 400/)]]));
        noWriteSnackbar();
    });

    test.each([
        ['create', 'POST', 'newKey', 'Create', 'Add key newKey'],
        ['edit', 'PUT', 'key1', 'Update', 'Update key key1'],
        ['delete', 'DELETE', 'key1', 'Delete', 'Delete key key1'],
    ])('%s network error', async (action, method, name, btn, label) => {
        mockFetch({
            keys: [{name: 'key1', node: 'n1', size: 10}],
            methods: {[method]: () => Promise.reject(new Error('Network error'))},
        });
        await renderAndWait('root/cfg/cfg1', 1);
        const dialog = await openDialog(action);
        if (action !== 'delete') {
            await uploadFileInDialog(dialog, action === 'edit' ? 'update' : 'create');
            await fillNameAndSubmit(dialog, name, btn);
        } else {
            await act(async () => {
                await user.click(within(dialog).getByRole('button', {name: /Delete/i}));
            });
        }
        await waitFor(() => expect(tray()).toEqual([[label, 'root/cfg/cfg1', 'refused', 'Network error']]));
        noWriteSnackbar();
    });

    test.each([
        ['create', (d) => uploadFileInDialog(d, 'create').then(() => fillNameAndSubmit(d, 'newKey', 'Create'))],
        ['edit', (d) => uploadFileInDialog(d, 'update').then(() => fillNameAndSubmit(d, 'key1', 'Update'))],
        ['delete', (d) => user.click(within(d).getByRole('button', {name: /Delete/i}))],
    ])('auth token missing for %s', async (action, actionFn) => {
        mockFetch({keys: [{name: 'key1', node: 'n1', size: 10}]});
        await renderAndWait('root/cfg/cfg1', 1);
        const dialog = await openDialog(action);
        mockLocalStorage.getItem.mockReturnValue(null);
        await actionFn(dialog);
        await waitFor(() => expect(openSnackbar).toHaveBeenCalledWith('Auth token not found.', 'error'));
    });

    test('auth token missing for view', async () => {
        mockFetch({keys: [{name: 'key1', node: 'n1', size: 10}]});
        await renderAndWait('root/cfg/cfg1', 1);
        mockLocalStorage.getItem.mockReturnValue(null);
        const viewBtn = (await screen.findByRole('rowheader', {name: 'key1'})).closest('tr');
        await act(async () => {
            await user.click(viewBtn);
        });
        await waitFor(() => expect(openSnackbar).toHaveBeenCalledWith('Auth token not found.', 'error'));
    });

    test.each([
        ['create', 'POST', 'Create'],
        ['edit', 'PUT', 'Update'],
        ['delete', 'DELETE', 'Delete'],
    ])('%s buttons disabled during action', async (action, method, btn) => {
        mockFetch({
            keys: [{name: 'key1', node: 'n1', size: 10}],
            methods: {
                [method]: () => new Promise(() => {
                })
            },
        });
        await renderAndWait('root/cfg/cfg1', 1);
        const dialog = await openDialog(action);
        if (action !== 'delete') {
            await uploadFileInDialog(dialog, action === 'edit' ? 'update' : 'create');
            await fillNameAndSubmit(dialog, action === 'create' ? 'newKey' : 'key1', btn);
        } else {
            await act(async () => {
                await user.click(within(dialog).getByRole('button', {name: /Delete/i}));
            });
        }
        await waitFor(() => expect(within(dialog).getByRole('button', {name: new RegExp(btn, 'i')})).toBeDisabled());
    });

    test('create: a name needed, the content not: an empty key', async () => {
        mockFetch({keys: []});
        await renderAndWait('root/cfg/cfg1', 0);
        const dialog = await openDialog('create');
        expect(within(dialog).queryByRole('radio')).toBeNull();
        expect(within(dialog).getByRole('textbox', {name: 'Key content'})).toHaveValue('');
        expect(within(dialog).getByRole('button', {name: /Create/i})).toBeDisabled();
        await act(async () => {
            await user.type(within(dialog).getByRole('textbox', {name: /Key name/i}), 'test');
        });
        expect(within(dialog).getByRole('button', {name: /Create/i})).toBeEnabled();
    });

    test.each(['create', 'edit', 'delete', 'view'])('%s dialog closes with Cancel/Escape', async (action) => {
        mockFetch({
            keys: [{name: 'key1', node: 'n1', size: 10}],
            keyBlob: action === 'view' ? makeMockBlob(encodeText('t')) : undefined,
        });
        if (action === 'create') await renderAndWait('root/cfg/cfg1', 0);
        else await renderAndWait('root/cfg/cfg1', 1);
        let dialog = await openDialog(action);
        if (action === 'view') await waitFor(() => expect(queryLoading(within(dialog))).not.toBeInTheDocument());
        // The footer button (the header holds a close cross too).
        await act(async () => {
            await user.click(within(dialog).getAllByRole('button', {name: /^(Cancel|Close)$/}).at(-1));
        });
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

        dialog = await openDialog(action);
        fireEvent.keyDown(dialog, {key: 'Escape'});
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    test('view shows text', async () => {
        mockFetch({keys: [{name: 'tk', node: 'n', size: 5}], keyBlob: makeMockBlob(encodeText('hello'))});
        await renderAndWait('root/cfg/cfg1', 1);
        await openDialog('view', 'tk');
        const dialog = screen.getByRole('dialog');
        await waitFor(() => expect(queryLoading(within(dialog))).not.toBeInTheDocument());
        expect(within(dialog).getByText(/Type:\s*Text/i)).toBeInTheDocument();
        expect(within(dialog).getByDisplayValue('hello')).toBeInTheDocument();
        expect(within(dialog).queryByRole('button', {name: 'Decode certificate'})).toBeNull();
    });

    test('a key holding certificates decodes them, and shows its content again', async () => {
        const chain = LEAF_PEM + CA_PEM;
        mockFetch({keys: [{name: 'chain', node: 'n', size: chain.length}], keyBlob: makeMockBlob(encodeText(chain))});
        await renderAndWait('root/cfg/cfg1', 1);
        const dialog = await openDialog('view', 'chain');
        await waitFor(() => expect(queryLoading(within(dialog))).not.toBeInTheDocument());
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: 'Decode certificate'}));
        });
        expect(within(dialog).queryByRole('textbox', {name: 'Key content'})).toBeNull();
        const leaf = within(dialog).getByRole('region', {name: 'Certificate 1 of 2'});
        expect(within(leaf).getByText('O=OpenSVC, CN=web.example.com')).toBeInTheDocument();
        expect(within(leaf).getByText('DNS:web.example.com')).toBeInTheDocument();
        expect(within(leaf).getByText('RSA 2048 bits')).toBeInTheDocument();
        expect(within(leaf).getByText(/^Valid, expires in \d+ days$/)).toHaveClass('text-state-up');
        expect(await within(leaf).findByText(/^47:A1:99:02/)).toBeInTheDocument();
        const ca = within(dialog).getByRole('region', {name: 'Certificate 2 of 2'});
        expect(within(ca).getByText('CA:TRUE, pathlen:0')).toBeInTheDocument();
        expect(within(ca).getByText('Basic constraints (critical)')).toBeInTheDocument();
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: 'Show content'}));
        });
        expect(within(dialog).getByRole('textbox', {name: 'Key content'})).toHaveValue(chain);
    });

    test('a certificate of a masked secret decodes, the secret kept masked', async () => {
        const pem = '-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIA==\n-----END PRIVATE KEY-----\n' + LEAF_PEM;
        mockFetch({keys: [{name: 'fullpem', node: 'n', size: pem.length}], keyBlob: makeMockBlob(encodeText(pem))});
        await renderAndWait('root/sec/sec1', 1);
        const dialog = await openDialog('view', 'fullpem');
        await waitFor(() => expect(queryLoading(within(dialog))).not.toBeInTheDocument());
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: 'Hide secret'}));
        });
        expect(within(dialog).getByText('The content of this secret is masked.')).toBeInTheDocument();
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: 'Decode certificate'}));
        });
        expect(within(dialog).getByRole('region', {name: 'Certificate'})).toBeInTheDocument();
        expect(within(dialog).queryByText(/PRIVATE KEY/)).toBeNull();
    });

    test('view shows binary', async () => {
        mockFetch({keys: [{name: 'bk', node: 'n', size: 2}], keyBlob: makeMockBlob(new Uint8Array([0x00, 0x07]))});
        await renderAndWait('root/cfg/cfg1', 1);
        await openDialog('view', 'bk');
        const dialog = screen.getByRole('dialog');
        await waitFor(() => expect(queryLoading(within(dialog))).not.toBeInTheDocument());
        expect(within(dialog).getByText(/Binary \(Hex View\)/i)).toBeInTheDocument();
    });

    test('view error closes dialog', async () => {
        mockFetch({
            keys: [{name: 'key1', node: 'n1', size: 1}],
            methods: {
                GET: (url) => url.includes('/data/key?name=') ? Promise.resolve({
                    ok: false,
                    status: 500
                }) : undefined
            },
        });
        await renderAndWait('root/cfg/cfg1', 1);
        const viewBtn = (await screen.findByRole('rowheader', {name: 'key1'})).closest('tr');
        await act(async () => {
            await user.click(viewBtn);
        });
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(openSnackbar).toHaveBeenCalledWith('Failed to fetch key content: 500', 'error');
    });

    test('update spinner and text mode', async () => {
        let resolveBlob;
        let reads = 0;
        mockFetch({
            keys: [{name: 'key1', node: 'n1', size: 1}],
            methods: {
                // Shown first, read at once; edited, read when the test says.
                GET: (url) => url.includes('/data/key?name=') && ++reads > 1 ? Promise.resolve({
                    ok: true,
                    blob: () => new Promise(r => {
                        resolveBlob = r;
                    })
                }) : undefined
            },
        });
        await renderAndWait('root/cfg/cfg1', 1);
        const dialog = await openDialog('edit', 'key1');
        expect(within(dialog).getByRole('status', {name: 'Loading key content'})).toBeInTheDocument();
        await act(async () => resolveBlob(makeMockBlob(encodeText('hi'))));
        await waitFor(() => expect(queryLoading(within(dialog))).not.toBeInTheDocument());
    });

    describe('update: made on the content read', () => {
        // The key as the daemon holds it, `content` at `at`, read each time anew; a PUT answers `put`.
        const keyDaemon = ({put = {ok: true, json: () => Promise.resolve({})}} = {}) => {
            const key = {content: 'hello', at: '2026-11-13T10:00:00.1Z'};
            mockFetch({
                keys: [{name: 'key1', node: 'n1', size: 5}],
                methods: {
                    GET: (url) => url.includes('/data/key?name=') ? Promise.resolve({
                        ok: true,
                        headers: new Headers({'OM-Last-Modified': key.at}),
                        blob: () => Promise.resolve(makeMockBlob(encodeText(key.content))),
                    }) : undefined,
                    PUT: () => Promise.resolve(put),
                },
            });
            return key;
        };
        const puts = () => global.fetch.mock.calls.filter(([, o]) => o?.method === 'PUT').map(([url]) => url);
        const editAndUpdate = async (dialog) => {
            const content = within(dialog).getByRole('textbox', {name: 'Key content'});
            await waitFor(() => expect(content).toHaveValue('hello'));
            fireEvent.change(content, {target: {value: 'hello you'}});
            await act(async () => {
                await user.click(within(dialog).getByRole('button', {name: 'Update'}));
            });
        };

        test('the key read again the same: written only if still that one, the time of the read sent', async () => {
            const key = keyDaemon();
            await renderAndWait('root/cfg/cfg1', 1);
            const dialog = await openDialog('edit', 'key1');
            // Another key of the object written since: this one the same, written over it.
            key.at = '2026-11-13T10:00:00.2Z';
            await editAndUpdate(dialog);
            await waitFor(() => expect(puts()).toEqual([
                `${URL_OBJECT}/root/cfg/cfg1/data/key?name=key1&if_unmodified_since=2026-11-13T10%3A00%3A00.2Z`,
            ]));
        });

        test('the key changed by someone else since it was opened: nothing written, said', async () => {
            const key = keyDaemon();
            await renderAndWait('root/cfg/cfg1', 1);
            const dialog = await openDialog('edit', 'key1');
            key.content = 'hello there';
            await editAndUpdate(dialog);
            expect(await within(dialog).findByText(/changed by someone else since you opened it/)).toBeInTheDocument();
            expect(puts()).toEqual([]);
            expect(within(dialog).getByRole('textbox', {name: 'Key content'})).toHaveValue('hello you');
        });

        test('written by someone else between the check and the write (412): said, the dialog kept', async () => {
            keyDaemon({put: {ok: false, status: 412, json: () => Promise.resolve({title: 'Config modified', detail: 'written since'})}});
            await renderAndWait('root/cfg/cfg1', 1);
            const dialog = await openDialog('edit', 'key1');
            await editAndUpdate(dialog);
            expect(await within(dialog).findByText(/changed by someone else since you opened it/)).toBeInTheDocument();
            expect(puts()).toHaveLength(1);
            expect(screen.getByRole('dialog', {name: /Update Key/i})).toBeInTheDocument();
        });
    });

    describe('update: the text written as it was read', () => {
        // The key `bytes` as the daemon holds them; the body of the PUT, its bytes.
        const keyOf = (bytes) => mockFetch({
            keys: [{name: 'key1', node: 'n1', size: bytes.length}],
            methods: {
                GET: (url) => url.includes('/data/key?name=') ? Promise.resolve({
                    ok: true, headers: new Headers(), blob: () => Promise.resolve(makeMockBlob(bytes)),
                }) : undefined,
                PUT: () => Promise.resolve({ok: true, json: () => Promise.resolve({})}),
            },
        });
        const putBytes = async () => {
            const [, options] = global.fetch.mock.calls.find(([, o]) => o?.method === 'PUT');
            // Read by a FileReader: the Blob of the test environment has no arrayBuffer.
            const buffer = await new Promise((resolve) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.readAsArrayBuffer(options.body);
            });
            return [...new Uint8Array(buffer)];
        };
        // A textarea gives its lines ended by LF: the edit typed so.
        const edit = async (dialog, value, {before = () => {}} = {}) => {
            const content = within(dialog).getByRole('textbox', {name: 'Key content'});
            await waitFor(() => expect(content.value).not.toBe(''));
            fireEvent.change(content, {target: {value}});
            // What the form says once edited, before it is saved and closed.
            before();
            await act(async () => {
                await user.click(within(dialog).getByRole('button', {name: 'Update'}));
            });
            await waitFor(() => expect(global.fetch.mock.calls.some(([, o]) => o?.method === 'PUT')).toBe(true));
        };

        test('its byte order mark and its lines ended by CRLF kept, and said', async () => {
            keyOf(new Uint8Array([0xef, 0xbb, 0xbf, ...encodeText('a=1\r\nb=2\r\n')]));
            await renderAndWait('root/cfg/cfg1', 1);
            const dialog = await openDialog('edit', 'key1');
            expect(await within(dialog).findByText('Saved as read: its lines ended by CRLF, its byte order mark.')).toBeInTheDocument();
            await edit(dialog, 'a=1\nb=3\n');
            expect(await putBytes()).toEqual([0xef, 0xbb, 0xbf, ...encodeText('a=1\r\nb=3\r\n')]);
        });

        test('its lines ended both ways: edited, saved ended by LF, said so', async () => {
            keyOf(encodeText('a=1\r\nb=2\n'));
            await renderAndWait('root/cfg/cfg1', 1);
            const dialog = await openDialog('edit', 'key1');
            const content = within(dialog).getByRole('textbox', {name: 'Key content'});
            await waitFor(() => expect(content.value).not.toBe(''));
            expect(within(dialog).queryByText(/ended by both CRLF and LF/)).toBeNull();
            await edit(dialog, 'a=1\nb=3\n', {
                before: () => expect(within(dialog).getByText(/ended by both CRLF and LF: edited, it is saved with every line ended by LF/)).toBeInTheDocument(),
            });
            expect(await putBytes()).toEqual([...encodeText('a=1\nb=3\n')]);
        });

        test('a key of LF lines: none said, saved as typed', async () => {
            keyOf(encodeText('a=1\n'));
            await renderAndWait('root/cfg/cfg1', 1);
            const dialog = await openDialog('edit', 'key1');
            await edit(dialog, 'a=2\n', {before: () => expect(within(dialog).queryByText(/Saved as read/)).toBeNull()});
            expect(await putBytes()).toEqual([...encodeText('a=2\n')]);
        });
    });

    test('update binary: said in place, the update waits for new content', async () => {
        mockFetch({keys: [{name: 'b', node: 'n', size: 2}], keyBlob: makeMockBlob(new Uint8Array([0x00, 0x01]))});
        await renderAndWait('root/cfg/cfg1', 1);
        const dialog = await openDialog('edit', 'b');
        const content = await within(dialog).findByRole('textbox', {name: 'Key content'});
        await waitFor(() => expect(content).toHaveAttribute('placeholder', expect.stringMatching(/content is binary/)));
        expect(within(dialog).getByRole('button', {name: 'Update'})).toBeDisabled();
        await uploadFileInDialog(dialog);
        expect(within(dialog).getByRole('button', {name: 'Update'})).toBeEnabled();
    });

    test('update empty: an empty text to edit, not said binary', async () => {
        mockFetch({keys: [{name: 'e', node: 'n', size: 0}], keyBlob: makeMockBlob(new Uint8Array([]))});
        await renderAndWait('root/cfg/cfg1', 1);
        const dialog = await openDialog('edit', 'e');
        const content = await within(dialog).findByRole('textbox', {name: 'Key content'});
        await waitFor(() => expect(within(dialog).queryByRole('status', {name: /^Loading/i})).toBeNull());
        expect(content).toHaveValue('');
        expect(content).not.toHaveAttribute('placeholder', expect.stringMatching(/content is binary/));
    });

    test('update prefetch error', async () => {
        let reads = 0;
        mockFetch({
            keys: [{name: 'key1', node: 'n1', size: 1}],
            // Shown first, read; edited, the read fails.
            methods: {GET: (url) => url.includes('/data/key?name=') && ++reads > 1 ? Promise.reject(new Error('fail')) : undefined},
        });
        await renderAndWait('root/cfg/cfg1', 1);
        const dialog = await openDialog('edit', 'key1');
        await waitFor(() => expect(openSnackbar).toHaveBeenCalledWith('Error: fail', 'error'));
        // Not read, the key is not shown empty: an update would empty it.
        const content = await within(dialog).findByRole('textbox', {name: 'Key content'});
        expect(content).toHaveValue('');
        expect(content).toHaveAttribute('placeholder', expect.stringMatching(/could not be read/));
        expect(within(dialog).getByRole('button', {name: 'Update'})).toBeDisabled();
        await act(async () => {
            await user.type(content, 'new');
        });
        expect(within(dialog).getByRole('button', {name: 'Update'})).toBeEnabled();
    });

    test('update: the content of a key read late does not fill the form of another', async () => {
        let resolveFirst;
        const reads = {};
        mockFetch({
            keys: [{name: 'key1', node: 'n1', size: 3}, {name: 'key2', node: 'n1', size: 3}],
            methods: {
                // Each key shown first, read at once; key1 edited, read when the test says.
                GET: (url) => {
                    const name = url.match(/\/data\/key\?name=(\w+)/)?.[1];
                    if (!name) return undefined;
                    reads[name] = (reads[name] ?? 0) + 1;
                    if (name === 'key1' && reads[name] > 1) {
                        return Promise.resolve({ok: true, blob: () => new Promise((r) => { resolveFirst = r; })});
                    }
                    return Promise.resolve({ok: true, blob: () => Promise.resolve(makeMockBlob(encodeText(name === 'key1' ? 'one' : 'two')))});
                },
            },
        });
        await renderAndWait('root/cfg/cfg1', 2);
        const first = await openDialog('edit', 'key1');
        await act(async () => {
            await user.click(within(first).getByRole('button', {name: 'Cancel'}));
        });
        const second = await openDialog('edit', 'key2');
        await waitFor(() => expect(within(second).getByRole('textbox', {name: 'Key content'})).toHaveValue('two'));
        await act(async () => resolveFirst(makeMockBlob(encodeText('one'))));
        expect(within(screen.getByRole('dialog', {name: 'Update key'})).getByRole('textbox', {name: 'Key content'})).toHaveValue('two');
    });

    test('view: the content of a key read late shows not under another', async () => {
        let resolveFirst;
        mockFetch({
            keys: [{name: 'key1', node: 'n1', size: 3}, {name: 'key2', node: 'n1', size: 3}],
            methods: {
                // key1 read when the test says; key2 at once.
                GET: (url) => {
                    const name = url.match(/\/data\/key\?name=(\w+)/)?.[1];
                    if (!name) return undefined;
                    if (name === 'key1') return Promise.resolve({ok: true, blob: () => new Promise((r) => { resolveFirst = r; })});
                    return Promise.resolve({ok: true, blob: () => Promise.resolve(makeMockBlob(encodeText('two')))});
                },
            },
        });
        await renderAndWait('root/cfg/cfg1', 2);
        await act(async () => {
            await user.click((await screen.findByRole('rowheader', {name: 'key1'})).closest('tr'));
        });
        const first = await screen.findByRole('dialog', {name: 'View key: key1'});
        await act(async () => {
            await user.click(within(first).getAllByRole('button', {name: 'Close'}).at(-1));
        });
        await act(async () => {
            await user.click((await screen.findByRole('rowheader', {name: 'key2'})).closest('tr'));
        });
        const second = await screen.findByRole('dialog', {name: 'View key: key2'});
        await waitFor(() => expect(second).toHaveTextContent('two'));
        await act(async () => resolveFirst(makeMockBlob(encodeText('one'))));
        const shown = screen.getByRole('dialog', {name: 'View key: key2'});
        expect(shown).toHaveTextContent('two');
        expect(shown).not.toHaveTextContent('one');
    });

    test('view: a key closed while read, its read failing late closes not the key shown since', async () => {
        let failFirst;
        mockFetch({
            keys: [{name: 'key1', node: 'n1', size: 3}, {name: 'key2', node: 'n1', size: 3}],
            methods: {
                GET: (url) => {
                    const name = url.match(/\/data\/key\?name=(\w+)/)?.[1];
                    if (!name) return undefined;
                    if (name === 'key1') return new Promise((r) => { failFirst = () => r({ok: false, status: 500, text: () => Promise.resolve('')}); });
                    return Promise.resolve({ok: true, blob: () => Promise.resolve(makeMockBlob(encodeText('two')))});
                },
            },
        });
        await renderAndWait('root/cfg/cfg1', 2);
        await act(async () => {
            await user.click((await screen.findByRole('rowheader', {name: 'key1'})).closest('tr'));
        });
        const first = await screen.findByRole('dialog', {name: 'View key: key1'});
        await act(async () => {
            await user.click(within(first).getAllByRole('button', {name: 'Close'}).at(-1));
        });
        await act(async () => {
            await user.click((await screen.findByRole('rowheader', {name: 'key2'})).closest('tr'));
        });
        await waitFor(() => expect(screen.getByRole('dialog', {name: 'View key: key2'})).toHaveTextContent('two'));
        await act(async () => failFirst());
        expect(screen.getByRole('dialog', {name: 'View key: key2'})).toHaveTextContent('two');
    });

    test('fullscreen toggles', async () => {
        mockFetch({keys: []});
        await renderAndWait('root/cfg/cfg1', 0);
        const dialog = await openDialog('create');
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: 'Full screen'}));
        });
        await waitFor(() => expect(within(screen.getByRole('dialog')).getByRole('button', {name: 'Exit full screen'})).toBeInTheDocument());
        expect(within(screen.getByRole('dialog')).getByRole('textbox', {name: 'Key content'})).toBeInTheDocument();
        await act(async () => {
            await user.click(within(screen.getByRole('dialog')).getByRole('button', {name: 'Exit full screen'}));
        });
        expect(within(screen.getByRole('dialog')).queryByRole('button', {name: 'Exit full screen'})).not.toBeInTheDocument();
        expect(within(screen.getByRole('dialog')).getByRole('textbox', {name: /Key name/i})).toBeInTheDocument();
    });

    test('fullscreen keeps the typed text', async () => {
        mockFetch({keys: []});
        await renderAndWait('root/cfg/cfg1', 0);
        const dialog = await openDialog('create');
        await act(async () => {
            await user.type(within(dialog).getByRole('textbox', {name: 'Key content'}), 'abc');
            await user.click(within(dialog).getByRole('button', {name: 'Full screen'}));
        });
        expect(within(screen.getByRole('dialog')).getByRole('textbox', {name: 'Key content'})).toHaveValue('abc');
    });

    test('fullscreen hides fields', async () => {
        mockFetch({keys: []});
        await renderAndWait('root/cfg/cfg1', 0);
        const dialog = await openDialog('create');
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: 'Full screen'}));
        });
        const fullDlg = screen.getByRole('dialog');
        expect(within(fullDlg).queryByRole('textbox', {name: /Key name/i})).not.toBeInTheDocument();
    });

    test('cancel after fullscreen resets', async () => {
        mockFetch({keys: []});
        await renderAndWait('root/cfg/cfg1', 0);
        const dialog = await openDialog('create');
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: 'Full screen'}));
        });
        await act(async () => {
            await user.click(within(screen.getByRole('dialog')).getByRole('button', {name: /Cancel/i}));
        });
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        const newDialog = await openDialog('create');
        expect(within(newDialog).queryByRole('button', {name: 'Exit full screen'})).not.toBeInTheDocument();
        expect(within(newDialog).getByRole('textbox', {name: /Key name/i})).toBeInTheDocument();
    });

    test('a text file loaded in place to edit, its name the key name; a binary one by its name, sent as is, dropped back to typing', async () => {
        mockFetch({keys: []});
        await renderAndWait('root/cfg/cfg1', 0);
        const dialog = await openDialog('create');
        expect(within(dialog).getByText(/drop a file here/)).toBeInTheDocument();
        const input = within(dialog).getByTestId('key-file-input');
        await act(async () => {
            await user.upload(input, new File(['host = db1\n'], 'app.conf', {type: 'text/plain'}));
        });
        const content = within(dialog).getByRole('textbox', {name: 'Key content'});
        await waitFor(() => expect(content).toHaveValue('host = db1\n'));
        expect(within(dialog).getByRole('textbox', {name: /Key name/i})).toHaveValue('app.conf');
        expect(within(dialog).getByText('11 bytes')).toBeInTheDocument();

        await uploadFileInDialog(dialog);
        expect(within(dialog).queryByRole('textbox', {name: 'Key content'})).toBeNull();
        // The name typed or set first is kept.
        expect(within(dialog).getByRole('textbox', {name: /Key name/i})).toHaveValue('app.conf');
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: 'Drop the file, type the content'}));
        });
        expect(within(dialog).getByRole('textbox', {name: 'Key content'})).toBeInTheDocument();
    });

    test('a file dropped on the content is loaded, the zone said while dragged over', async () => {
        mockFetch({keys: []});
        await renderAndWait('root/cfg/cfg1', 0);
        const dialog = await openDialog('create');
        const zone = dialog.querySelector('[data-drop-zone]');
        fireEvent.dragOver(zone);
        expect(within(dialog).getByText('Drop to load the file')).toBeInTheDocument();
        const file = new File(['dropped'], 'drop.txt', {type: 'text/plain'});
        await act(async () => {
            fireEvent.drop(zone, {dataTransfer: {files: [file]}});
        });
        await waitFor(() => expect(within(dialog).getByRole('textbox', {name: 'Key content'})).toHaveValue('dropped'));
        expect(within(dialog).queryByText('Drop to load the file')).toBeNull();
    });

    test('the largest key of the node serving the API: said, a larger one not sent', async () => {
        resetMaxKeySize();
        mockFetch({
            keys: [],
            methods: {GET: (url) => (url === '/api/cluster/status?selector=cluster' ? Promise.resolve({
                ok: true,
                json: () => Promise.resolve({daemon: {nodename: 'n1'}, cluster: {node: {n1: {config: {max_key_size: 2048}}}}}),
            }) : undefined)},
        });
        await renderAndWait('root/cfg/cfg1', 0);
        const dialog = await openDialog('create');
        expect(await within(dialog).findByText('0 bytes of up to 2 KiB')).toBeInTheDocument();
        await act(async () => {
            await user.type(within(dialog).getByRole('textbox', {name: /Key name/i}), 'big');
        });
        fireEvent.change(within(dialog).getByRole('textbox', {name: 'Key content'}), {target: {value: 'x'.repeat(3000)}});
        expect(within(dialog).getByText('3000 bytes: too large, a key holds up to 2 KiB')).toHaveClass('text-state-down');
        expect(within(dialog).getByRole('button', {name: /Create/i})).toBeDisabled();
        resetMaxKeySize();
    });

    test('the largest key said in the unit it is a round number of: om3 "1mb" is 1000000 bytes', async () => {
        resetMaxKeySize();
        mockFetch({
            keys: [],
            methods: {GET: (url) => (url === '/api/cluster/status?selector=cluster' ? Promise.resolve({
                ok: true,
                json: () => Promise.resolve({daemon: {nodename: 'n1'}, cluster: {node: {n1: {config: {max_key_size: 1000000}}}}}),
            }) : undefined)},
        });
        await renderAndWait('root/cfg/cfg1', 0);
        const dialog = await openDialog('create');
        expect(await within(dialog).findByText('0 bytes of up to 1 MB')).toBeInTheDocument();
        resetMaxKeySize();
    });

    test('a key refused: its form kept open as typed, the reason said in it and in the tray; sent again, closed', async () => {
        let refuse = true;
        mockFetch({keys: [], methods: {POST: () => Promise.resolve(refuse
            ? new Response(JSON.stringify({detail: 'key exists'}), {status: 409, headers: {'Content-Type': 'application/json'}})
            : {ok: true})}});
        await renderAndWait('root/cfg/cfg1', 0);
        const dialog = await openDialog('create');
        await act(async () => {
            await user.type(within(dialog).getByRole('textbox', {name: /Key name/i}), 'cert');
            await user.type(within(dialog).getByRole('textbox', {name: 'Key content'}), 'BEGIN CERTIFICATE');
        });
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: /Create/i}));
        });
        await waitFor(() => expect(within(dialog).getByText(/key exists/)).toBeInTheDocument());
        expect(screen.getByRole('dialog')).toBe(dialog);
        expect(within(dialog).getByRole('textbox', {name: 'Key content'})).toHaveValue('BEGIN CERTIFICATE');
        expect(tray()[0]).toEqual([expect.any(String), expect.any(String), 'refused', expect.stringMatching(/key exists/)]);
        refuse = false;
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: /Create/i}));
        });
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    test('dialog resets after create', async () => {
        mockFetch({keys: [], methods: {POST: () => Promise.resolve({ok: true})}});
        await renderAndWait('root/cfg/cfg1', 0);
        const dialog = await openDialog('create');
        await act(async () => {
            await user.type(within(dialog).getByRole('textbox', {name: /Key name/i}), 'temp');
        });
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: /Create/i}));
        });
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        const dialog2 = await openDialog('create');
        expect(within(dialog2).getByRole('textbox', {name: /Key name/i}).value).toBe('');
    });

    test('token lost after delete triggers error', async () => {
        mockFetch({keys: [{name: 'k1', node: 'n1', size: 5}]});
        await renderAndWait('root/cfg/cfg1', 1);
        global.fetch = vi.fn((url, options) => {
            if (url.includes('/data/key') && options?.method === 'DELETE') {
                mockLocalStorage.getItem.mockReturnValue(null);
                return Promise.resolve({ok: true});
            }
            if (url.includes('/data/keys')) return Promise.resolve({
                ok: true,
                json: () => Promise.resolve({items: []})
            });
            // The key shown before it is removed.
            if (url.includes('/data/key?name=')) return Promise.resolve({ok: true, blob: () => Promise.resolve(makeMockBlob(encodeText('x')))});
            return Promise.resolve({ok: true});
        });
        const dialog = await openDialog('delete', 'k1');
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: /Delete/i}));
        });
        await waitFor(() => expect(tray()).toEqual([['Delete key k1', 'root/cfg/cfg1', 'succeeded', null]]));
        expect(await screen.findByText(/Auth token not found/i)).toBeInTheDocument();
    });

    test('create text sends Blob, update file sends File', async () => {
        let capturedBody;
        mockFetch({keys: [{name: 'key1', node: 'n1', size: 10}]});
        await renderAndWait('root/cfg/cfg1', 1);

        let dialog = await openDialog('create');
        await act(async () => {
            await user.type(within(dialog).getByRole('textbox', {name: /Key name/i}), 'blobKey');
        });
        const textArea = within(dialog).getByRole('textbox', {name: 'Key content'});
        await act(async () => {
            await user.type(textArea, 'data');
        });
        global.fetch = vi.fn((url, options = {}) => {
            if (url.includes('/data/key') && options.method === 'POST') {
                capturedBody = options.body;
                return Promise.resolve({ok: true});
            }
            if (url.includes('/data/keys')) return Promise.resolve({
                ok: true,
                json: () => Promise.resolve({items: [{name: 'key1', node: 'n1', size: 10}]})
            });
            return Promise.resolve({ok: true, blob: () => Promise.resolve(makeMockBlob(encodeText('text')))});
        });
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: /Create/i}));
        });
        await waitFor(() => expect(capturedBody instanceof Blob).toBe(true));

        dialog = await openDialog('edit');
        await waitFor(() => expect(queryLoading(within(dialog))).not.toBeInTheDocument());
        await uploadFileInDialog(dialog, 'update');
        global.fetch = vi.fn((url, options = {}) => {
            if (url.includes('/data/key') && options.method === 'PUT') {
                capturedBody = options.body;
                return Promise.resolve({ok: true});
            }
            if (url.includes('/data/keys')) return Promise.resolve({
                ok: true,
                json: () => Promise.resolve({items: [{name: 'key1', node: 'n1', size: 10}]})
            });
            return Promise.resolve({ok: true, blob: () => Promise.resolve(makeMockBlob(encodeText('text')))});
        });
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: /Update/i}));
        });
        await waitFor(() => expect(capturedBody instanceof File).toBe(true));
    });

    test('a key added in the configuration file is listed once the configuration changes', async () => {
        mockFetch({keys: [{name: 'existing', node: 'n', size: 9}]});
        const {rerender} = render(<KeysSection decodedObjectName="root/cfg/cfg1" openSnackbar={openSnackbar} refreshKey={0}/>);
        expect(await screen.findByRole('rowheader', {name: 'existing'})).toBeInTheDocument();

        mockFetch({keys: [{name: 'existing', node: 'n', size: 9}, {name: 'babar', node: 'n', size: 14}]});
        rerender(<KeysSection decodedObjectName="root/cfg/cfg1" openSnackbar={openSnackbar} refreshKey={1}/>);
        expect(await screen.findByRole('rowheader', {name: 'babar'})).toBeInTheDocument();
        expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('/root/cfg/cfg1/data/keys'), expect.any(Object));
    });

    test('read again on a change of the configuration, the table stays, no spinner in its place', async () => {
        mockFetch({keys: [{name: 'existing', node: 'n', size: 9}]});
        const {rerender} = render(<KeysSection decodedObjectName="root/cfg/cfg1" openSnackbar={openSnackbar} refreshKey={0}/>);
        const table = await screen.findByRole('table', {name: /keys/i});

        let answer;
        global.fetch = vi.fn(() => new Promise((resolve) => {
            answer = resolve;
        }));
        rerender(<KeysSection decodedObjectName="root/cfg/cfg1" openSnackbar={openSnackbar} refreshKey={1}/>);
        await waitFor(() => expect(global.fetch).toHaveBeenCalled());
        expect(screen.queryByRole('status', {name: 'Loading keys'})).not.toBeInTheDocument();
        expect(screen.getByRole('table', {name: /keys/i})).toBe(table);

        await act(async () => answer({
            ok: true,
            json: () => Promise.resolve({items: [{name: 'existing', node: 'n', size: 9}, {name: 'babar', node: 'n', size: 14}]}),
        }));
        expect(await screen.findByRole('rowheader', {name: 'babar'})).toBeInTheDocument();
        expect(screen.getByRole('table', {name: /keys/i})).toBe(table);
    });

    // ── User-specific tests ───────────────────────────────────────────────

    test('the keys of a user are listed, read from its data keys', async () => {
        mockFetch({keys: [{name: 'password', node: 'n', size: 16}, {name: 'private_key', node: 'n', size: 1704}]});
        await renderAndWait('root/usr/usr1', 2);
        expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('/root/usr/usr1/data/keys'), expect.any(Object));
        expect(screen.getByRole('rowheader', {name: 'password'})).toBeInTheDocument();
        expect(screen.getByRole('rowheader', {name: 'private_key'})).toBeInTheDocument();
    });

    test('a user key, a password or a private key, is masked as a secret', async () => {
        mockFetch({
            keys: [{name: 'password', node: 'n', size: 11}],
            keyBlob: makeMockBlob(encodeText('supersecret')),
        });
        await renderAndWait('root/usr/usr1', 1);
        await openDialog('view', 'password');
        const dialog = screen.getByRole('dialog');
        await waitFor(() => expect(queryLoading(within(dialog))).not.toBeInTheDocument());
        expect(within(dialog).getByText(/Masked again in 10 seconds/)).toBeInTheDocument();
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: /hide secret/i}));
        });
        expect(within(dialog).queryByDisplayValue('supersecret')).not.toBeInTheDocument();
    });

    // ── Secret-specific tests ─────────────────────────────────────────────

    test('a secret decoded shows at once, a countdown before it is masked again', async () => {
        mockFetch({
            keys: [{name: 'sk', node: 'n', size: 11}],
            keyBlob: makeMockBlob(encodeText('supersecret')),
        });
        await renderAndWait('root/sec/sec1', 1);
        await openDialog('view', 'sk');
        const dialog = screen.getByRole('dialog');
        await waitFor(() => expect(queryLoading(within(dialog))).not.toBeInTheDocument());

        expect(within(dialog).getByDisplayValue('supersecret')).toBeInTheDocument();
        expect(within(dialog).getByText(/Masked again in 10 seconds/)).toBeInTheDocument();
        expect(within(dialog).queryByText(/is masked/i)).not.toBeInTheDocument();
    });

    test('secret hide and reveal buttons toggle content visibility', async () => {
        mockFetch({
            keys: [{name: 'sk', node: 'n', size: 11}],
            keyBlob: makeMockBlob(encodeText('supersecret')),
        });
        await renderAndWait('root/sec/sec1', 1);
        await openDialog('view', 'sk');
        const dialog = screen.getByRole('dialog');
        await waitFor(() => expect(queryLoading(within(dialog))).not.toBeInTheDocument());

        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: /hide secret/i}));
        });
        expect(within(dialog).queryByDisplayValue('supersecret')).not.toBeInTheDocument();
        expect(within(dialog).getByText(/is masked/i)).toBeInTheDocument();

        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: /reveal secret/i}));
        });
        expect(within(dialog).getByDisplayValue('supersecret')).toBeInTheDocument();
        expect(within(dialog).queryByText(/is masked/i)).not.toBeInTheDocument();
    });

    test('a secret decoded is masked again on its own after 10 seconds', async () => {
        mockFetch({
            keys: [{name: 'sk', node: 'n', size: 11}],
            keyBlob: makeMockBlob(encodeText('supersecret')),
        });
        await renderAndWait('root/sec/sec1', 1);
        vi.useFakeTimers({shouldAdvanceTime: true});
        try {
            await openDialog('view', 'sk');
            const dialog = screen.getByRole('dialog');
            await waitFor(() => expect(within(dialog).getByDisplayValue('supersecret')).toBeInTheDocument());
            expect(within(dialog).getByText(/Masked again in 10 seconds/)).toBeInTheDocument();

            act(() => vi.advanceTimersByTime(3_000));
            expect(within(dialog).getByText(/Masked again in 7 seconds/)).toBeInTheDocument();

            act(() => vi.advanceTimersByTime(7_000));
            expect(within(dialog).queryByDisplayValue('supersecret')).not.toBeInTheDocument();
            expect(within(dialog).getByText(/is masked/i)).toBeInTheDocument();
            expect(within(dialog).getByRole('button', {name: /reveal secret/i})).toBeInTheDocument();
        } finally {
            vi.useRealTimers();
        }
    });

    test('cfg view does not show reveal button and displays content directly', async () => {
        mockFetch({
            keys: [{name: 'ck', node: 'n', size: 5}],
            keyBlob: makeMockBlob(encodeText('hello')),
        });
        await renderAndWait('root/cfg/cfg1', 1);
        await openDialog('view', 'ck');
        const dialog = screen.getByRole('dialog');
        await waitFor(() => expect(queryLoading(within(dialog))).not.toBeInTheDocument());

        expect(within(dialog).queryByRole('button', {name: /reveal secret/i})).not.toBeInTheDocument();
        expect(within(dialog).queryByRole('button', {name: /hide secret/i})).not.toBeInTheDocument();
        expect(within(dialog).getByDisplayValue('hello')).toBeInTheDocument();
    });

    test('a secret masked, closed and decoded again shows again, its countdown afresh', async () => {
        mockFetch({
            keys: [{name: 'sk', node: 'n', size: 11}],
            keyBlob: makeMockBlob(encodeText('supersecret')),
        });
        await renderAndWait('root/sec/sec1', 1);

        let dialog = await openDialog('view', 'sk');
        await waitFor(() => expect(queryLoading(within(dialog))).not.toBeInTheDocument());
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: /hide secret/i}));
        });
        await act(async () => {
            await user.click(within(dialog).getAllByRole('button', {name: /^Close$/}).at(-1));
        });
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

        dialog = await openDialog('view', 'sk');
        await waitFor(() => expect(within(dialog).getByDisplayValue('supersecret')).toBeInTheDocument());
        expect(within(dialog).getByText(/Masked again in 10 seconds/)).toBeInTheDocument();
    });

    test('secret edit puts its value in the form to modify, read anew as a configuration key', async () => {
        let fetchKeyCalled = false;
        mockFetch({
            keys: [{name: 'sk', node: 'n', size: 11}],
            methods: {
                GET: (url) => {
                    if (url.includes('/data/key?name=')) {
                        fetchKeyCalled = true;
                        return Promise.resolve({
                            ok: true,
                            blob: () => Promise.resolve(makeMockBlob(encodeText('supersecret'))),
                        });
                    }
                    return undefined;
                },
            },
        });
        await renderAndWait('root/sec/sec1', 1);
        // Shown, its content read; edited, read anew: the latest, the update made on it.
        const dialog = await openDialog('edit', 'sk', {onViewShown: () => {
            fetchKeyCalled = false;
        }});

        // Its value there, to modify: not retyped whole.
        await waitFor(() => expect(within(dialog).getByRole('textbox', {name: 'Key content'})).toHaveValue('supersecret'));
        expect(fetchKeyCalled).toBe(true);
        expect(within(dialog).getByRole('button', {name: 'Update'})).toBeEnabled();
        expect(queryLoading(within(dialog))).not.toBeInTheDocument();
    });

    test('secret edit uploads new content via file', async () => {
        let capturedBody;
        let fetchKeyCalled = false;
        mockFetch({
            keys: [{name: 'sk', node: 'n', size: 11}],
            methods: {
                GET: (url) => {
                    if (url.includes('/data/key?name=')) {
                        fetchKeyCalled = true;
                    }
                    return undefined;
                },
                PUT: (url, options) => {
                    capturedBody = options.body;
                    return Promise.resolve({ok: true});
                },
            },
        });
        await renderAndWait('root/sec/sec1', 1);
        // Shown, its content read; edited, read anew.
        const dialog = await openDialog('edit', 'sk', {onViewShown: () => {
            fetchKeyCalled = false;
        }});
        await waitFor(() => expect(within(dialog).getByRole('textbox', {name: 'Key content'})).toHaveValue('hello world'));

        await uploadFileInDialog(dialog, 'update');
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: /Update/i}));
        });

        await waitFor(() => expect(tray()).toEqual([['Update key sk', 'root/sec/sec1', 'succeeded', null]]));
        expect(capturedBody).toBeInstanceOf(File);
        expect(fetchKeyCalled).toBe(true);
    });

    test('secret delete works normally', async () => {
        mockFetch({
            keys: [{name: 'sk', node: 'n', size: 11}],
            methods: {DELETE: () => Promise.resolve({ok: true})},
        });
        await renderAndWait('root/sec/sec1', 1);
        const dialog = await openDialog('delete', 'sk');
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: /Delete/i}));
        });
        await waitFor(() => expect(tray()).toEqual([['Delete key sk', 'root/sec/sec1', 'succeeded', null]]));
    });

    test('secret create works normally', async () => {
        mockFetch({
            keys: [],
            methods: {POST: () => Promise.resolve({ok: true})},
        });
        await renderAndWait('root/sec/sec1', 0);
        const dialog = await openDialog('create');
        await act(async () => {
            await user.type(within(dialog).getByRole('textbox', {name: /Key name/i}), 'newSecret');
        });
        const textArea = within(dialog).getByRole('textbox', {name: 'Key content'});
        await act(async () => {
            await user.type(textArea, 'mySecretValue');
        });
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: /Create/i}));
        });
        await waitFor(() => expect(tray()).toEqual([['Add key newSecret', 'root/sec/sec1', 'succeeded', null]]));
    });

    test('secret view offers to hide the value it shows', async () => {
        mockFetch({
            keys: [{name: 'sk', node: 'n', size: 11}],
            keyBlob: makeMockBlob(encodeText('topsecret')),
        });
        await renderAndWait('root/sec/sec1', 1);
        await openDialog('view', 'sk');
        const dialog = screen.getByRole('dialog');
        await waitFor(() => expect(queryLoading(within(dialog))).not.toBeInTheDocument());

        expect(within(dialog).getByRole('button', {name: /hide secret/i})).toBeInTheDocument();
        expect(within(dialog).queryByRole('button', {name: /reveal secret/i})).not.toBeInTheDocument();
    });

    test('secret binary view shows hex at once', async () => {
        mockFetch({
            keys: [{name: 'sk', node: 'n', size: 2}],
            keyBlob: makeMockBlob(new Uint8Array([0x00, 0x01])),
        });
        await renderAndWait('root/sec/sec1', 1);
        await openDialog('view', 'sk');
        const dialog = screen.getByRole('dialog');
        await waitFor(() => expect(queryLoading(within(dialog))).not.toBeInTheDocument());

        expect(within(dialog).getByText(/Binary \(Hex View\)/i)).toBeInTheDocument();
        expect(within(dialog).getByDisplayValue(/00000000/)).toBeInTheDocument();
        expect(within(dialog).queryByText(/is masked/i)).not.toBeInTheDocument();
    });

    test('secret edit in text mode sends Blob', async () => {
        let capturedBody;
        mockFetch({
            keys: [{name: 'sk', node: 'n', size: 11}],
            methods: {
                PUT: (url, options) => {
                    capturedBody = options.body;
                    return Promise.resolve({ok: true});
                },
            },
        });
        await renderAndWait('root/sec/sec1', 1);
        const dialog = await openDialog('edit', 'sk');
        const textArea = within(dialog).getByRole('textbox', {name: 'Key content'});
        await waitFor(() => expect(textArea).toHaveValue('hello world'));

        await act(async () => {
            await user.clear(textArea);
            await user.type(textArea, 'newsecret');
        });
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: /Update/i}));
        });

        await waitFor(() => expect(tray()).toEqual([['Update key sk', 'root/sec/sec1', 'succeeded', null]]));
        expect(capturedBody).toBeInstanceOf(Blob);
        expect(capturedBody).not.toBeInstanceOf(File);
        // What was sent, the value typed in place of the one read.
        const sent = await new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.readAsText(capturedBody);
        });
        expect(sent).toBe('newsecret');
    });

    test('secret edit never shows loading spinner', async () => {
        mockFetch({keys: [{name: 'sk', node: 'n', size: 11}]});
        await renderAndWait('root/sec/sec1', 1);
        const dialog = await openDialog('edit', 'sk');
        // Check immediately then after a few ticks
        expect(queryLoading(within(dialog))).not.toBeInTheDocument();
        await act(async () => {
            await Promise.resolve();
        });
        expect(queryLoading(within(dialog))).not.toBeInTheDocument();
    });

    test('secret edit resets between opens', async () => {
        mockFetch({keys: [{name: 'sk', node: 'n', size: 11}]});
        await renderAndWait('root/sec/sec1', 1);

        let dialog = await openDialog('edit', 'sk');
        await waitFor(() => expect(within(dialog).getByRole('textbox', {name: 'Key content'})).toHaveValue('hello world'));
        await act(async () => {
            await user.type(within(dialog).getByRole('textbox', {name: 'Key content'}), ' leaked');
        });
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: /Cancel/i}));
        });
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

        // Opened again: its value as stored, the edit cancelled not kept.
        dialog = await openDialog('edit', 'sk');
        await waitFor(() => expect(within(dialog).getByRole('textbox', {name: 'Key content'})).toHaveValue('hello world'));
        expect(within(dialog).queryByDisplayValue(/leaked/)).not.toBeInTheDocument();
    });

    test('reveal state does not leak to cfg view', async () => {
        mockFetch({
            keys: [{name: 'sk', node: 'n', size: 5}],
            keyBlob: makeMockBlob(encodeText('secret')),
        });
        await renderAndWait('root/sec/sec1', 1);
        let dialog = await openDialog('view', 'sk');
        await waitFor(() => expect(within(dialog).getByDisplayValue('secret')).toBeInTheDocument());
        await act(async () => {
            await user.click(within(dialog).getAllByRole('button', {name: /^Close$/}).at(-1));
        });
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

        // Re-render as cfg
        cleanup();
        mockFetch({
            keys: [{name: 'ck', node: 'n', size: 5}],
            keyBlob: makeMockBlob(encodeText('hello')),
        });
        await renderAndWait('root/cfg/cfg1', 1);
        await openDialog('view', 'ck');
        dialog = screen.getByRole('dialog');
        await waitFor(() => expect(queryLoading(within(dialog))).not.toBeInTheDocument());
        expect(within(dialog).queryByRole('button', {name: /reveal secret/i})).not.toBeInTheDocument();
        expect(within(dialog).getByDisplayValue('hello')).toBeInTheDocument();
    });

    test('secret hide button is enabled in view dialog', async () => {
        mockFetch({
            keys: [{name: 'sk', node: 'n', size: 5}],
            keyBlob: makeMockBlob(encodeText('x')),
        });
        await renderAndWait('root/sec/sec1', 1);
        await openDialog('view', 'sk');
        const dialog = screen.getByRole('dialog');
        await waitFor(() => expect(queryLoading(within(dialog))).not.toBeInTheDocument());
        expect(within(dialog).getByRole('button', {name: /hide secret/i})).not.toBeDisabled();
    });

    test.each([
        'root/sec/sec1',
        'root/sec/mysecret',
        'root/sec/a-very-long-secret-name',
        'root/sec/123',
    ])('detects secret kind for path %s', async (path) => {
        mockFetch({
            keys: [{name: 'sk', node: 'n', size: 5}],
            keyBlob: makeMockBlob(encodeText('x')),
        });
        await renderAndWait(path, 1);
        await openDialog('view', 'sk');
        const dialog = screen.getByRole('dialog');
        await waitFor(() => expect(queryLoading(within(dialog))).not.toBeInTheDocument());
        expect(within(dialog).getByText(/Masked again in/)).toBeInTheDocument();
    });

    test('secret edit cancelled reads nothing more than its opening did', async () => {
        let keyContentCalls = 0;
        mockFetch({
            keys: [{name: 'sk', node: 'n', size: 11}],
            methods: {
                GET: (url) => {
                    if (url.includes('/data/key?name=')) keyContentCalls++;
                    return undefined;
                },
            },
        });
        await renderAndWait('root/sec/sec1', 1);
        // Shown, its content read; edited, read once more, for its form.
        const dialog = await openDialog('edit', 'sk', {onViewShown: () => {
            keyContentCalls = 0;
        }});
        await waitFor(() => expect(within(dialog).getByRole('textbox', {name: 'Key content'})).toHaveValue('hello world'));
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: /Cancel/i}));
        });
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(keyContentCalls).toBe(1);
    });

    test('secret with empty content can be revealed', async () => {
        mockFetch({
            keys: [{name: 'sk', node: 'n', size: 0}],
            keyBlob: makeMockBlob(new Uint8Array([])),
        });
        await renderAndWait('root/sec/sec1', 1);
        await openDialog('view', 'sk');
        const dialog = screen.getByRole('dialog');
        await waitFor(() => expect(queryLoading(within(dialog))).not.toBeInTheDocument());
        // Empty content is displayed without crashing
        expect(within(dialog).queryByText(/is masked/i)).not.toBeInTheDocument();
    });
});

describe('KeysSection keyboard', () => {
    test('the arrows walk the keys, Enter shows the one reached', async () => {
        mockFetch({keys: [{name: 'a', node: 'n', size: 1}, {name: 'b', node: 'n', size: 1}, {name: 'c', node: 'n', size: 1}]});
        await renderAndWait('root/sec/s1', 3);
        const row = (name) => screen.getByRole('rowheader', {name}).closest('tr');
        row('a').focus();
        fireEvent.keyDown(row('a'), {key: 'ArrowDown'});
        expect(row('b')).toHaveFocus();
        fireEvent.keyDown(row('b'), {key: 'ArrowDown'});
        expect(row('c')).toHaveFocus();
        fireEvent.keyDown(row('c'), {key: 'ArrowUp'});
        expect(row('b')).toHaveFocus();
        fireEvent.keyDown(row('b'), {key: 'Enter'});
        expect(await screen.findByRole('dialog', {name: 'View key: b'})).toBeInTheDocument();
    });
});

describe('KeysSection, the browser reading its own way', () => {
    test('a file with bytes of its own read from them, a text one loaded in place', async () => {
        mockFetch({keys: []});
        await renderAndWait('root/cfg/cfg1', 0);
        const dialog = await openDialog('create');
        const file = new File(['ignored'], 'app.conf', {type: 'text/plain'});
        // A browser giving a File its arrayBuffer, which jsdom does not.
        file.arrayBuffer = vi.fn(async () => encodeText('port = 80\n').buffer);
        await act(async () => {
            await user.upload(within(dialog).getByTestId('key-file-input'), file);
        });
        await waitFor(() => expect(within(dialog).getByRole('textbox', {name: 'Key content'})).toHaveValue('port = 80\n'));
        expect(file.arrayBuffer).toHaveBeenCalled();
    });

    test('a key answered with no blob of its own: read from its text', async () => {
        mockFetch({keys: [{name: 'k', node: 'n', size: 5}], methods: {
            GET: (url) => (url.includes('/data/key?')
                ? Promise.resolve({ok: true, text: () => Promise.resolve('hello')})
                : undefined),
        }});
        await renderAndWait('root/cfg/cfg1', 1);
        const view = await openDialog('view', 'k');
        expect(await within(view).findByDisplayValue('hello')).toBeInTheDocument();
    });
});

describe('KeysSection certificate', () => {
    test('a sec: its certificate created or renewed from the menu of its keys; written, its keys read again', async () => {
        mockFetch({keys: [{name: 'certificate', node: 'node1', size: 1200}]});
        await renderAndWait('root/sec/tls', 1);
        fireEvent.click(screen.getByRole('button', {name: 'Certificate'}));
        fireEvent.click(screen.getByRole('menuitem', {name: 'Renew'}));
        await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(
            '/api/object/path/root/sec/tls/certificate/renew?force=false', expect.objectContaining({method: 'POST'})));
        // Answered, the keys read again: the one listing them, then once more.
        await waitFor(() => expect(global.fetch.mock.calls.filter(([url]) => url.includes('/data/keys'))).toHaveLength(2));
    });

    test('a cfg: no certificate', async () => {
        mockFetch({keys: [{name: 'key1', node: 'node1', size: 12}]});
        await renderAndWait('root/cfg/cfg1', 1);
        expect(screen.queryByRole('button', {name: 'Certificate'})).toBeNull();
    });
});

describe('KeysSection, a key alone', () => {
    beforeEach(() => {
        localStorage.setItem('authToken', 'valid-token');
    });

    const alone = (object, key, text, props = {}) => {
        mockFetch({keys: [{name: key, node: 'n', size: text.length}], keyBlob: makeMockBlob(encodeText(text))});
        const onKeyClosed = vi.fn();
        render(<KeysSection decodedObjectName={object} openSnackbar={vi.fn()} keyOnly={key} onKeyClosed={onKeyClosed} {...props}/>);
        return onKeyClosed;
    };

    test('its dialog and nothing of the list, which is not read', async () => {
        alone('dev/cfg/oc3', 'conf.yaml', 'its content');
        const dialog = await screen.findByRole('dialog', {name: 'View key: conf.yaml'});
        expect(await within(dialog).findByDisplayValue('its content')).toBeInTheDocument();
        expect(screen.queryByRole('table')).not.toBeInTheDocument();
        expect(global.fetch.mock.calls.filter(([url]) => url.includes('/data/keys'))).toEqual([]);
    });

    test('a secret, asked for by a click, shows as from the list', async () => {
        alone('dev/sec/oc3', 'token', 's3cret');
        const dialog = await screen.findByRole('dialog', {name: 'View key: token'});
        expect(await within(dialog).findByDisplayValue('s3cret')).toBeInTheDocument();
    });

    test('closed, it ends', async () => {
        const onKeyClosed = alone('dev/cfg/oc3', 'conf.yaml', 'its content');
        const dialog = await screen.findByRole('dialog', {name: 'View key: conf.yaml'});
        await within(dialog).findByDisplayValue('its content');
        expect(onKeyClosed).not.toHaveBeenCalled();
        await user.click(within(dialog).getAllByRole('button', {name: 'Close'})[0]);
        await waitFor(() => expect(onKeyClosed).toHaveBeenCalledTimes(1));
    });

    test('edited from there, it goes on in the form, not ended', async () => {
        const onKeyClosed = alone('dev/cfg/oc3', 'conf.yaml', 'its content');
        const dialog = await screen.findByRole('dialog', {name: 'View key: conf.yaml'});
        await within(dialog).findByDisplayValue('its content');
        await user.click(within(dialog).getByRole('button', {name: 'Edit'}));
        expect(await screen.findByRole('dialog', {name: 'Update key'})).toBeInTheDocument();
        expect(onKeyClosed).not.toHaveBeenCalled();
    });

    test('not read, it ends, the reason said', async () => {
        const openSnackbar = vi.fn();
        const onKeyClosed = vi.fn();
        global.fetch = vi.fn(() => Promise.resolve({ok: false, status: 404, text: () => Promise.resolve(''), json: () => Promise.resolve({})}));
        render(<KeysSection decodedObjectName="dev/cfg/oc3" openSnackbar={openSnackbar} keyOnly="gone" onKeyClosed={onKeyClosed}/>);
        await waitFor(() => expect(onKeyClosed).toHaveBeenCalled());
        expect(openSnackbar).toHaveBeenCalled();
    });
});

describe('KeysSection in French', () => {
    afterEach(async () => {
        await i18n.changeLanguage('en');
    });

    test('shows the keys table in French', async () => {
        await i18n.changeLanguage('fr');
        mockFetch({keys: [{name: 'key1', node: 'node1', size: 12}]});
        render(<KeysSection decodedObjectName="root/cfg/cfg1" openSnackbar={openSnackbar}/>);
        expect(await screen.findByText("Clés de l'objet (1)")).toBeInTheDocument();
        expect(screen.getByText('12 octets')).toBeInTheDocument();
        expect(screen.getByRole('checkbox', {name: 'Sélectionner la clé key1'})).toBeInTheDocument();
    });
});

describe('KeysSection, the less common paths', () => {
    test('the keys not read, the daemon\'s words after the reason', async () => {
        global.fetch = vi.fn(() => Promise.resolve({ok: false, status: 500, text: () => Promise.resolve('store offline')}));
        render(<KeysSection decodedObjectName="root/cfg/cfg1" openSnackbar={openSnackbar}/>);
        expect(await screen.findByText(/Failed to fetch keys: 500 - store offline/)).toBeInTheDocument();
    });

    test('the largest key in no round unit: said in bytes', async () => {
        resetMaxKeySize();
        mockFetch({
            keys: [],
            methods: {GET: (url) => (url === '/api/cluster/status?selector=cluster' ? Promise.resolve({
                ok: true,
                json: () => Promise.resolve({daemon: {nodename: 'n1'}, cluster: {node: {n1: {config: {max_key_size: 999}}}}}),
            }) : undefined)},
        });
        await renderAndWait('root/cfg/cfg1', 0);
        const dialog = await openDialog('create');
        expect(await within(dialog).findByText('0 bytes of up to 999 B')).toBeInTheDocument();
        resetMaxKeySize();
    });

    test('a key the daemon gives as a Blob: downloaded as it is', async () => {
        const createObjectURL = vi.fn(() => 'blob:key');
        Object.assign(URL, {createObjectURL, revokeObjectURL: vi.fn()});
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        try {
            const blob = new Blob(['hello']);
            blob.arrayBuffer = () => Promise.resolve(encodeText('hello').buffer);
            mockFetch({keys: [{name: 'app.conf', node: 'n', size: 5}], keyBlob: blob});
            await renderAndWait('root/cfg/cfg1', 1);
            const view = await openDialog('view', 'app.conf');
            await waitFor(() => expect(queryLoading(within(view))).not.toBeInTheDocument());
            await act(async () => {
                await user.click(within(view).getByRole('button', {name: 'Download the key'}));
            });
            expect(createObjectURL).toHaveBeenCalledWith(blob);
            expect(click).toHaveBeenCalled();
        } finally {
            click.mockRestore();
        }
    });

    test('an empty file browsed for: an empty key, typed in place', async () => {
        mockFetch({keys: []});
        await renderAndWait('root/cfg/cfg1', 0);
        const dialog = await openDialog('create');
        fireEvent.change(within(dialog).getByRole('textbox', {name: 'Key content'}), {target: {value: 'typed'}});
        await act(async () => {
            await user.upload(within(dialog).getByTestId('key-file-input'), new File([], 'empty.txt'));
        });
        await waitFor(() => expect(within(dialog).getByRole('textbox', {name: 'Key content'})).toHaveValue(''));
        expect(within(dialog).getByRole('textbox', {name: /Key name/i})).toHaveValue('empty.txt');
        expect(within(dialog).getByText(/^0 bytes/)).toBeInTheDocument();
    });

    /** A file of a name, its reading settled by the test; `size` 0, as a folder on some systems. */
    const pendingFile = (name, size = 4096) => {
        const file = new File(['x'], name);
        Object.defineProperty(file, 'size', {value: size});
        const reading = {};
        file.arrayBuffer = () => new Promise((resolve, reject) => Object.assign(reading, {resolve, reject}));
        return {
            file,
            fail: () => act(async () => reading.reject(new Error('not a file'))),
            read: (text) => act(async () => reading.resolve(encodeText(text).buffer)),
        };
    };
    const dropOn = (dialog, file) => act(async () => {
        fireEvent.drop(dialog.querySelector('[data-drop-zone]'), {dataTransfer: {files: [file]}});
    });
    const contentOf = (dialog) => within(dialog).getByRole('textbox', {name: 'Key content'});

    test.each([4096, 0])('a file not read (a folder, said of %i bytes): why said, the form kept; gone with the next one read', async (size) => {
        mockFetch({keys: []});
        await renderAndWait('root/cfg/cfg1', 0);
        const dialog = await openDialog('create');
        fireEvent.change(contentOf(dialog), {target: {value: 'typed'}});
        const folder = pendingFile('conf.d', size);
        await dropOn(dialog, folder.file);
        await folder.fail();
        expect(within(dialog).getByRole('alert')).toHaveTextContent('The file conf.d could not be read: not a file');
        expect(contentOf(dialog)).toHaveValue('typed');
        expect(within(dialog).getByRole('textbox', {name: /Key name/i})).toHaveValue('');

        const good = pendingFile('app.conf');
        await dropOn(dialog, good.file);
        await good.read('host = db1');
        expect(contentOf(dialog)).toHaveValue('host = db1');
        expect(within(dialog).getByRole('textbox', {name: /Key name/i})).toHaveValue('app.conf');
        expect(within(dialog).queryByRole('alert')).toBeNull();
    });

    test('files read late: only the last one picked counts, none in a form opened again', async () => {
        mockFetch({keys: []});
        await renderAndWait('root/cfg/cfg1', 0);
        const dialog = await openDialog('create');
        const [slow, failing, last] = [pendingFile('slow'), pendingFile('failing'), pendingFile('last')];
        for (const {file} of [slow, failing, last]) await dropOn(dialog, file);
        await last.read('the last');
        await slow.read('too late');
        await failing.fail();
        expect(contentOf(dialog)).toHaveValue('the last');
        expect(within(dialog).queryByRole('alert')).toBeNull();

        const closed = pendingFile('closed');
        await dropOn(dialog, closed.file);
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: 'Cancel'}));
        });
        const again = await openDialog('create');
        await closed.read('of the form before');
        expect(contentOf(again)).toHaveValue('');
        expect(within(again).getByRole('textbox', {name: /Key name/i})).toHaveValue('');
    });

    test('dragged over then away: the zone no longer said; a drop of no file changes nothing', async () => {
        mockFetch({keys: []});
        await renderAndWait('root/cfg/cfg1', 0);
        const dialog = await openDialog('create');
        const zone = dialog.querySelector('[data-drop-zone]');
        fireEvent.dragOver(zone);
        expect(zone).toHaveAttribute('data-drag-over');
        fireEvent.dragLeave(zone);
        expect(zone).not.toHaveAttribute('data-drag-over');
        expect(within(dialog).queryByText('Drop to load the file')).toBeNull();
        fireEvent.change(within(dialog).getByRole('textbox', {name: 'Key content'}), {target: {value: 'kept'}});
        await act(async () => {
            fireEvent.drop(zone, {dataTransfer: {files: []}});
        });
        expect(within(dialog).getByRole('textbox', {name: 'Key content'})).toHaveValue('kept');
        expect(within(dialog).getByRole('textbox', {name: /Key name/i})).toHaveValue('');
    });

    test('browse opens the picker of the files', async () => {
        mockFetch({keys: []});
        await renderAndWait('root/cfg/cfg1', 0);
        const dialog = await openDialog('create');
        const input = within(dialog).getByTestId('key-file-input');
        const click = vi.spyOn(input, 'click');
        fireEvent.click(within(dialog).getByRole('button', {name: 'browse…'}));
        expect(click).toHaveBeenCalled();
    });

    test('sorted by name the other way; by size, keys of the same size by name', async () => {
        mockFetch({keys: [
            {name: 'b', node: 'n', size: 10},
            {name: 'c', node: 'n', size: 10},
            {name: 'a', node: 'n', size: 20},
        ]});
        await renderAndWait('root/cfg/cfg1', 3);
        const names = () => screen.getAllByRole('rowheader').map((h) => h.textContent);
        await act(async () => {
            await user.click(screen.getByRole('button', {name: /^Name/}));
        });
        expect(screen.getByRole('columnheader', {name: /Name/})).toHaveAttribute('aria-sort', 'descending');
        expect(names()).toEqual(['c', 'b', 'a']);
        await act(async () => {
            await user.click(screen.getByRole('button', {name: 'Size'}));
        });
        expect(names()).toEqual(['a', 'c', 'b']);
    });

    test('a key checked, then unchecked: no longer selected', async () => {
        mockFetch({keys: [{name: 'k1', node: 'n', size: 1}, {name: 'k2', node: 'n', size: 1}]});
        await renderAndWait('root/cfg/cfg1', 2);
        const box = screen.getByRole('checkbox', {name: 'Select key k1'});
        await act(async () => {
            await user.click(box);
        });
        expect(box).toBeChecked();
        await act(async () => {
            await user.click(box);
        });
        expect(box).not.toBeChecked();
        expect(screen.getByText('Check keys to select them.')).toBeInTheDocument();
    });

    test('the key not read again when updated: nothing written, the reason said', async () => {
        let readFails = false;
        mockFetch({
            keys: [{name: 'key1', node: 'n1', size: 5}],
            methods: {
                GET: (url) => (url.includes('/data/key?name=') ? Promise.resolve(readFails
                    ? {ok: false, status: 503, text: () => Promise.resolve('')}
                    : {ok: true, headers: new Headers(), blob: () => Promise.resolve(makeMockBlob(encodeText('hello')))}) : undefined),
                PUT: () => Promise.resolve({ok: true, json: () => Promise.resolve({})}),
            },
        });
        await renderAndWait('root/cfg/cfg1', 1);
        const dialog = await openDialog('edit', 'key1');
        const content = within(dialog).getByRole('textbox', {name: 'Key content'});
        await waitFor(() => expect(content).toHaveValue('hello'));
        fireEvent.change(content, {target: {value: 'hello you'}});
        readFails = true;
        await act(async () => {
            await user.click(within(dialog).getByRole('button', {name: 'Update'}));
        });
        await waitFor(() => expect(openSnackbar).toHaveBeenCalledWith(expect.stringMatching(/503/), 'error'));
        expect(global.fetch.mock.calls.filter(([, o]) => o?.method === 'PUT')).toEqual([]);
        expect(screen.getByRole('dialog', {name: /Update Key/i})).toBeInTheDocument();
    });
});

describe('KeysSection, the services reading each key', () => {
    // What the daemon publishes: the resources of each instance and the datastores they use.
    const CONFIGS = {
        'ns1/svc/web': {
            n2: {csum: 'a', resource: {'volume#1': {uses: ['ns1/cfg/conf', 'ns1/vol/web']}}},
            n1: {csum: 'a', resource: {'volume#1': {uses: ['ns1/cfg/conf', 'ns1/vol/web']}, 'app#1': {uses: ['ns1/cfg/conf']}}},
        },
        'ns1/svc/db': {n1: {csum: 'b', resource: {'container#1': {uses: ['ns1/cfg/conf']}}}},
        'ns2/svc/far': {n1: {csum: 'c', resource: {'volume#1': {uses: ['ns1/cfg/conf']}}}},
        'ns1/svc/none': {n1: {csum: 'd', resource: {'volume#1': {uses: ['ns1/cfg/other']}}}},
    };
    // Their lines, evaluated on a node of theirs.
    const LINES = {
        'ns1/svc/web': [
            {keyword: 'volume#1.install', evaluated: ['/etc/nginx/', 'from', './cfg/conf', 'key', 'nginx/*', '/etc/a', 'from', './cfg/conf', 'key', 'gone']},
            {keyword: 'app#1.environment', evaluated: ['PORT', 'from', './cfg/conf', 'key', 'port']},
        ],
        'ns1/svc/db': [{keyword: 'container#1.configs_environment', evaluated: ['DB_PORT=conf/port']}],
    };
    let configReads;

    beforeEach(async () => {
        const {clearKeyUsers} = await import('../../hooks/useKeyUsers.js');
        clearKeyUsers();
        const useEventStore = (await import('../../hooks/useEventStore.js')).default;
        useEventStore.mockImplementation((selector) => selector({instanceConfig: CONFIGS}));
        configReads = [];
        mockFetch({
            keys: [{name: 'port', size: 2}, {name: 'nginx/site.conf', size: 10}, {name: 'unused', size: 1}],
            methods: {
                GET: (url) => {
                    const match = /\/object\/path\/([^/]+)\/svc\/([^/]+)\/config\?(.*)$/.exec(url);
                    if (!match) return undefined;
                    const object = `${match[1]}/svc/${match[2]}`;
                    configReads.push([object, new URLSearchParams(match[3])]);
                    // Another namespace, not readable.
                    if (object === 'ns2/svc/far') return Promise.resolve({ok: false, status: 403, json: () => Promise.resolve({})});
                    return Promise.resolve({ok: true, json: () => Promise.resolve({items: LINES[object] ?? []})});
                },
            },
        });
    });

    afterEach(async () => {
        const useEventStore = (await import('../../hooks/useEventStore.js')).default;
        useEventStore.mockReset();
    });

    const renderKeys = async (path = 'ns1/cfg/conf') => {
        const {MemoryRouter} = await import('react-router-dom');
        render(<MemoryRouter><KeysSection decodedObjectName={path} openSnackbar={openSnackbar}/></MemoryRouter>);
        await screen.findByRole('rowheader', {name: 'port'});
    };
    const usersOf = (key) => within(screen.getByRole('rowheader', {name: key}).closest('tr'));

    test('each key, the services reading it with their resources; a key read by none said so', async () => {
        await renderKeys();
        expect(screen.getByRole('columnheader', {name: 'Used by'})).toBeInTheDocument();
        await waitFor(() => expect(usersOf('port').getByRole('list', {name: 'Services using port'})).toBeInTheDocument());
        const port = usersOf('port').getByRole('list', {name: 'Services using port'});
        expect(within(port).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['ns1/svc/dbcontainer#1', 'ns1/svc/webapp#1']);
        expect(within(port).getByRole('button', {name: 'ns1/svc/web'})).toBeInTheDocument();
        expect(usersOf('nginx/site.conf').getByRole('list').textContent).toBe('ns1/svc/webvolume#1');
        expect(usersOf('unused').getByText('None')).toBeInTheDocument();
    });

    test('the readers only asked, a request each, their resources evaluated on a node saying so', async () => {
        await renderKeys();
        await waitFor(() => expect(configReads).toHaveLength(3));
        const [web] = configReads.filter(([object]) => object === 'ns1/svc/web');
        expect(web[1].get('impersonate')).toBe('n1');
        expect(web[1].get('evaluate')).toBe('true');
        expect(web[1].getAll('kw')).toEqual(expect.arrayContaining(['app#1.*environment', 'volume#1.instal*']));
        expect(configReads.map(([object]) => object)).not.toContain('ns1/svc/none');
    });

    test('a line naming a key not held, and a service whose lines could not be read, said under the keys', async () => {
        await renderKeys();
        expect(await screen.findByText('Lines naming a key not held here, or a pattern matching none of its keys:')).toBeInTheDocument();
        expect(screen.getByText('volume#1 install, key gone')).toBeInTheDocument();
        expect(screen.getByText(/Keys read not known, the configuration not readable/)).toBeInTheDocument();
        expect(screen.getByRole('button', {name: 'ns2/svc/far'})).toBeInTheDocument();
    });

    test('a registry, whose keys no service line reads: no column, nothing asked', async () => {
        await renderKeys('ns1/registry/hub');
        await waitFor(() => expect(queryLoading()).not.toBeInTheDocument());
        expect(screen.queryByRole('columnheader', {name: 'Used by'})).not.toBeInTheDocument();
        expect(configReads).toEqual([]);
    });
});
