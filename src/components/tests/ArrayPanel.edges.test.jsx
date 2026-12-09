import {render, screen} from '@testing-library/react';
import '@testing-library/jest-dom';
import {vi, describe, test, expect, beforeEach, afterEach} from 'vitest';
import {MemoryRouter} from 'react-router-dom';
import {ArrayOverview} from '../ArrayPanel';

vi.mock('../../app/CrossLink', () => ({
    CrossLink: ({children}) => <button>{children}</button>,
}));

describe('ArrayOverview, what the daemon leaves out', () => {
    // How the list of the arrays and the cluster configuration are answered.
    let list;
    let config;

    beforeEach(() => {
        list = () => new Response(JSON.stringify({kind: 'ArrayList', items: [{name: 'bare'}]}), {status: 200});
        config = '[array#bare]\n';
        vi.spyOn(global, 'fetch').mockImplementation(async (url) => {
            const u = String(url);
            if (u === '/api/array') return list();
            if (u.startsWith('/api/cluster/config/file?redact-secrets=')) return new Response(config, {status: 200});
            return new Response('not found', {status: 404});
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    test('an array of no type, no address, no user told: a dash for each', async () => {
        render(<ArrayOverview name="bare"/>, {wrapper: MemoryRouter});
        const facts = await screen.findAllByRole('definition');
        // Its type, where it is defined (a section, none of an object), its address, its user.
        expect(facts.slice(0, 4).map((d) => d.textContent)).toEqual(['–', 'cluster configuration', '–', '–']);
    });

    test('a list answered without its items: no such array', async () => {
        list = () => new Response(JSON.stringify({kind: 'ArrayList'}), {status: 200});
        render(<ArrayOverview name="bare"/>, {wrapper: MemoryRouter});
        expect(await screen.findByText('No array bare.')).toBeInTheDocument();
    });

    test('nothing read: why said', async () => {
        list = () => new Response('down', {status: 500});
        render(<ArrayOverview name="bare"/>, {wrapper: MemoryRouter});
        expect(await screen.findByText(/^Could not read the arrays: /)).toBeInTheDocument();
    });
});
