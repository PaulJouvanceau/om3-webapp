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

describe('SectionConfig writes and their failures', () => {
    // What each request is answered, by the start of its address (and its method).
    let answers;
    let patches;

    beforeEach(() => {
        patches = [];
        answers = {
            stored: () => new Response(FILE, {status: 200}),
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
            if (u.startsWith('/api/cluster/config/file?redact-secrets=false')) return answers.stored();
            if (u.startsWith('/api/cluster/config/file')) return new Response(FILE, {status: 200});
            if (u.startsWith('/api/network')) return answers.list();
            if (u.startsWith('/api/node')) return answers.nodes();
            return new Response('not found', {status: 404});
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    const renderSection = (props = {}) => render(
        <SectionConfig section="network" name="backend3" prefix="networks.panel" listUrl="/api/network"
                       renderWizard={() => <div>wizard open</div>} {...props}/>,
    );
    const openEditor = async () => {
        fireEvent.click(await screen.findByRole('button', {name: 'Edit the configuration of the network backend3'}));
        return screen.findByRole('textbox', {name: 'Configuration of the network backend3'});
    };

    test('the section as stored not read: the edit not opened, the reason said', async () => {
        answers.stored = () => json(500, {title: 'Internal', detail: 'file locked'});
        renderSection();
        fireEvent.click(await screen.findByRole('button', {name: 'Edit the configuration of the network backend3'}));
        expect(await screen.findByText(/^Could not read the network: .*file locked/)).toBeInTheDocument();
        expect(screen.queryByRole('textbox')).toBeNull();
    });

    test('the sections not read for the wizard: the wizard not opened, the reason said', async () => {
        answers.list = () => Promise.reject(new Error('connection reset'));
        renderSection();
        fireEvent.click(await screen.findByRole('button', {name: 'Modify the network backend3 in the wizard'}));
        expect(await screen.findByText('Could not read the network: connection reset')).toBeInTheDocument();
        expect(screen.queryByText('wizard open')).toBeNull();
    });

    test('an edit refused by the daemon: its reason said, the draft kept to fix', async () => {
        answers.patch = () => json(400, {title: 'Bad Request', detail: 'network: invalid CIDR'});
        renderSection();
        const editor = await openEditor();
        fireEvent.change(editor, {target: {value: 'type = routed_bridge\nnetwork = 10.100.0.0/99'}});
        fireEvent.click(screen.getByRole('button', {name: 'Save'}));
        expect(await screen.findByText(/^Failed to update config: .*network: invalid CIDR/)).toBeInTheDocument();
        expect(patches).toHaveLength(1);
        expect(screen.getByRole('textbox', {name: 'Configuration of the network backend3'})).toHaveValue('type = routed_bridge\nnetwork = 10.100.0.0/99');
        expect(screen.getByRole('button', {name: 'Save'})).toBeEnabled();
    });

    test('an edit not sent, the daemon not reached: the failure said, the draft kept', async () => {
        answers.patch = () => Promise.reject(new Error('Failed to fetch'));
        renderSection();
        const editor = await openEditor();
        fireEvent.change(editor, {target: {value: 'type = routed_bridge\nnetwork = 10.100.0.0/21'}});
        fireEvent.click(screen.getByRole('button', {name: 'Save'}));
        expect(await screen.findByText('Failed to update config: Failed to fetch')).toBeInTheDocument();
        expect(screen.getByRole('textbox', {name: 'Configuration of the network backend3'})).toHaveValue('type = routed_bridge\nnetwork = 10.100.0.0/21');
    });

    test('an edit cancelled: the section shown again as stored, its error gone, nothing written', async () => {
        answers.patch = () => Promise.reject(new Error('Failed to fetch'));
        renderSection();
        const editor = await openEditor();
        fireEvent.change(editor, {target: {value: 'type = routed_bridge'}});
        fireEvent.click(screen.getByRole('button', {name: 'Save'}));
        await screen.findByText('Failed to update config: Failed to fetch');
        fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
        expect(screen.queryByRole('textbox')).toBeNull();
        expect(screen.queryByText(/Failed to update config/)).toBeNull();
        expect(screen.getByLabelText('Configuration of the network backend3')).toHaveTextContent('network = 10.100.0.0/22');
    });

    test('a delete not sent, the daemon not reached: said in the dialog, left open, not deleted', async () => {
        answers.patch = () => Promise.reject(new Error('Failed to fetch'));
        const onDeleted = vi.fn();
        renderSection({onDeleted});
        fireEvent.click(await screen.findByRole('button', {name: 'Delete the network'}));
        const dialog = await screen.findByRole('dialog');
        fireEvent.click(within(dialog).getByRole('button', {name: 'Delete the network'}));
        expect(await within(dialog).findByText('Not deleted: Failed to fetch')).toBeInTheDocument();
        await waitFor(() => expect(within(dialog).getByRole('button', {name: 'Delete the network'})).toBeEnabled());
        expect(patches[0]).toContain('delete=network%23backend3');
        expect(onDeleted).not.toHaveBeenCalled();
    });
});
