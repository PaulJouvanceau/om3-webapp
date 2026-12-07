import React from 'react';
import {fireEvent, render, screen, within} from '@testing-library/react';
import {describe, expect, test, vi} from 'vitest';
import {axe} from 'vitest-axe';
import AiToolsDialog from '../AiToolsDialog.jsx';
import {AiAgentError} from '../../services/ai-agent.js';

const tools = [
    {
        name: 'stop_instance', title: 'Stop instance', summary: 'Stop the instance of one object on one node.',
        description: 'Stop the instance of one object on one node.\nThe other nodes keep theirs.',
        arguments: {path: 'the exact object path', node: 'the exact node name'}, readOnly: false, needsConfirmation: true,
    },
    {name: 'get_node_status', title: 'Get node status', summary: 'Read the status of one node.', readOnly: true, needsConfirmation: false},
    {name: 'get_cluster_status', title: 'Get cluster status snapshot', summary: 'Read a snapshot of the cluster.', readOnly: true, needsConfirmation: false},
    {name: 'freeze_object', title: 'Freeze object', summary: 'Freeze an object.', readOnly: false, needsConfirmation: false},
];

describe('what the assistant can do', () => {
    test('lists the tools by what they do, sorted, and filters them', async () => {
        const client = {listTools: vi.fn().mockResolvedValue(tools)};
        render(<AiToolsDialog open client={client} onClose={vi.fn()}/>);
        const dialog = screen.getByRole('dialog', {name: 'What the assistant can do'});
        await within(dialog).findByText('4 tools');
        const group = (name) => within(dialog).getByRole('region', {name});
        expect(within(group('Read')).getAllByRole('listitem').map((item) => item.querySelector('code').textContent)).toEqual(['get_cluster_status', 'get_node_status']);
        expect(within(group('Act, after your confirmation')).getByText('Stop instance')).toBeInTheDocument();
        expect(within(group('Act')).getByText('Freeze object')).toBeInTheDocument();
        // A tool with more to tell unfolds in place: the rest of its
        // description and its arguments, several at once; the others do not.
        const stop = within(dialog).getByText('stop_instance').closest('details');
        expect(stop).not.toHaveAttribute('open');
        fireEvent.click(within(stop).getByText('Stop instance'));
        expect(stop).toHaveAttribute('open');
        expect(within(stop).getByText('The other nodes keep theirs.')).toBeInTheDocument();
        expect(within(stop).getAllByRole('term').map((term) => term.textContent)).toEqual(['node', 'path']);
        expect(within(stop).getByText('the exact node name')).toBeInTheDocument();
        expect(within(dialog).getByText('freeze_object').closest('details')).toBeNull();
        expect((await axe(dialog)).violations).toHaveLength(0);
        fireEvent.change(within(dialog).getByRole('searchbox', {name: 'Filter the tools'}), {target: {value: 'NODE status'}});
        expect(within(dialog).getByText('1 tool')).toBeInTheDocument();
        expect(within(dialog).queryByRole('region', {name: 'Act'})).toBeNull();
        expect(within(group('Read')).getByText('Get node status')).toBeInTheDocument();
    });

    test('says when the agent could not read its tools', async () => {
        const client = {listTools: vi.fn().mockRejectedValue(new AiAgentError('tools_unavailable', 'x', 502))};
        render(<AiToolsDialog open client={client} onClose={vi.fn()}/>);
        expect(await screen.findByText('The agent could not read its tools. Try again later.')).toBeInTheDocument();
    });

    test('reads nothing while closed, and stops reading once closed', async () => {
        const client = {listTools: vi.fn(() => new Promise(() => {}))};
        const {rerender} = render(<AiToolsDialog open={false} client={client} onClose={vi.fn()}/>);
        expect(client.listTools).not.toHaveBeenCalled();
        rerender(<AiToolsDialog open client={client} onClose={vi.fn()}/>);
        const {signal} = client.listTools.mock.calls[0][0];
        rerender(<AiToolsDialog open={false} client={client} onClose={vi.fn()}/>);
        expect(signal.aborted).toBe(true);
    });

    test('says when the tools could not be read for another reason', async () => {
        const client = {listTools: vi.fn().mockRejectedValue(new Error('network down'))};
        render(<AiToolsDialog open client={client} onClose={vi.fn()}/>);
        expect(await screen.findByText('The tools could not be read.')).toBeInTheDocument();
    });

    test('a read stopped for another client says nothing of it: the tools of the new one listed', async () => {
        const stopped = {listTools: vi.fn(({signal}) => new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), {name: 'AbortError'})));
        }))};
        const next = {listTools: vi.fn().mockResolvedValue([tools[1]])};
        const {rerender} = render(<AiToolsDialog open client={stopped} onClose={vi.fn()}/>);
        rerender(<AiToolsDialog open client={next} onClose={vi.fn()}/>);
        expect(await screen.findByText('1 tool')).toBeInTheDocument();
        expect(screen.queryByText('The tools could not be read.')).toBeNull();
    });

    test('a tool of no summary: its whole description when unfolded', async () => {
        const client = {listTools: vi.fn().mockResolvedValue([
            {name: 'ping', title: 'Ping', description: 'Ping a node.', readOnly: true, needsConfirmation: false},
        ])};
        render(<AiToolsDialog open client={client} onClose={vi.fn()}/>);
        const ping = (await screen.findByText('ping')).closest('details');
        expect(within(ping).getByText('Ping a node.')).toBeInTheDocument();
    });
});
