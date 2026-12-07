import {render, screen, fireEvent, waitFor, within} from '@testing-library/react';
import '@testing-library/jest-dom';
import {vi, describe, test, expect, beforeEach, afterEach} from 'vitest';
import {SectionWizard} from '../SectionWizard';
import {NETWORK_RULES} from '../../app/network-config';
import KEYWORDS from '../../app/tests/network-keywords.fixture.json';

/*
 * The wizard of a section, through the words of the network wizard: what the daemon
 * may answer short of what it should.
 */
describe('SectionWizard, the answers of the daemon', () => {
    // How the keywords and the write are answered.
    let keywords;
    let write;
    let requests;

    beforeEach(() => {
        requests = [];
        keywords = () => new Response(JSON.stringify({items: KEYWORDS}), {status: 200, headers: {'Content-Type': 'application/json'}});
        write = () => new Response('{}', {status: 200, headers: {'Content-Type': 'application/json'}});
        vi.spyOn(global, 'fetch').mockImplementation(async (url, options = {}) => {
            requests.push({url: decodeURIComponent(String(url)), method: options.method ?? 'GET'});
            if (String(url).endsWith('/config/keywords')) return keywords();
            if (options.method === 'PATCH') return write();
            return new Response('{}', {status: 200, headers: {'Content-Type': 'application/json'}});
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    const renderWizard = () => {
        const onSaved = vi.fn();
        render(<SectionWizard section="network" rules={NETWORK_RULES} prefix="networks.wizard" items={[]} nodes={['n1']}
                              onClose={() => {}} onSaved={onSaved}/>);
        return {onSaved};
    };
    const next = () => fireEvent.click(screen.getByRole('button', {name: 'Next'}));

    test('the keywords not read, the daemon telling no word of why: its status said', async () => {
        keywords = () => new Response('', {status: 500});
        renderWizard();
        expect(await screen.findByRole('alert')).toHaveTextContent('Could not read the keywords of a network: HTTP 500');
        expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    });

    test('the keywords answered without items: no type to choose, nothing to go on with', async () => {
        keywords = () => new Response(JSON.stringify({kind: 'KeywordList'}), {status: 200, headers: {'Content-Type': 'application/json'}});
        renderWizard();
        fireEvent.change(await screen.findByRole('textbox', {name: 'Name'}), {target: {value: 'seg'}});
        expect(screen.queryByRole('radio')).not.toBeInTheDocument();
        expect(screen.getByRole('button', {name: 'Next'})).toBeDisabled();
    });

    test('a single type and no default declared: that type chosen', async () => {
        const only = KEYWORDS.map((k) => (k.option === 'type' ? {...k, default: '', candidates: ['lan']} : k));
        keywords = () => new Response(JSON.stringify({items: only}), {status: 200, headers: {'Content-Type': 'application/json'}});
        renderWizard();
        expect(await screen.findByRole('radio', {name: /^lan/})).toBeChecked();
    });

    test('the modes of a lan ticked and unticked: written in the order the daemon lists them', async () => {
        const {onSaved} = renderWizard();
        fireEvent.change(await screen.findByRole('textbox', {name: 'Name'}), {target: {value: 'seg'}});
        fireEvent.click(screen.getByRole('radio', {name: /^lan/}));
        next();
        fireEvent.change(screen.getByRole('textbox', {name: 'network (required)'}), {target: {value: '192.168.10.0/24'}});
        // The group of the modes, by its checkboxes: it bears no name of its own (see the report).
        const modes = screen.getByRole('checkbox', {name: 'macvlan'}).closest('[role=group]');
        fireEvent.click(within(modes).getByRole('checkbox', {name: 'ipvlan-l2'}));
        fireEvent.click(within(modes).getByRole('checkbox', {name: 'macvlan'}));
        fireEvent.click(within(modes).getByRole('checkbox', {name: 'bridge'}));
        fireEvent.click(within(modes).getByRole('checkbox', {name: 'bridge'}));
        expect(within(modes).getByRole('checkbox', {name: 'bridge'})).not.toBeChecked();
        next();
        expect(screen.getByTestId('network-preview')).toHaveTextContent('modes = macvlan ipvlan-l2');
        fireEvent.click(screen.getByRole('button', {name: 'Add the network'}));
        await waitFor(() => expect(onSaved).toHaveBeenCalledWith('seg'));
        expect(requests.find((r) => r.method === 'PATCH').url).toMatch(/set=network#seg\.modes=macvlan[+ ]ipvlan-l2/);
    });

    test('the write refused, the daemon telling no word of why: its status said, the wizard kept open', async () => {
        write = () => new Response('', {status: 500});
        const {onSaved} = renderWizard();
        fireEvent.change(await screen.findByRole('textbox', {name: 'Name'}), {target: {value: 'seg'}});
        next();
        fireEvent.change(screen.getByRole('textbox', {name: 'network (required)'}), {target: {value: '10.40.0.0/16'}});
        next();
        fireEvent.click(screen.getByRole('button', {name: 'Add the network'}));
        expect(await screen.findByText('Not added: HTTP 500')).toBeInTheDocument();
        expect(onSaved).not.toHaveBeenCalled();
        expect(screen.getByRole('button', {name: 'Add the network'})).toBeEnabled();
    });
});
