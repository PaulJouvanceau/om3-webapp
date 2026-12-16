import React from 'react';
import {act, render, screen, waitFor, fireEvent, within} from '@testing-library/react';
import '@testing-library/jest-dom';
import {vi, describe, test, expect, beforeEach, afterEach} from 'vitest';
import Pools from '../Pools';
import {reloadHiddenColumns} from '../../ui/components/column-choice';
import i18n from '../../i18n';
import {URL_POOL} from '../../config/apiPath.js';
import {MemoryRouter, Route, Routes, useLocation, useNavigate} from 'react-router-dom';

// The panel of a pool, on its own tested elsewhere: here, which pool it is given.
vi.mock('../RecordPanels', () => ({
    PoolDetailPanel: ({name, onDeleted, onClose}) => (name ? (
        <div data-testid="pool-panel">{name}<button onClick={() => onDeleted(name)}>deleted</button>
            <button onClick={onClose}>close panel</button></div>
    ) : null),
}));
// The wizard, on its own tested elsewhere: here, saving the pool it was given a name for.
vi.mock('../PoolWizard', () => ({
    PoolWizard: ({onSaved, onClose, nodes}) => (
        <div role="dialog" aria-label="New pool" data-nodes={nodes.join(' ')}>
            <button onClick={() => onSaved('fast')}>save fast</button>
            <button onClick={onClose}>cancel</button>
        </div>
    ),
}));
const mockReadNodes = vi.hoisted(() => ({fails: false}));
vi.mock('../SectionConfig', () => ({
    readNodes: async () => {
        if (mockReadNodes.fails) throw new Error('down');
        return ['n1', 'n2'];
    },
}));
// The grants of the user: root adds a pool.
const mockGrants = vi.hoisted(() => ({value: {}}));
vi.mock('../../hooks/useGrants', () => ({useGrants: () => mockGrants.value}));

// The changes the views read again on, counted here: a test makes them go up.
const mockLive = vi.hoisted(() => ({counts: {pool: 0, cluster: 0, poll: {}}, listeners: new Set()}));
const bump = (change) => act(() => {
    change(mockLive.counts);
    mockLive.listeners.forEach((listener) => listener());
});
vi.mock('../../hooks/useLiveChanges', async (importOriginal) => {
    const {useSyncExternalStore} = await import('react');
    const subscribe = (listener) => {
        mockLive.listeners.add(listener);
        return () => mockLive.listeners.delete(listener);
    };
    const use = (read) => useSyncExternalStore(subscribe, () => read(mockLive.counts));
    return {
        ...(await importOriginal()),
        usePoolChanges: () => use((c) => c.pool),
        useClusterConfigChanges: () => use((c) => c.cluster),
        usePollTicks: (ms) => use((c) => c.poll[ms] ?? 0),
    };
});

// ── Mocks ──────────────────────────────────────────────────────────────
// The daemon read through the shared client: answered as the tests give it (mockGet,
// {data} or a rejection), an answer fetch would give.
const {mockGet} = vi.hoisted(() => ({mockGet: vi.fn()}));
vi.mock('../../services/auth-fetch.js', () => ({
    authFetch: (url) => mockGet(url).then((res) => ({ok: res.status === undefined, status: res.status ?? 200, json: async () => res.data})),
}));

// Mock localStorage
const mockLocalStorage = {
    getItem: vi.fn(),
    setItem: vi.fn(),
    removeItem: vi.fn(),
};
Object.defineProperty(window, 'localStorage', {
    value: mockLocalStorage,
});

// Sample pool data
const mockPools = [
    {name: 'pool1', type: 'zfs', volume_count: 5, used: 50, size: 100, head: 'node1'},
    {name: 'pool2', type: 'lvm', volume_count: 3, used: 0, size: 200, head: 'node2'},
    {name: 'pool3', type: 'ext4', volume_count: 10, used: 75, size: 100, head: 'node3'},
];

const sortButton = (name) => screen.getByRole('button', {name});
const header = (name) => screen.getByRole('columnheader', {name});

/** The cells saying N/A, whatever element holds the words. */
const naCells = () => screen.getAllByRole('cell').filter((cell) => cell.textContent === 'N/A');

describe('Pools Component', () => {
    beforeEach(() => {
        mockLive.counts = {pool: 0, cluster: 0, poll: {}};
        vi.clearAllMocks();
        mockLocalStorage.getItem.mockReturnValue('mock-token');
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    test('a row opens the panel of its pool', async () => {
        mockGet.mockResolvedValue({data: {items: [{name: 'tank', type: 'zpool', size: 100, used: 10, volume_count: 1, head: '/dev/tank'}]}});
        render(<Pools/>, {wrapper: MemoryRouter});
        fireEvent.click(await screen.findByText('tank', {selector: 'td'}));
        expect(screen.getByTestId('pool-panel')).toHaveTextContent('tank');
    });

    test('the panel of a pool closed: gone, the list left', async () => {
        mockGet.mockResolvedValue({data: {items: [{name: 'tank', type: 'zpool', size: 100, used: 10, volume_count: 1, head: '/dev/tank'}]}});
        render(<Pools/>, {wrapper: MemoryRouter});
        fireEvent.click(await screen.findByText('tank', {selector: 'td'}));
        fireEvent.click(screen.getByRole('button', {name: 'close panel'}));
        expect(screen.queryByTestId('pool-panel')).toBeNull();
        expect(screen.getByText('tank', {selector: 'td'})).toBeInTheDocument();
    });

    test('the wizard of a new pool cancelled: closed, nothing read again', async () => {
        mockGrants.value = {root: null};
        try {
            mockGet.mockResolvedValue({data: {items: []}});
            render(<Pools/>, {wrapper: MemoryRouter});
            fireEvent.click(await screen.findByRole('button', {name: 'Add pool'}));
            const wizard = await screen.findByRole('dialog', {name: 'New pool'});
            const reads = mockGet.mock.calls.length;
            fireEvent.click(within(wizard).getByRole('button', {name: 'cancel'}));
            expect(screen.queryByRole('dialog', {name: 'New pool'})).toBeNull();
            expect(mockGet.mock.calls.length).toBe(reads);
        } finally {
            mockGrants.value = {};
        }
    });

    test('the daemon refusing the list: the failure said, the error logged with its status', async () => {
        const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
        });
        mockGet.mockResolvedValueOnce({status: 503});
        render(<Pools/>, {wrapper: MemoryRouter});
        expect(await screen.findByText('Failed to load pools. Please try again.')).toBeInTheDocument();
        expect(consoleErrorSpy).toHaveBeenCalledWith('Error retrieving pools', expect.objectContaining({message: 'HTTP 503'}));
    });

    test('a pool of no name listed after a named one: first by name, from A', async () => {
        mockGet.mockResolvedValueOnce({data: {items: [
            {name: 'pool2', type: 'lvm', volume_count: 3, used: 0, size: 200, head: 'node2'},
            {name: null, type: 'zfs', volume_count: 5, used: 50, size: 100, head: 'node1'},
        ]}});
        render(<Pools/>, {wrapper: MemoryRouter});
        await screen.findByText('pool2');
        const rows = screen.getAllByRole('row').slice(1);
        expect(within(rows[0]).getByText('zfs')).toBeInTheDocument();
        expect(within(rows[1]).getByText('pool2')).toBeInTheDocument();
    });

    test('root adds a pool from a wizard, given the nodes: the list read until it has it, its panel then opened', async () => {
        const tank = {name: 'tank', type: 'zpool', size: 100, used: 10, volume_count: 1, head: '/dev/tank'};
        mockGet.mockResolvedValue({data: {items: [tank]}});
        const {unmount} = render(<Pools/>, {wrapper: MemoryRouter});
        await screen.findByText('tank', {selector: 'td'});
        expect(screen.queryByRole('button', {name: 'Add pool'})).toBeNull();
        unmount();

        mockGrants.value = {root: null};
        mockGet
            .mockResolvedValueOnce({data: {items: [tank]}})
            // Written, not applied yet: read again until it is.
            .mockResolvedValueOnce({data: {items: [tank]}})
            .mockResolvedValue({data: {items: [tank, {name: 'fast', type: 'directory', size: 50, used: 0, volume_count: 0, head: '/srv'}]}});
        render(<Pools/>, {wrapper: MemoryRouter});
        fireEvent.click(await screen.findByRole('button', {name: 'Add pool'}));
        const wizard = await screen.findByRole('dialog', {name: 'New pool'});
        expect(wizard).toHaveAttribute('data-nodes', 'n1 n2');
        fireEvent.click(within(wizard).getByRole('button', {name: 'save fast'}));
        await waitFor(() => expect(screen.getByTestId('pool-panel')).toHaveTextContent('fast'), {timeout: 3000});
        mockGrants.value = {};
    });

    test('the nodes not read: the wizard opened all the same, no node to ask a per-node key of', async () => {
        mockGrants.value = {root: null};
        mockReadNodes.fails = true;
        try {
            mockGet.mockResolvedValue({data: {items: []}});
            render(<Pools/>, {wrapper: MemoryRouter});
            fireEvent.click(await screen.findByRole('button', {name: 'Add pool'}));
            expect(await screen.findByRole('dialog', {name: 'New pool'})).toHaveAttribute('data-nodes', '');
        } finally {
            mockReadNodes.fails = false;
            mockGrants.value = {};
        }
    });

    test('added, the list not read again: no panel opened, the failure logged, the rows kept', async () => {
        const tank = {name: 'tank', type: 'zpool', size: 100, used: 10, volume_count: 1, head: '/dev/tank'};
        mockGrants.value = {root: null};
        const logger = (await import('../../utils/logger')).default;
        const logged = vi.spyOn(logger, 'error').mockImplementation(() => {});
        try {
            mockGet.mockResolvedValueOnce({data: {items: [tank]}}).mockRejectedValue(new Error('down'));
            render(<Pools/>, {wrapper: MemoryRouter});
            fireEvent.click(await screen.findByRole('button', {name: 'Add pool'}));
            fireEvent.click(within(await screen.findByRole('dialog', {name: 'New pool'})).getByRole('button', {name: 'save fast'}));
            await waitFor(() => expect(logged).toHaveBeenCalledWith('Error retrieving pools', expect.objectContaining({message: 'down'})));
            expect(screen.queryByRole('dialog', {name: 'New pool'})).toBeNull();
            expect(screen.queryByTestId('pool-panel')).toBeNull();
            expect(screen.getByText('tank', {selector: 'td'})).toBeInTheDocument();
        } finally {
            mockGrants.value = {};
        }
    });

    test('deleted from its panel: the panel closed, the list read until it is gone', async () => {
        const tank = {name: 'tank', type: 'zpool', size: 100, used: 10, volume_count: 1, head: '/dev/tank'};
        const fast = {name: 'fast', type: 'directory', size: 50, used: 0, volume_count: 0, head: '/srv'};
        mockGet.mockResolvedValue({data: {items: [tank, fast]}});
        render(<Pools/>, {wrapper: MemoryRouter});
        fireEvent.click(await screen.findByText('fast', {selector: 'td'}));
        mockGet.mockResolvedValue({data: {items: [tank]}});
        fireEvent.click(within(screen.getByTestId('pool-panel')).getByRole('button', {name: 'deleted'}));
        expect(screen.queryByTestId('pool-panel')).toBeNull();
        await waitFor(() => expect(screen.queryByText('fast', {selector: 'td'})).toBeNull());
        expect(screen.getByText('tank', {selector: 'td'})).toBeInTheDocument();
    });

    test('deleted, a read failing meanwhile: not taken for gone, read again until it is', async () => {
        const tank = {name: 'tank', type: 'zpool', size: 100, used: 10, volume_count: 1, head: '/dev/tank'};
        const fast = {name: 'fast', type: 'directory', size: 50, used: 0, volume_count: 0, head: '/srv'};
        const logger = (await import('../../utils/logger')).default;
        const logged = vi.spyOn(logger, 'error').mockImplementation(() => {});
        mockGet.mockResolvedValue({data: {items: [tank, fast]}});
        render(<Pools/>, {wrapper: MemoryRouter});
        fireEvent.click(await screen.findByText('fast', {selector: 'td'}));
        const before = mockGet.mock.calls.length;
        mockGet.mockRejectedValueOnce(new Error('down')).mockResolvedValue({data: {items: [tank]}});
        fireEvent.click(within(screen.getByTestId('pool-panel')).getByRole('button', {name: 'deleted'}));
        await waitFor(() => expect(logged).toHaveBeenCalledWith('Error retrieving pools', expect.objectContaining({message: 'down'})));
        await waitFor(() => expect(screen.queryByText('fast', {selector: 'td'})).toBeNull(), {timeout: 3000});
        expect(mockGet.mock.calls.length - before).toBeGreaterThanOrEqual(2);
        logged.mockRestore();
    });

    test('the page left before the pool added is listed: read no more, the URL of the page shown left alone', async () => {
        const tank = {name: 'tank', type: 'zpool', size: 100, used: 10, volume_count: 1, head: '/dev/tank'};
        const fast = {name: 'fast', type: 'directory', size: 50, used: 0, volume_count: 0, head: '/srv'};
        mockGrants.value = {root: null};
        mockGet
            .mockResolvedValueOnce({data: {items: [tank]}})
            // Written, not applied yet.
            .mockResolvedValueOnce({data: {items: [tank]}})
            .mockResolvedValue({data: {items: [tank, fast]}});
        let navigate;
        let location;
        const Spy = () => {
            navigate = useNavigate();
            location = useLocation();
            return null;
        };
        render(
            <MemoryRouter initialEntries={['/storage/pools']}>
                <Spy/>
                <Routes>
                    <Route path="/storage/pools" element={<Pools/>}/>
                    <Route path="/objects" element={<div>objects</div>}/>
                </Routes>
            </MemoryRouter>
        );
        fireEvent.click(await screen.findByRole('button', {name: 'Add pool'}));
        fireEvent.click(within(await screen.findByRole('dialog', {name: 'New pool'})).getByRole('button', {name: 'save fast'}));
        await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));
        act(() => navigate('/objects?kind=svc'));
        await screen.findByText('objects');
        const reads = mockGet.mock.calls.length;
        // Past the wait the list read again had.
        await act(() => new Promise((resolve) => setTimeout(resolve, 1500)));
        expect(location.pathname + location.search).toBe('/objects?kind=svc');
        expect(mockGet).toHaveBeenCalledTimes(reads);
        mockGrants.value = {};
    });

    test('the object defining one, linked; one of a section of the cluster configuration, none', async () => {
        mockGet.mockResolvedValue({data: {items: [{...mockPools[0], path: 'system/pool/pool1'}, mockPools[1]]}});
        render(<Pools/>, {wrapper: MemoryRouter});
        const link = await screen.findByRole('button', {name: 'system/pool/pool1'});
        expect(link.closest('tr')).toHaveTextContent('pool1');
        const other = screen.getAllByRole('row').find((r) => r !== link.closest('tr') && within(r).queryAllByRole('cell').length > 1);
        // After the box selecting an object, none of a section.
        expect(within(other).getAllByRole('cell')[2]).toHaveTextContent(/^–$/);
        expect(within(other).getAllByRole('cell')[2].querySelector('span')).toHaveAttribute('title', 'A section of the cluster configuration');
    });

    test('a pool an object defines, a row of the object: selected, acted on as on the Objects page; opened, the object', async () => {
        mockGet.mockResolvedValue({data: {items: [{...mockPools[0], path: 'system/pool/pool1'}, mockPools[1]]}});
        const Where = () => <output data-testid="where">{decodeURIComponent(useLocation().search)}</output>;
        render(<MemoryRouter initialEntries={['/pools']}><Pools/><Where/></MemoryRouter>);
        const link = await screen.findByRole('button', {name: 'system/pool/pool1'});
        const objectRow = link.closest('tr');
        const sectionRow = screen.getByText('pool2').closest('tr');
        // A box for the object alone; how to select said.
        expect(within(sectionRow).queryByRole('checkbox')).toBeNull();
        expect(screen.getByText('Select objects to act on them')).toBeInTheDocument();
        fireEvent.click(within(objectRow).getByRole('checkbox', {name: 'Select object system/pool/pool1'}));
        expect(screen.getByText('1 selected')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', {name: 'Actions'}));
        const enabled = screen.getAllByRole('menuitem').filter((i) => !i.disabled).map((i) => i.textContent);
        expect(enabled.some((text) => /Delete/.test(text))).toBe(true);
        expect(enabled.some((text) => /Purge/.test(text))).toBe(true);
        expect(enabled.some((text) => /^Start/.test(text))).toBe(false);
        fireEvent.keyDown(document.activeElement, {key: 'Escape'});
        // The box ticked, the row not opened; the row clicked, its object.
        expect(screen.getByTestId('where')).not.toHaveTextContent('peek=');
        fireEvent.click(within(objectRow).getAllByRole('cell')[1]);
        expect(screen.getByTestId('where')).toHaveTextContent('peek=object:system/pool/pool1');
        // A pool of a section, its own panel.
        fireEvent.click(within(sectionRow).getAllByRole('cell')[1]);
        expect(screen.getByTestId('where')).toHaveTextContent('sel=pool2');
    });

    test('root: a pool of a section has its box too, selected without its panel opened, the menu deleting it', async () => {
        mockGrants.value = {root: null};
        try {
            mockGet.mockResolvedValue({data: {items: [{...mockPools[0], path: 'system/pool/pool1'}, mockPools[1]]}});
            render(<MemoryRouter initialEntries={['/pools']}><Pools/></MemoryRouter>);
            await screen.findByRole('button', {name: 'system/pool/pool1'});
            const sectionRow = screen.getByText('pool2').closest('tr');
            fireEvent.click(within(sectionRow).getByRole('checkbox', {name: 'Select pool2'}));
            expect(screen.queryByTestId('pool-panel')).toBeNull();
            expect(screen.getByText('1 selected')).toBeInTheDocument();
            fireEvent.click(screen.getByRole('button', {name: 'Actions'}));
            expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Delete']);
        } finally {
            mockGrants.value = {};
        }
    });

    test('renders table headers correctly', async () => {
        mockGet.mockResolvedValueOnce({data: {items: []}});

        render(<Pools/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            const headers = screen.getAllByRole('columnheader').map((h) => h.textContent.replace(/[▲▼]/g, '').trim());
            expect(headers).toEqual(['Name', 'Object', 'Type', 'Volume count', 'Usage', 'Head']);
        });
        // Default sort: name ascending, the other columns unsorted
        expect(header('Name')).toHaveAttribute('aria-sort', 'ascending');
        expect(header('Type')).toHaveAttribute('aria-sort', 'none');
        expect(screen.getByRole('table', {name: 'Pools'})).toBeInTheDocument();
    });

    test('speaks French to a French browser', async () => {
        mockGet.mockRejectedValueOnce(new Error('Network error'));
        await i18n.changeLanguage('fr');
        try {
            render(<Pools/>, {wrapper: MemoryRouter});
            expect(await screen.findByText('Échec du chargement des pools. Veuillez réessayer.')).toBeInTheDocument();
            expect(screen.getByRole('button', {name: 'Réessayer'})).toBeInTheDocument();
        } finally {
            await i18n.changeLanguage('en');
        }
    });

    test('displays pool data correctly when API call succeeds', async () => {
        mockGet.mockResolvedValueOnce({data: {items: mockPools}});

        render(<Pools/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('pool1')).toBeInTheDocument();
            expect(screen.getByText('zfs')).toBeInTheDocument();
            expect(screen.getByText('5')).toBeInTheDocument();
            expect(screen.getByText('50.0%')).toBeInTheDocument();
            expect(screen.getByText('node1')).toBeInTheDocument();

            expect(screen.getByText('pool2')).toBeInTheDocument();
            expect(screen.getByText('lvm')).toBeInTheDocument();
            expect(screen.getByText('3')).toBeInTheDocument();
            expect(screen.getByText('0.0%')).toBeInTheDocument();
            expect(screen.getByText('node2')).toBeInTheDocument();

            expect(screen.getByText('pool3')).toBeInTheDocument();
            expect(screen.getByText('ext4')).toBeInTheDocument();
            expect(screen.getByText('10')).toBeInTheDocument();
            expect(screen.getByText('75.0%')).toBeInTheDocument();
            expect(screen.getByText('node3')).toBeInTheDocument();
        });

        expect(mockGet).toHaveBeenCalledWith(URL_POOL);
    });

    test('handles API error gracefully', async () => {
        const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
        });
        mockGet.mockRejectedValueOnce(new Error('API Error'));

        render(<Pools/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(consoleErrorSpy).toHaveBeenCalledWith('Error retrieving pools', expect.any(Error));
            expect(screen.queryByText('pool1')).not.toBeInTheDocument();
            expect(screen.queryByText('pool2')).not.toBeInTheDocument();

            const alert = screen.getByRole('alert');
            expect(alert).toHaveClass('text-state-down');
            expect(within(alert).getByText('Failed to load pools. Please try again.')).toBeInTheDocument();
            expect(within(alert).getByRole('button', {name: /retry/i})).toBeInTheDocument();
        });

        consoleErrorSpy.mockRestore();
    });

    test('does not update state when component is unmounted during API error', async () => {
        const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
        });
        mockGet.mockImplementationOnce(
            () =>
                new Promise((_, reject) => {
                    setTimeout(() => reject(new Error('API Error')), 100);
                })
        );

        const {unmount} = render(<Pools/>, {wrapper: MemoryRouter});
        unmount();

        await new Promise((resolve) => setTimeout(resolve, 150));

        expect(consoleErrorSpy).toHaveBeenCalledWith('Error retrieving pools', expect.any(Error));
        expect(screen.queryByText('Failed to load pools. Please try again.')).not.toBeInTheDocument();

        consoleErrorSpy.mockRestore();
    });

    test('displays N/A for usage when used is negative', async () => {
        const poolsWithNegativeUsed = [
            {name: 'pool4', type: 'zfs', volume_count: 2, used: -10, size: 100, head: 'node4'},
        ];
        mockGet.mockResolvedValueOnce({data: {items: poolsWithNegativeUsed}});

        render(<Pools/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('pool4')).toBeInTheDocument();
        });

        // N/A in the slot of the value, an empty track in the place of the bar.
        expect(naCells()).toHaveLength(1);
        expect(within(naCells()[0]).queryByRole('progressbar')).not.toBeInTheDocument();
    });

    test('handles pools with missing properties', async () => {
        const poolsWithMissingProps = [
            {name: null, type: undefined, volume_count: null, used: undefined, size: null, head: undefined},
        ];
        mockGet.mockResolvedValueOnce({data: {items: poolsWithMissingProps}});

        render(<Pools/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(naCells().length).toBe(5);
        });
    });

    test('handles API response with null items', async () => {
        mockGet.mockResolvedValueOnce({data: {items: null}});

        render(<Pools/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('No pools available.')).toBeInTheDocument();
        });
    });

    test('reads the list from the daemon, the token of the session added by the shared client', async () => {
        mockGet.mockResolvedValueOnce({data: {items: []}});

        render(<Pools/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(mockGet).toHaveBeenCalledWith(URL_POOL);
        });
    });

    test('displays "No pools available." when API returns an empty list', async () => {
        mockGet.mockResolvedValueOnce({data: {items: []}});

        render(<Pools/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('No pools available.')).toBeInTheDocument();
        });
    });

    test('displays error and allows retry on failure', async () => {
        mockGet.mockRejectedValueOnce(new Error('API Error'));

        render(<Pools/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('Failed to load pools. Please try again.')).toBeInTheDocument();
            expect(screen.getByRole('button', {name: /retry/i})).toBeInTheDocument();
        });

        // Second call succeeds
        mockGet.mockResolvedValueOnce({data: {items: mockPools}});

        const retryButton = screen.getByRole('button', {name: /retry/i});
        fireEvent.click(retryButton);

        await waitFor(() => {
            expect(screen.getByText('pool1')).toBeInTheDocument();
            expect(screen.getByText('pool2')).toBeInTheDocument();
            expect(screen.getByText('pool3')).toBeInTheDocument();
            expect(screen.queryByText('Failed to load pools. Please try again.')).not.toBeInTheDocument();
        });

        expect(mockGet).toHaveBeenCalledTimes(2);
    });

    test('handles retry with missing auth token', async () => {
        mockGet.mockRejectedValueOnce(new Error('API Error'));

        render(<Pools/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('Failed to load pools. Please try again.')).toBeInTheDocument();
        });

        mockLocalStorage.getItem.mockReturnValue(null);
        mockGet.mockRejectedValueOnce(new Error('No Token'));

        const retryButton = screen.getByRole('button', {name: /retry/i});
        fireEvent.click(retryButton);

        await waitFor(() => {
            expect(screen.getByRole('status')).toHaveTextContent('Loading pools');
        });

        await waitFor(() => {
            expect(screen.getByText('Failed to load pools. Please try again.')).toBeInTheDocument();
        });

        expect(mockGet).toHaveBeenCalledWith(URL_POOL);
        expect(mockGet).toHaveBeenCalledTimes(2);
    });

    test('sorts table by different columns', async () => {
        mockGet.mockResolvedValueOnce({data: {items: mockPools}});

        render(<Pools/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('pool1')).toBeInTheDocument();
        });

        const getRows = () => screen.getAllByRole('row', {name: /pool[1-3]/});

        // initial name asc
        await waitFor(() => {
            const rows = getRows();
            expect(within(rows[0]).getByText('pool1')).toBeInTheDocument();
            expect(within(rows[1]).getByText('pool2')).toBeInTheDocument();
            expect(within(rows[2]).getByText('pool3')).toBeInTheDocument();
            expect(header('Name')).toHaveAttribute('aria-sort', 'ascending');
        });

        // name desc
        fireEvent.click(sortButton('Name'));
        await waitFor(() => {
            const rows = getRows();
            expect(within(rows[0]).getByText('pool3')).toBeInTheDocument();
            expect(within(rows[1]).getByText('pool2')).toBeInTheDocument();
            expect(within(rows[2]).getByText('pool1')).toBeInTheDocument();
            expect(header('Name')).toHaveAttribute('aria-sort', 'descending');
        });

        fireEvent.click(sortButton('Name'));
        await waitFor(() => {
            const rows = getRows();
            expect(within(rows[0]).getByText('pool1')).toBeInTheDocument();
            expect(within(rows[1]).getByText('pool2')).toBeInTheDocument();
            expect(within(rows[2]).getByText('pool3')).toBeInTheDocument();
            expect(header('Name')).toHaveAttribute('aria-sort', 'ascending');
        });

        // type asc
        fireEvent.click(sortButton('Type'));
        await waitFor(() => {
            const rows = getRows();
            expect(within(rows[0]).getByText('pool3')).toBeInTheDocument(); // ext4
            expect(within(rows[1]).getByText('pool2')).toBeInTheDocument(); // lvm
            expect(within(rows[2]).getByText('pool1')).toBeInTheDocument(); // zfs
            expect(header('Type')).toHaveAttribute('aria-sort', 'ascending');
        });

        // type desc
        fireEvent.click(sortButton('Type'));
        await waitFor(() => {
            const rows = getRows();
            expect(within(rows[0]).getByText('pool1')).toBeInTheDocument(); // zfs
            expect(header('Type')).toHaveAttribute('aria-sort', 'descending');
        });

        // volume_count asc
        fireEvent.click(sortButton('Volume count'));
        await waitFor(() => {
            const rows = getRows();
            expect(within(rows[0]).getByText('pool2')).toBeInTheDocument(); // 3
            expect(within(rows[1]).getByText('pool1')).toBeInTheDocument(); // 5
            expect(within(rows[2]).getByText('pool3')).toBeInTheDocument(); // 10
            expect(header('Volume count')).toHaveAttribute('aria-sort', 'ascending');
        });

        // volume_count desc
        fireEvent.click(sortButton('Volume count'));
        await waitFor(() => {
            const rows = getRows();
            expect(within(rows[0]).getByText('pool3')).toBeInTheDocument(); // 10
            expect(header('Volume count')).toHaveAttribute('aria-sort', 'descending');
        });

        // usage asc
        fireEvent.click(sortButton('Usage'));
        await waitFor(() => {
            const rows = getRows();
            expect(within(rows[0]).getByText('pool2')).toBeInTheDocument(); // 0.0%
            expect(within(rows[1]).getByText('pool1')).toBeInTheDocument(); // 50.0%
            expect(within(rows[2]).getByText('pool3')).toBeInTheDocument(); // 75.0%
            expect(header('Usage')).toHaveAttribute('aria-sort', 'ascending');
        });

        // usage desc
        fireEvent.click(sortButton('Usage'));
        await waitFor(() => {
            const rows = getRows();
            expect(within(rows[0]).getByText('pool3')).toBeInTheDocument(); // 75.0%
            expect(header('Usage')).toHaveAttribute('aria-sort', 'descending');
        });

        // head asc
        fireEvent.click(sortButton('Head'));
        await waitFor(() => {
            const rows = getRows();
            expect(within(rows[0]).getByText('pool1')).toBeInTheDocument(); // node1
            expect(within(rows[1]).getByText('pool2')).toBeInTheDocument(); // node2
            expect(within(rows[2]).getByText('pool3')).toBeInTheDocument(); // node3
            expect(header('Head')).toHaveAttribute('aria-sort', 'ascending');
        });

        // head desc
        fireEvent.click(sortButton('Head'));
        await waitFor(() => {
            const rows = getRows();
            expect(within(rows[0]).getByText('pool3')).toBeInTheDocument(); // node3
            expect(header('Head')).toHaveAttribute('aria-sort', 'descending');
        });
    });

    test('handles usage calculation with zero size', async () => {
        const poolsWithZeroSize = [
            {name: 'pool5', type: 'zfs', volume_count: 2, used: 10, size: 0, head: 'node5'},
        ];
        mockGet.mockResolvedValueOnce({data: {items: poolsWithZeroSize}});

        render(<Pools/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('pool5')).toBeInTheDocument();
            expect(naCells()).toHaveLength(1);
        });
    });

    test('renders Alert component with correct properties on API error', async () => {
        mockGet.mockRejectedValueOnce(new Error('API Error'));

        render(<Pools/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            const alert = screen.getByRole('alert');
            expect(alert).toHaveClass('text-state-down');
            expect(within(alert).getByText('Failed to load pools. Please try again.')).toBeInTheDocument();

            const retryButton = within(alert).getByRole('button', {name: /retry/i});
            expect(retryButton).toHaveAttribute('type', 'button');
            expect(retryButton).toHaveClass('h-7');
        });

        // Retry fails again
        mockGet.mockRejectedValueOnce(new Error('Retry Failed'));
        const retryButton = screen.getByRole('button', {name: /retry/i});
        fireEvent.click(retryButton);

        await waitFor(() => {
            expect(screen.getByRole('status')).toHaveTextContent('Loading pools');
        });

        await waitFor(() => {
            expect(screen.getByText('Failed to load pools. Please try again.')).toBeInTheDocument();
            expect(screen.getByRole('button', {name: /retry/i})).toBeInTheDocument();
        });

        expect(mockGet).toHaveBeenCalledTimes(2);
    });

    test('covers sort fallback for missing name/type/head', async () => {
        const poolsWithMissingStrings = [
            {name: null, type: 'zfs', volume_count: 5, used: 50, size: 100, head: 'node1'},
            {name: 'pool2', type: null, volume_count: 3, used: 0, size: 200, head: null},
            {name: 'pool3', type: 'ext4', volume_count: 10, used: 75, size: 100, head: 'node3'},
        ];
        mockGet.mockResolvedValueOnce({data: {items: poolsWithMissingStrings}});

        render(<Pools/>, {wrapper: MemoryRouter});
        await waitFor(() => expect(screen.getByText('pool2')).toBeInTheDocument());

        // Initial state: sort by name asc (null first, then pool2, pool3)
        let rows = screen.getAllByRole('row', {name: /pool|N\/A/});
        expect(within(rows[0]).getByText('N/A')).toBeInTheDocument();
        expect(within(rows[1]).getByText('pool2')).toBeInTheDocument();
        expect(within(rows[2]).getByText('pool3')).toBeInTheDocument();

        // Click Name to sort desc: order becomes pool3, pool2, N/A
        fireEvent.click(sortButton('Name'));
        await waitFor(() => {
            rows = screen.getAllByRole('row', {name: /pool|N\/A/});
            expect(within(rows[0]).getByText('pool3')).toBeInTheDocument();
            expect(within(rows[1]).getByText('pool2')).toBeInTheDocument();
            expect(within(rows[2]).getByText('N/A')).toBeInTheDocument();
        });

        // Click Name again to sort asc: back to N/A, pool2, pool3
        fireEvent.click(sortButton('Name'));
        await waitFor(() => {
            rows = screen.getAllByRole('row', {name: /pool|N\/A/});
            expect(within(rows[0]).getByText('N/A')).toBeInTheDocument();
            expect(within(rows[1]).getByText('pool2')).toBeInTheDocument();
            expect(within(rows[2]).getByText('pool3')).toBeInTheDocument();
        });

        // Sort by type asc: null type first ('' < 'ext4' < 'zfs')
        fireEvent.click(sortButton('Type'));
        await waitFor(() => {
            rows = screen.getAllByRole('row', {name: /pool|N\/A/});
            expect(within(rows[0]).getByText('pool2')).toBeInTheDocument(); // null type
            expect(within(rows[1]).getByText('pool3')).toBeInTheDocument(); // ext4
            expect(within(rows[2]).getByText('N/A')).toBeInTheDocument(); // zfs (row with name null)
        });

        // Sort by head asc: null head first ('' < 'node1' < 'node3')
        fireEvent.click(sortButton('Head'));
        await waitFor(() => {
            rows = screen.getAllByRole('row', {name: /pool|N\/A/});
            expect(within(rows[0]).getByText('pool2')).toBeInTheDocument(); // null head
            expect(within(rows[1]).getByText('N/A')).toBeInTheDocument(); // node1 (row with name null)
            expect(within(rows[2]).getByText('pool3')).toBeInTheDocument(); // node3
        });
    });

    test('covers sort fallback for missing volume_count', async () => {
        const poolsWithMissingVolume = [
            {name: 'pool1', type: 'zfs', volume_count: 5, used: 50, size: 100, head: 'node1'},
            {name: 'pool2', type: 'lvm', volume_count: null, used: 0, size: 200, head: 'node2'},
            {name: 'pool3', type: 'ext4', volume_count: 10, used: 75, size: 100, head: 'node3'},
        ];
        mockGet.mockResolvedValueOnce({data: {items: poolsWithMissingVolume}});

        render(<Pools/>, {wrapper: MemoryRouter});
        await waitFor(() => expect(screen.getByText('pool1')).toBeInTheDocument());

        fireEvent.click(sortButton('Volume count'));
        await waitFor(() => {
            const rows = screen.getAllByRole('row', {name: /pool[1-3]/});
            // null volume_count treated as 0, so order: pool2 (0), pool1 (5), pool3 (10)
            expect(within(rows[0]).getByText('pool2')).toBeInTheDocument();
            expect(within(rows[1]).getByText('pool1')).toBeInTheDocument();
            expect(within(rows[2]).getByText('pool3')).toBeInTheDocument();
        });
    });

    test('covers usage sort with zero size (false branch)', async () => {
        const poolsWithZeroSize = [
            {name: 'pool1', type: 'zfs', volume_count: 5, used: 50, size: 100, head: 'node1'},
            {name: 'pool2', type: 'lvm', volume_count: 3, used: 0, size: 0, head: 'node2'}, // size = 0
            {name: 'pool3', type: 'ext4', volume_count: 10, used: 75, size: 100, head: 'node3'},
        ];
        mockGet.mockResolvedValueOnce({data: {items: poolsWithZeroSize}});

        render(<Pools/>, {wrapper: MemoryRouter});
        await waitFor(() => expect(screen.getByText('pool1')).toBeInTheDocument());

        fireEvent.click(sortButton('Usage'));
        await waitFor(() => {
            const rows = screen.getAllByRole('row', {name: /pool[1-3]/});
            // pool2 (size=0) treated as 0% (false branch of the ternary)
            expect(within(rows[0]).getByText('pool2')).toBeInTheDocument();
            expect(within(rows[1]).getByText('pool1')).toBeInTheDocument();
            expect(within(rows[2]).getByText('pool3')).toBeInTheDocument();
        });
    });

    test('covers retry success with non-array items', async () => {
        mockGet.mockRejectedValueOnce(new Error('API Error'));

        render(<Pools/>, {wrapper: MemoryRouter});
        await waitFor(() => expect(screen.getByText('Failed to load pools. Please try again.')).toBeInTheDocument());

        // Retry succeeds but items is null
        mockGet.mockResolvedValueOnce({data: {items: null}});

        const retryButton = screen.getByRole('button', {name: /retry/i});
        fireEvent.click(retryButton);

        await waitFor(() => {
            expect(screen.getByText('No pools available.')).toBeInTheDocument();
        });
    });

    test('shows a usage bar beside the percentage, coloured by thresholds', async () => {
        const pools = [
            {name: 'low', type: 'zfs', volume_count: 1, used: 50, size: 100, head: 'n1'},
            {name: 'mid', type: 'zfs', volume_count: 1, used: 60, size: 100, head: 'n1'},
            {name: 'high', type: 'zfs', volume_count: 1, used: 90, size: 100, head: 'n1'},
            {name: 'over', type: 'zfs', volume_count: 1, used: 120, size: 100, head: 'n1'},
            {name: 'none', type: 'zfs', volume_count: 1, used: 10, size: 0, head: 'n1'},
        ];
        mockGet.mockResolvedValueOnce({data: {items: pools}});

        render(<Pools/>, {wrapper: MemoryRouter});
        await waitFor(() => expect(screen.getByText('low')).toBeInTheDocument());

        const bar = (name) => within(screen.getByRole('row', {name: new RegExp(`^${name} `)})).queryByRole('progressbar');
        const fill = (name) => bar(name).firstElementChild;
        expect(bar('low')).toHaveAccessibleName('Usage of low');
        expect(bar('low')).toHaveAttribute('aria-valuenow', '50');
        expect(bar('low')).toHaveAttribute('data-state', 'up');
        expect(fill('low')).toHaveClass('bg-state-up');
        expect(fill('low')).toHaveStyle({width: '50%'});
        expect(bar('mid')).toHaveAttribute('data-state', 'warn');
        expect(fill('mid')).toHaveClass('bg-state-warn');
        expect(bar('high')).toHaveAttribute('data-state', 'down');
        expect(fill('high')).toHaveClass('bg-state-down');
        expect(fill('over')).toHaveStyle({width: '100%'});
        expect(bar('none')).toBeNull();

        const overRow = screen.getByRole('row', {name: /^over /});
    });
});

describe('Pools read again', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockLive.counts = {pool: 0, cluster: 0, poll: {}};
        mockLocalStorage.getItem.mockReturnValue('mock-token');
    });

    test('as the pools change: no spinner, the sort and the panel kept; a failure keeping the list, no error', async () => {
        mockGet.mockResolvedValue({data: {items: mockPools}});
        render(<Pools/>, {wrapper: MemoryRouter});
        fireEvent.click(await screen.findByText('pool2', {selector: 'td'}));
        fireEvent.click(sortButton('Name'));
        expect(header('Name')).toHaveAttribute('aria-sort', 'descending');

        mockGet.mockResolvedValue({data: {items: [...mockPools, {name: 'pool4', type: 'zfs', volume_count: 1, used: 1, size: 10, head: 'node4'}]}});
        await bump((c) => { c.pool += 1; });
        expect(screen.queryByText('Loading pools')).toBeNull();
        await screen.findByText('pool4', {selector: 'td'});
        expect(mockGet).toHaveBeenCalledTimes(2);
        expect(header('Name')).toHaveAttribute('aria-sort', 'descending');
        expect(screen.getAllByRole('row').slice(1).map((r) => r.cells[0].textContent)).toEqual(['pool4', 'pool3', 'pool2', 'pool1']);
        expect(screen.getByTestId('pool-panel')).toHaveTextContent('pool2');

        mockGet.mockRejectedValue(new Error('down'));
        await bump((c) => { c.pool += 1; });
        await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(3));
        expect(screen.getByText('pool4', {selector: 'td'})).toBeInTheDocument();
        expect(screen.queryByText('Failed to load pools. Please try again.')).toBeNull();
    });
});

describe('Pools, the columns chosen', () => {
    // The browser's storage, kept here: the columns chosen written and read back.
    let kept;
    const headers = () => screen.getAllByRole('columnheader').map((h) => h.textContent.replace(/[▲▼]/g, '').trim());
    const rows = () => screen.getAllByRole('row').slice(1).map((r) => [...r.cells].map((c) => c.textContent));
    const columns = () => screen.getByRole('group', {name: 'Columns'});
    const box = (name) => within(columns()).getByRole('checkbox', {name});

    beforeEach(() => {
        vi.clearAllMocks();
        mockLive.counts = {pool: 0, cluster: 0, poll: {}};
        mockGrants.value = {};
        kept = {};
        mockLocalStorage.getItem.mockImplementation((key) => kept[key] ?? null);
        mockLocalStorage.setItem.mockImplementation((key, value) => {
            kept[key] = value;
        });
        mockLocalStorage.removeItem.mockImplementation((key) => {
            delete kept[key];
        });
        reloadHiddenColumns();
        mockGet.mockResolvedValue({data: {items: mockPools}});
    });

    afterEach(() => {
        kept = {};
        reloadHiddenColumns();
    });

    test('every column at first, each ticked; the name not to untick', async () => {
        render(<Pools/>, {wrapper: MemoryRouter});
        await screen.findByText('pool1');
        expect(headers()).toEqual(['Name', 'Object', 'Type', 'Volume count', 'Usage', 'Head']);
        expect(within(columns()).getAllByRole('checkbox').map((c) => [c.closest('label').textContent, c.checked, c.disabled]))
            .toEqual([['Name', true, true], ['Object', true, false], ['Type', true, false], ['Volume count', true, false], ['Usage', true, false], ['Head', true, false]]);
        expect(document.querySelector('[data-column-picker] summary')).toHaveTextContent('Columns (6/6)');
    });

    test('one unticked, gone, its cells with it; kept in the browser, read back; shown all again', async () => {
        const {unmount} = render(<Pools/>, {wrapper: MemoryRouter});
        await screen.findByText('pool1');
        fireEvent.click(box('Usage'));
        fireEvent.click(box('Type'));
        expect(headers()).toEqual(['Name', 'Object', 'Volume count', 'Head']);
        expect(rows()[0]).toEqual(['pool1', '–', '5', 'node1']);
        expect(document.querySelector('[data-column-picker] summary')).toHaveTextContent('Columns (4/6)');
        expect(JSON.parse(kept['om3.columns'])).toEqual({pools: ['usage', 'type']});
        unmount();
        reloadHiddenColumns();
        render(<Pools/>, {wrapper: MemoryRouter});
        await screen.findByText('pool1');
        expect(headers()).toEqual(['Name', 'Object', 'Volume count', 'Head']);
        fireEvent.click(within(columns()).getByRole('button', {name: 'Reset to default columns'}));
        expect(headers()).toEqual(['Name', 'Object', 'Type', 'Volume count', 'Usage', 'Head']);
        expect(kept['om3.columns']).toBeUndefined();
    });

    test('no pool: the empty row across the columns shown', async () => {
        kept['om3.columns'] = JSON.stringify({pools: ['head']});
        reloadHiddenColumns();
        mockGet.mockResolvedValue({data: {items: []}});
        render(<Pools/>, {wrapper: MemoryRouter});
        const empty = await screen.findByText('No pools available.');
        expect(empty.closest('td')).toHaveAttribute('colspan', '5');
    });

    test('the column sorted on hidden: sorted on the name again', async () => {
        render(<Pools/>, {wrapper: MemoryRouter});
        await screen.findByText('pool1');
        fireEvent.click(sortButton('Volume count'));
        fireEvent.click(sortButton('Volume count'));
        expect(rows().map((r) => r[0])).toEqual(['pool3', 'pool1', 'pool2']);
        fireEvent.click(box('Volume count'));
        expect(rows().map((r) => r[0])).toEqual(['pool1', 'pool2', 'pool3']);
        expect(header('Name')).toHaveAttribute('aria-sort', 'ascending');
    });
});
