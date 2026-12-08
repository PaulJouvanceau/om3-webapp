import {render, screen, fireEvent, waitFor, within} from '@testing-library/react';
import {vi, describe, test, expect, beforeEach, afterEach} from 'vitest';
import {SectionConfig} from '../SectionConfig';

const mockGrants = vi.hoisted(() => ({value: {root: null}}));
vi.mock('../../hooks/useGrants', () => ({useGrants: () => mockGrants.value}));
vi.mock('../ConfigText', () => ({
    ConfigText: ({text, label}) => <pre aria-label={label}>{text}</pre>,
}));

const FILE = `[network#backend3]
type = routed_bridge
network = 10.100.0.0/22
`;

const json = (status, body) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});

describe('SectionConfig, the daemon answering short', () => {
    // What each request is answered, by the start of its address (and its method).
    let answers;
    let patches;

    beforeEach(() => {
        patches = [];
        answers = {
            file: () => new Response(FILE, {status: 200}),
            patch: () => new Response(null, {status: 200}),
            list: () => json(200, {items: []}),
            nodes: () => json(200, {items: [{meta: {node: 'n1'}}]}),
        };
        vi.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
            const u = String(url);
            if (init?.method === 'PATCH') {
                patches.push(u);
                return answers.patch();
            }
            if (u.startsWith('/api/cluster/config/file')) return answers.file();
            if (u.startsWith('/api/network')) return answers.list();
            if (u.startsWith('/api/node')) return answers.nodes();
            return new Response('not found', {status: 404});
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    /** The wizard as the panels render it, what it is given shown, its close and save at hand. */
    const wizard = ({items, nodes, edit, onClose, onSaved}) => (
        <div role="dialog" aria-label="wizard" data-items={items.length} data-nodes={nodes.join(' ')} data-type={edit.values.type}>
            <button onClick={onClose}>close wizard</button>
            <button onClick={onSaved}>save wizard</button>
        </div>
    );
    const renderSection = (props = {}) => render(
        <SectionConfig section="network" name="backend3" prefix="networks.panel" listUrl="/api/network"
                       renderWizard={wizard} {...props}/>,
    );

    test('the section never read: why said, in place of it', async () => {
        answers.file = () => json(500, {detail: 'file locked'});
        renderSection();
        expect(await screen.findByRole('alert')).toHaveTextContent(/^Could not read the network: .*file locked/);
        expect(screen.queryByLabelText('Configuration of the network backend3')).toBeNull();
    });

    test('the wizard, the sections and the nodes answered without items: opened with none, closed and saved', async () => {
        answers.list = () => json(200, {kind: 'NetworkList'});
        answers.nodes = () => json(200, {kind: 'NodeList'});
        renderSection();
        fireEvent.click(await screen.findByRole('button', {name: 'Modify the network backend3 in the wizard'}));
        const open = await screen.findByRole('dialog', {name: 'wizard'});
        expect(open).toHaveAttribute('data-items', '0');
        expect(open).toHaveAttribute('data-nodes', '');
        expect(open).toHaveAttribute('data-type', 'routed_bridge');
        fireEvent.click(within(open).getByRole('button', {name: 'close wizard'}));
        expect(screen.queryByRole('dialog', {name: 'wizard'})).toBeNull();
        fireEvent.click(screen.getByRole('button', {name: 'Modify the network backend3 in the wizard'}));
        fireEvent.click(within(await screen.findByRole('dialog', {name: 'wizard'})).getByRole('button', {name: 'save wizard'}));
        await waitFor(() => expect(screen.queryByRole('dialog', {name: 'wizard'})).toBeNull());
    });

    test('an edit refused with no word of why: its status said', async () => {
        answers.patch = () => new Response('', {status: 500});
        renderSection();
        fireEvent.click(await screen.findByRole('button', {name: 'Edit the configuration of the network backend3'}));
        const editor = await screen.findByRole('textbox', {name: 'Configuration of the network backend3'});
        fireEvent.change(editor, {target: {value: 'type = routed_bridge\nnetwork = 10.100.0.0/21'}});
        fireEvent.click(screen.getByRole('button', {name: 'Save'}));
        expect(await screen.findByText('Failed to update config: HTTP 500')).toBeInTheDocument();
    });

    describe('deleted', () => {
        const ask = async () => {
            fireEvent.click(await screen.findByRole('button', {name: 'Delete the network'}));
            return screen.findByRole('dialog', {name: 'Delete the network backend3?'});
        };

        test('no count of what it hands out asked for: none said in use', async () => {
            renderSection();
            const dialog = await ask();
            expect(within(dialog).queryByText(/in use/)).toBeNull();
        });

        test('a count told of nothing: none said in use', async () => {
            const inUse = vi.fn(async () => undefined);
            renderSection({inUse});
            const dialog = await ask();
            await waitFor(() => expect(inUse).toHaveBeenCalledWith('backend3'));
            expect(within(dialog).queryByText(/in use/)).toBeNull();
        });

        test('refused with no word of why: its status said in the dialog', async () => {
            answers.patch = () => new Response('', {status: 500});
            renderSection();
            const dialog = await ask();
            fireEvent.click(within(dialog).getByRole('button', {name: 'Delete the network'}));
            expect(await within(dialog).findByText('Not deleted: HTTP 500')).toBeInTheDocument();
        });

        test('cancelled, or closed by Escape: nothing written', async () => {
            renderSection();
            fireEvent.click(within(await ask()).getByRole('button', {name: 'Cancel'}));
            expect(screen.queryByRole('dialog')).toBeNull();
            fireEvent.keyDown(await ask(), {key: 'Escape'});
            expect(screen.queryByRole('dialog')).toBeNull();
            expect(patches).toEqual([]);
        });
    });
});
