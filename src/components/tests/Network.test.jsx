import React from 'react';
import {render, screen, waitFor, fireEvent, within} from '@testing-library/react';
import '@testing-library/jest-dom';
import {MemoryRouter, useLocation} from 'react-router-dom';
import {vi, describe, test, expect, beforeEach, afterEach} from 'vitest';
import Network from '../Network';
import {reloadHiddenColumns} from '../../ui/components/column-choice';
import i18n from '../../i18n';
import {URL_NETWORK} from '../../config/apiPath.js';

// The daemon read through the shared client: answered as the tests give it (mockGet,
// {data} or a rejection), an answer fetch would give.
const {mockGet} = vi.hoisted(() => ({mockGet: vi.fn()}));
vi.mock('../../services/auth-fetch.js', () => ({
    authFetch: (url) => mockGet(url).then((res) => ({ok: res.ok ?? true, status: res.status ?? 200, json: async () => res.data})),
}));

// The panel of a network, on its own tested elsewhere: here, which network it is given.
vi.mock('../RecordPanels', () => ({
    NetworkDetailPanel: ({name, onClose, onDeleted}) => (name ? (
        <div data-testid="network-panel">{name}<button onClick={onClose}>close</button>
            <button onClick={() => onDeleted(name)}>deleted</button></div>
    ) : null),
}));

// The grants of the user: root adds a network.
const mockGrants = vi.hoisted(() => ({value: {}}));
vi.mock('../../hooks/useGrants', () => ({useGrants: () => mockGrants.value}));

// The wizard, on its own tested elsewhere: here, saving the network it was given a name for.
vi.mock('../NetworkWizard', () => ({
    NetworkWizard: ({onSaved, onClose}) => (
        <div role="dialog" aria-label="New network">
            <button onClick={() => onSaved('backend')}>save backend</button>
            <button onClick={onClose}>cancel</button>
        </div>
    ),
}));

// Mock useNavigate from react-router-dom
const mockNavigate = vi.fn();
vi.mock('react-router-dom', async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        useNavigate: () => mockNavigate,
    };
});

// Mock localStorage
const mockLocalStorage = {
    getItem: vi.fn(),
    setItem: vi.fn(),
    removeItem: vi.fn(),
};
Object.defineProperty(window, 'localStorage', {
    value: mockLocalStorage,
});

// Sample network data for testing
const mockNetworks = [
    {name: 'lo', type: 'loopback', network: '127.0.0.0/8', size: 100, used: 50, free: 50},
    {name: 'default', type: 'bridge', network: '192.168.1.0/24', size: 200, used: 100, free: 100},
    {name: 'test', type: 'overlay', network: '10.0.0.0/24', size: 100, used: 90, free: 10},
    {name: 'mid', type: 'bridge', network: '172.16.0.0/16', size: 100, used: 60, free: 40},
];

// The usage bar is a progressbar named after its network, carrying data-state; its fill is its child.
const usageBar = (row) => within(row).queryByRole('progressbar');

describe('Network Component', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockLocalStorage.getItem.mockReturnValue('mock-token');
        mockGrants.value = {};
    });

    test('a network deleted: its panel closed, the list read until it no longer has it', async () => {
        mockGet
            .mockResolvedValueOnce({data: {items: mockNetworks}})
            .mockResolvedValueOnce({data: {items: mockNetworks}})
            .mockResolvedValue({data: {items: mockNetworks.filter((n) => n.name !== 'mid')}});
        render(<Network/>, {wrapper: MemoryRouter});
        fireEvent.click(await screen.findByText('mid'));
        fireEvent.click(within(screen.getByTestId('network-panel')).getByRole('button', {name: 'deleted'}));
        expect(screen.queryByTestId('network-panel')).toBeNull();
        await waitFor(() => expect(screen.queryByText('mid')).toBeNull(), {timeout: 3000});
        expect(mockGet).toHaveBeenCalledTimes(3);
    });

    test('root adds a network from a wizard: the list read until it has it, its panel then opened', async () => {
        mockGet.mockResolvedValueOnce({data: {items: mockNetworks}});
        const {unmount} = render(<Network/>, {wrapper: MemoryRouter});
        // Not root: no button.
        await waitFor(() => expect(screen.getByText('lo')).toBeInTheDocument());
        expect(screen.queryByRole('button', {name: 'Add network'})).toBeNull();
        unmount();

        mockGrants.value = {root: null};
        mockGet
            .mockResolvedValueOnce({data: {items: mockNetworks}})
            // Written, not applied yet: read again until it is.
            .mockResolvedValueOnce({data: {items: mockNetworks}})
            .mockResolvedValue({data: {items: [...mockNetworks, {name: 'backend', type: 'routed_bridge', network: '10.40.0.0/16', size: 0, used: 0}]}});
        render(<Network/>, {wrapper: MemoryRouter});
        fireEvent.click(await screen.findByRole('button', {name: 'Add network'}));
        fireEvent.click(within(screen.getByRole('dialog', {name: 'New network'})).getByRole('button', {name: 'save backend'}));
        expect(screen.queryByRole('dialog', {name: 'New network'})).toBeNull();
        await waitFor(() => expect(screen.getByTestId('network-panel')).toHaveTextContent('backend'), {timeout: 3000});
        expect(screen.getByRole('row', {name: /backend/})).toHaveTextContent('10.40.0.0/16');
        expect(mockGet).toHaveBeenCalledTimes(4);
    });

    test('the object defining one, linked; one of a section of the cluster configuration, none', async () => {
        mockGet.mockResolvedValue({data: {items: [{...mockNetworks[1], path: 'system/network/default'}, mockNetworks[0]]}});
        render(<Network/>, {wrapper: MemoryRouter});
        const link = await screen.findByRole('button', {name: 'system/network/default'});
        expect(link.closest('tr')).toHaveTextContent('default');
        const other = screen.getAllByRole('row').find((r) => r !== link.closest('tr') && within(r).queryAllByRole('cell').length > 1);
        // After the box selecting an object, none of a section.
        expect(within(other).getAllByRole('cell')[2]).toHaveTextContent(/^–$/);
        expect(within(other).getAllByRole('cell')[2].querySelector('span')).toHaveAttribute('title', 'A section of the cluster configuration');
    });

    test('root: a network of a section has its box too, the menu deleting it', async () => {
        mockGrants.value = {root: null};
        try {
            mockGet.mockResolvedValue({data: {items: [{...mockNetworks[1], path: 'system/network/default'}, mockNetworks[0]]}});
            render(<MemoryRouter initialEntries={['/network']}><Network/></MemoryRouter>);
            await screen.findByRole('button', {name: 'system/network/default'});
            const sectionRow = screen.getByText('lo').closest('tr');
            fireEvent.click(within(sectionRow).getByRole('checkbox', {name: 'Select lo'}));
            expect(screen.getByText('1 selected')).toBeInTheDocument();
            fireEvent.click(screen.getByRole('button', {name: 'Actions'}));
            expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Delete']);
        } finally {
            mockGrants.value = {};
        }
    });

    test('a network an object defines, a row of the object: selected, acted on as on the Objects page; opened, the object', async () => {
        mockGet.mockResolvedValue({data: {items: [{...mockNetworks[1], path: 'system/network/default'}, mockNetworks[0]]}});
        const Where = () => <output data-testid="where">{decodeURIComponent(useLocation().search)}</output>;
        render(<MemoryRouter initialEntries={['/network']}><Network/><Where/></MemoryRouter>);
        const link = await screen.findByRole('button', {name: 'system/network/default'});
        const objectRow = link.closest('tr');
        const sectionRow = screen.getByText('lo').closest('tr');
        expect(within(sectionRow).queryByRole('checkbox')).toBeNull();
        fireEvent.click(within(objectRow).getByRole('checkbox', {name: 'Select object system/network/default'}));
        expect(screen.getByText('1 selected')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', {name: 'Actions'}));
        const enabled = screen.getAllByRole('menuitem').filter((i) => !i.disabled).map((i) => i.textContent);
        expect(enabled.some((text) => /Delete/.test(text))).toBe(true);
        expect(enabled.some((text) => /^Start/.test(text))).toBe(false);
        fireEvent.keyDown(document.activeElement, {key: 'Escape'});
        expect(screen.getByTestId('where')).not.toHaveTextContent('peek=');
        fireEvent.click(within(objectRow).getAllByRole('cell')[1]);
        expect(screen.getByTestId('where')).toHaveTextContent('peek=object:system/network/default');
        fireEvent.click(within(sectionRow).getAllByRole('cell')[1]);
        expect(screen.getByTestId('where')).toHaveTextContent('sel=lo');
    });

    test('renders table headers correctly', () => {
        render(<Network/>, {wrapper: MemoryRouter});
        const headers = screen.getAllByRole('columnheader').map((h) => h.textContent.replace(/[▲▼]/g, '').trim());
        expect(headers).toEqual(['Name', 'Object', 'Type', 'Network', 'Usage']);
        ['Name', 'Type', 'Network', 'Usage'].forEach((name) => {
            expect(screen.getByRole('button', {name})).toBeInTheDocument();
        });
        // Default sort: name ascending
        expect(screen.getByRole('columnheader', {name: 'Name'})).toHaveAttribute('aria-sort', 'ascending');
        expect(screen.getByRole('columnheader', {name: 'Usage'})).toHaveAttribute('aria-sort', 'none');
        expect(screen.getByRole('table', {name: 'Networks'})).toBeInTheDocument();
    });

    test('speaks French to a French browser', async () => {
        mockGet.mockResolvedValueOnce({data: {items: []}});
        await i18n.changeLanguage('fr');
        try {
            render(<Network/>, {wrapper: MemoryRouter});
            expect(screen.getByRole('columnheader', {name: 'Réseau'})).toBeInTheDocument();
            expect(screen.getByText('Aucun réseau disponible.')).toBeInTheDocument();
        } finally {
            await i18n.changeLanguage('en');
        }
    });

    test('displays network data correctly when API call succeeds', async () => {
        mockGet.mockResolvedValueOnce({data: {items: mockNetworks}});

        render(<Network/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('lo')).toBeInTheDocument();
        });

        // Check lo data (sorted first)
        const loRow = screen.getByRole('row', {name: /lo/i});
        expect(loRow).toHaveTextContent('lo');
        await waitFor(() => {
            expect(loRow).toHaveTextContent('loopback');
        });
        await waitFor(() => {
            expect(loRow).toHaveTextContent('127.0.0.0/8');
        });
        await waitFor(() => {
            expect(loRow).toHaveTextContent('50.0%');
        });
        await waitFor(() => {
            expect(usageBar(loRow)).toBeInTheDocument();
        });

        const defaultRow = screen.getByRole('row', {name: /default/i});
        expect(defaultRow).toHaveTextContent('default');
        await waitFor(() => {
            expect(defaultRow).toHaveTextContent('bridge');
        });
        await waitFor(() => {
            expect(defaultRow).toHaveTextContent('192.168.1.0/24');
        });
        await waitFor(() => {
            expect(defaultRow).toHaveTextContent('50.0%');
        });
        await waitFor(() => {
            expect(usageBar(defaultRow)).toBeInTheDocument();
        });

        expect(mockGet).toHaveBeenCalledWith(URL_NETWORK);
    });

    test('handles API error gracefully', async () => {
        const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
        });
        mockGet.mockRejectedValueOnce(new Error('API Error'));

        render(<Network/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(consoleErrorSpy).toHaveBeenCalledWith('Error retrieving networks', expect.any(Error));
        });

        await waitFor(() => {
            expect(screen.getByText('No networks available.')).toBeInTheDocument();
        });

        await waitFor(() => {
            expect(screen.queryByText('lo')).not.toBeInTheDocument();
        });

        await waitFor(() => {
            expect(screen.queryByText('default')).not.toBeInTheDocument();
        });

        consoleErrorSpy.mockRestore();
    });

    test('displays N/A for usage when size is zero', async () => {
        const networksWithZeroSize = [
            {name: 'test', type: 'bridge', network: '10.0.0.0/24', size: 0, used: 10, free: 0},
        ];
        mockGet.mockResolvedValueOnce({data: {items: networksWithZeroSize}});

        render(<Network/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('test')).toBeInTheDocument();
        });

        const testRow = screen.getByRole('row', {name: /test/i});
        const usageCell = within(testRow).getByText('N/A');
        await waitFor(() => {
            expect(usageCell).toHaveTextContent('N/A');
        });
        await waitFor(() => {
            expect(usageBar(testRow)).toBeNull();
        });
    });

    test('reads the list from the daemon, the token of the session added by the shared client', async () => {
        mockGet.mockResolvedValueOnce({data: {items: []}});

        render(<Network/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(mockGet).toHaveBeenCalledWith(URL_NETWORK);
        });
    });

    test('sorts networks alphabetically by name in ascending order by default', async () => {
        const unsortedNetworks = [
            {name: 'zebra', type: 'bridge', network: '10.0.0.0/24', size: 100, used: 50, free: 50},
            {name: 'apple', type: 'loopback', network: '127.0.0.0/8', size: 100, used: 50, free: 50},
        ];
        mockGet.mockResolvedValueOnce({data: {items: unsortedNetworks}});

        render(<Network/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('apple')).toBeInTheDocument();
        });

        await waitFor(() => {
            expect(screen.getByText('zebra')).toBeInTheDocument();
        });

        const rows = screen.getAllByRole('row');
        const appleRow = rows.find(row => row.textContent.includes('apple'));
        const zebraRow = rows.find(row => row.textContent.includes('zebra'));

        expect(appleRow).toBeInTheDocument();
        expect(zebraRow).toBeInTheDocument();
        expect(rows.indexOf(appleRow)).toBeLessThan(rows.indexOf(zebraRow));
    });

    test('sorts networks alphabetically by name in descending order', async () => {
        const unsortedNetworks = [
            {name: 'zebra', type: 'bridge', network: '10.0.0.0/24', size: 100, used: 50, free: 50},
            {name: 'apple', type: 'loopback', network: '127.0.0.0/8', size: 100, used: 50, free: 50},
        ];
        mockGet.mockResolvedValueOnce({data: {items: unsortedNetworks}});

        render(<Network/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('apple')).toBeInTheDocument();
        });

        const nameHeader = screen.getByRole('button', {name: 'Name'});
        fireEvent.click(nameHeader);

        await waitFor(() => {
            const rows = screen.getAllByRole('row');
            const appleRow = rows.find(row => row.textContent.includes('apple'));
            const zebraRow = rows.find(row => row.textContent.includes('zebra'));
            expect(rows.indexOf(zebraRow)).toBeLessThan(rows.indexOf(appleRow));
        });
    });

    test('sorts networks by type in ascending order', async () => {
        const unsortedNetworks = [
            {name: 'zebra', type: 'loopback', network: '10.0.0.0/24', size: 100, used: 50, free: 50},
            {name: 'apple', type: 'bridge', network: '127.0.0.0/8', size: 100, used: 50, free: 50},
        ];
        mockGet.mockResolvedValueOnce({data: {items: unsortedNetworks}});

        render(<Network/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('apple')).toBeInTheDocument();
        });

        const typeHeader = screen.getByRole('button', {name: 'Type'});
        fireEvent.click(typeHeader);

        await waitFor(() => {
            expect(screen.getByText('bridge')).toBeInTheDocument();
        });

        await waitFor(() => {
            expect(screen.getByText('loopback')).toBeInTheDocument();
        });

        const rows = screen.getAllByRole('row');
        const appleRow = rows.find(row => row.textContent.includes('bridge')); // apple has type 'bridge'
        const zebraRow = rows.find(row => row.textContent.includes('loopback')); // zebra has type 'loopback'

        expect(appleRow).toBeInTheDocument();
        expect(zebraRow).toBeInTheDocument();
        expect(rows.indexOf(appleRow)).toBeLessThan(rows.indexOf(zebraRow)); // bridge < loopback
    });

    test('sorts networks by type in descending order', async () => {
        const unsortedNetworks = [
            {name: 'zebra', type: 'loopback', network: '10.0.0.0/24', size: 100, used: 50, free: 50},
            {name: 'apple', type: 'bridge', network: '127.0.0.0/8', size: 100, used: 50, free: 50},
        ];
        mockGet.mockResolvedValueOnce({data: {items: unsortedNetworks}});

        render(<Network/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('apple')).toBeInTheDocument();
        });

        const typeHeader = screen.getByRole('button', {name: 'Type'});
        fireEvent.click(typeHeader); // to asc
        fireEvent.click(typeHeader); // to desc

        await waitFor(() => {
            const rows = screen.getAllByRole('row');
            const appleRow = rows.find(row => row.textContent.includes('bridge'));
            const zebraRow = rows.find(row => row.textContent.includes('loopback'));
            expect(rows.indexOf(zebraRow)).toBeLessThan(rows.indexOf(appleRow)); // loopback > bridge
        });
    });

    test('sorts networks by network in ascending order', async () => {
        const unsortedNetworks = [
            {name: 'zebra', type: 'bridge', network: '192.168.1.0/24', size: 100, used: 50, free: 50},
            {name: 'apple', type: 'loopback', network: '127.0.0.0/8', size: 100, used: 50, free: 50},
        ];
        mockGet.mockResolvedValueOnce({data: {items: unsortedNetworks}});

        render(<Network/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('apple')).toBeInTheDocument();
        });

        const networkHeader = screen.getByRole('button', {name: 'Network'});
        fireEvent.click(networkHeader);

        await waitFor(() => {
            expect(screen.getByText('127.0.0.0/8')).toBeInTheDocument();
        });

        await waitFor(() => {
            expect(screen.getByText('192.168.1.0/24')).toBeInTheDocument();
        });

        const rows = screen.getAllByRole('row');
        const appleRow = rows.find(row => row.textContent.includes('127.0.0.0/8'));
        const zebraRow = rows.find(row => row.textContent.includes('192.168.1.0/24'));

        expect(appleRow).toBeInTheDocument();
        expect(zebraRow).toBeInTheDocument();
        expect(rows.indexOf(appleRow)).toBeLessThan(rows.indexOf(zebraRow)); // 127.0.0.0/8 < 192.168.1.0/24
    });

    test('sorts networks by network in descending order', async () => {
        const unsortedNetworks = [
            {name: 'zebra', type: 'bridge', network: '192.168.1.0/24', size: 100, used: 50, free: 50},
            {name: 'apple', type: 'loopback', network: '127.0.0.0/8', size: 100, used: 50, free: 50},
        ];
        mockGet.mockResolvedValueOnce({data: {items: unsortedNetworks}});

        render(<Network/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('apple')).toBeInTheDocument();
        });

        const networkHeader = screen.getByRole('button', {name: 'Network'});
        fireEvent.click(networkHeader); // to asc
        fireEvent.click(networkHeader); // to desc

        await waitFor(() => {
            const rows = screen.getAllByRole('row');
            const appleRow = rows.find(row => row.textContent.includes('127.0.0.0/8'));
            const zebraRow = rows.find(row => row.textContent.includes('192.168.1.0/24'));
            expect(rows.indexOf(zebraRow)).toBeLessThan(rows.indexOf(appleRow)); // 192 > 127
        });
    });

    test('sorts networks by usage in ascending order', async () => {
        const unsortedNetworks = [
            {name: 'zebra', type: 'bridge', network: '10.0.0.0/24', size: 100, used: 90, free: 10}, // 90%
            {name: 'apple', type: 'loopback', network: '127.0.0.0/8', size: 100, used: 50, free: 50}, // 50%
        ];
        mockGet.mockResolvedValueOnce({data: {items: unsortedNetworks}});

        render(<Network/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('apple')).toBeInTheDocument();
        });

        const usageHeader = screen.getByRole('button', {name: 'Usage'});
        fireEvent.click(usageHeader);

        await waitFor(() => {
            expect(screen.getByText('50.0%')).toBeInTheDocument();
        });

        await waitFor(() => {
            expect(screen.getByText('90.0%')).toBeInTheDocument();
        });

        const rows = screen.getAllByRole('row');
        const appleRow = rows.find(row => row.textContent.includes('50.0%'));
        const zebraRow = rows.find(row => row.textContent.includes('90.0%'));

        expect(appleRow).toBeInTheDocument();
        expect(zebraRow).toBeInTheDocument();
        expect(rows.indexOf(appleRow)).toBeLessThan(rows.indexOf(zebraRow)); // 50% < 90%
    });

    test('sorts networks by usage in descending order', async () => {
        const unsortedNetworks = [
            {name: 'zebra', type: 'bridge', network: '10.0.0.0/24', size: 100, used: 90, free: 10}, // 90%
            {name: 'apple', type: 'loopback', network: '127.0.0.0/8', size: 100, used: 50, free: 50}, // 50%
        ];
        mockGet.mockResolvedValueOnce({data: {items: unsortedNetworks}});

        render(<Network/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('apple')).toBeInTheDocument();
        });

        const usageHeader = screen.getByRole('button', {name: 'Usage'});
        fireEvent.click(usageHeader); // to asc
        fireEvent.click(usageHeader); // to desc

        await waitFor(() => {
            const rows = screen.getAllByRole('row');
            const appleRow = rows.find(row => row.textContent.includes('50.0%'));
            const zebraRow = rows.find(row => row.textContent.includes('90.0%'));
            expect(rows.indexOf(zebraRow)).toBeLessThan(rows.indexOf(appleRow)); // 90% > 50%
        });
    });

    test('sets progress bar color to success when usage <= 50%', async () => {
        mockGet.mockResolvedValueOnce({data: {items: mockNetworks}});

        render(<Network/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('lo')).toBeInTheDocument();
        });

        const loRow = screen.getByRole('row', {name: /lo/i});
        const bar = usageBar(loRow);
        const fill = bar.firstElementChild;
        expect(bar).toHaveAccessibleName('Usage of lo');
        expect(bar).toHaveAttribute('aria-valuenow', '50');
        expect(bar).toHaveAttribute('data-state', 'up');
        expect(fill).toHaveClass('bg-state-up');
        expect(fill).toHaveStyle({width: '50%'});
    });

    test('sets progress bar color to warning when usage > 50% and <= 80%', async () => {
        mockGet.mockResolvedValueOnce({data: {items: mockNetworks}});

        render(<Network/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('mid')).toBeInTheDocument();
        });

        const midRow = screen.getByRole('row', {name: /mid/i});
        const bar = usageBar(midRow);
        const fill = bar.firstElementChild;
        expect(bar).toHaveAttribute('data-state', 'warn');
        expect(fill).toHaveClass('bg-state-warn');
        expect(fill).toHaveStyle({width: '60%'});
    });

    test('sets progress bar color to error when usage > 80%', async () => {
        mockGet.mockResolvedValueOnce({data: {items: mockNetworks}});

        render(<Network/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('test')).toBeInTheDocument();
        });

        const testRow = screen.getByRole('row', {name: /test/i});
        const bar = usageBar(testRow);
        const fill = bar.firstElementChild;
        expect(bar).toHaveAttribute('data-state', 'down');
        expect(fill).toHaveClass('bg-state-down');
        expect(fill).toHaveStyle({width: '90%'});
    });

    test('handles usage > 100% by capping progress bar at 100%', async () => {
        const networksWithOverUsage = [
            {name: 'over', type: 'bridge', network: '10.0.0.0/24', size: 100, used: 120, free: -20},
        ];
        mockGet.mockResolvedValueOnce({data: {items: networksWithOverUsage}});

        render(<Network/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('over')).toBeInTheDocument();
        });

        const overRow = screen.getByRole('row', {name: /over/i});
        expect(overRow).toHaveTextContent('120.0%');
        const bar = usageBar(overRow);
        const fill = bar.firstElementChild;
        expect(fill).toHaveStyle({width: '100%'});
        expect(bar).toHaveAttribute('data-state', 'down');
    });

    test('opens the network panel over the list on row click', async () => {
        mockGet.mockResolvedValueOnce({data: {items: mockNetworks}});

        render(<Network/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('lo')).toBeInTheDocument();
        });

        const loRow = screen.getByRole('row', {name: /lo/i});
        fireEvent.click(loRow);
        expect(await screen.findByTestId('network-panel')).toHaveTextContent('lo');
        expect(loRow).toHaveAttribute('aria-current', 'true');

        fireEvent.click(screen.getByRole('row', {name: /default/i}));
        expect(await screen.findByTestId('network-panel')).toHaveTextContent('default');
        expect(mockNavigate).not.toHaveBeenCalled();
    });

    test('opens the network panel with the keyboard', async () => {
        mockGet.mockResolvedValueOnce({data: {items: mockNetworks}});

        render(<Network/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('lo')).toBeInTheDocument();
        });

        const loRow = screen.getByRole('row', {name: /lo/i});
        expect(loRow).toHaveAttribute('tabindex', '0');
        fireEvent.keyDown(loRow, {key: 'Enter'});
        expect(await screen.findByTestId('network-panel')).toHaveTextContent('lo');
    });

    test('the panel of the network in the URL is open, and closes', async () => {
        mockGet.mockResolvedValueOnce({data: {items: mockNetworks}});

        render(
            <MemoryRouter initialEntries={['/network?sel=lo']}>
                <Network/>
            </MemoryRouter>
        );

        expect(await screen.findByTestId('network-panel')).toHaveTextContent('lo');
        fireEvent.click(screen.getByRole('button', {name: 'close'}));
        await waitFor(() => expect(screen.queryByTestId('network-panel')).not.toBeInTheDocument());
    });

    test('toggles the sort direction and marks the sorted column', async () => {
        mockGet.mockResolvedValueOnce({data: {items: mockNetworks}});

        render(<Network/>, {wrapper: MemoryRouter});

        await waitFor(() => {
            expect(screen.getByText('lo')).toBeInTheDocument();
        });

        const header = (name) => screen.getByRole('columnheader', {name});
        fireEvent.click(screen.getByRole('button', {name: 'Name'}));
        expect(header('Name')).toHaveAttribute('aria-sort', 'descending');

        fireEvent.click(screen.getByRole('button', {name: 'Usage'}));
        expect(header('Usage')).toHaveAttribute('aria-sort', 'ascending');
        expect(header('Name')).toHaveAttribute('aria-sort', 'none');

        fireEvent.click(screen.getByRole('button', {name: 'Usage'}));
        expect(header('Usage')).toHaveAttribute('aria-sort', 'descending');
    });

    test('a network of no size sorted by usage as none used', async () => {
        mockGet.mockResolvedValueOnce({data: {items: [
            {name: 'half', type: 'bridge', network: '10.0.0.0/24', size: 100, used: 50, free: 50},
            {name: 'empty', type: 'bridge', network: '10.0.1.0/24', size: 0, used: 0, free: 0},
            {name: 'some', type: 'bridge', network: '10.0.2.0/24', size: 100, used: 10, free: 90},
        ]}});
        render(<Network/>, {wrapper: MemoryRouter});
        await screen.findByText('half');
        fireEvent.click(screen.getByRole('button', {name: 'Usage'}));
        const names = () => screen.getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[0].textContent);
        expect(names()).toEqual(['empty', 'some', 'half']);
    });

    test('the sorted column clicked again and again: descending, then ascending again', async () => {
        mockGet.mockResolvedValueOnce({data: {items: mockNetworks}});
        render(<Network/>, {wrapper: MemoryRouter});
        await screen.findByText('lo');
        const header = (name) => screen.getByRole('columnheader', {name});
        fireEvent.click(screen.getByRole('button', {name: 'Name'}));
        expect(header('Name')).toHaveAttribute('aria-sort', 'descending');
        fireEvent.click(screen.getByRole('button', {name: 'Name'}));
        expect(header('Name')).toHaveAttribute('aria-sort', 'ascending');
    });

    test('the list refused by the daemon: none shown, the error logged', async () => {
        const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        mockGet.mockResolvedValueOnce({ok: false, status: 500, data: {}});
        render(<Network/>, {wrapper: MemoryRouter});
        await waitFor(() => expect(consoleErrorSpy).toHaveBeenCalledWith('Error retrieving networks', expect.objectContaining({message: 'HTTP 500'})));
        expect(screen.getByText('No networks available.')).toBeInTheDocument();
        consoleErrorSpy.mockRestore();
    });

    test('the wizard of a new network cancelled: closed, nothing read again', async () => {
        mockGrants.value = {root: null};
        mockGet.mockResolvedValue({data: {items: mockNetworks}});
        render(<Network/>, {wrapper: MemoryRouter});
        await screen.findByText('lo');
        fireEvent.click(screen.getByRole('button', {name: /add/i}));
        const calls = mockGet.mock.calls.length;
        fireEvent.click(within(screen.getByRole('dialog', {name: 'New network'})).getByRole('button', {name: 'cancel'}));
        expect(screen.queryByRole('dialog', {name: 'New network'})).toBeNull();
        expect(mockGet).toHaveBeenCalledTimes(calls);
    });
});

describe('Network, the columns chosen', () => {
    // The browser's storage, kept here: the columns chosen written and read back.
    let kept;
    const headers = () => screen.getAllByRole('columnheader').map((h) => h.textContent.replace(/[▲▼]/g, '').trim());
    const rows = () => screen.getAllByRole('row').slice(1).map((r) => [...r.cells].map((c) => c.textContent));
    const columns = () => screen.getByRole('group', {name: 'Columns'});
    const box = (name) => within(columns()).getByRole('checkbox', {name});

    beforeEach(() => {
        vi.clearAllMocks();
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
        mockGet.mockResolvedValue({data: {items: mockNetworks}});
    });

    afterEach(() => {
        kept = {};
        reloadHiddenColumns();
    });

    test('every column at first, each ticked; the name not to untick', async () => {
        render(<Network/>, {wrapper: MemoryRouter});
        await screen.findByText('lo');
        expect(headers()).toEqual(['Name', 'Object', 'Type', 'Network', 'Usage']);
        expect(within(columns()).getAllByRole('checkbox').map((c) => [c.closest('label').textContent, c.checked, c.disabled]))
            .toEqual([['Name', true, true], ['Object', true, false], ['Type', true, false], ['Network', true, false], ['Usage', true, false]]);
        expect(document.querySelector('[data-column-picker] summary')).toHaveTextContent('Columns (5/5)');
    });

    test('one unticked, gone, its cells with it; kept in the browser, read back; shown all again', async () => {
        const {unmount} = render(<Network/>, {wrapper: MemoryRouter});
        await screen.findByText('lo');
        fireEvent.click(box('Usage'));
        expect(headers()).toEqual(['Name', 'Object', 'Type', 'Network']);
        expect(rows()[0]).toEqual(['default', '–', 'bridge', '192.168.1.0/24']);
        expect(document.querySelector('[data-column-picker] summary')).toHaveTextContent('Columns (4/5)');
        expect(JSON.parse(kept['om3.columns'])).toEqual({networks: ['usage']});
        unmount();
        reloadHiddenColumns();
        render(<Network/>, {wrapper: MemoryRouter});
        await screen.findByText('lo');
        expect(headers()).toEqual(['Name', 'Object', 'Type', 'Network']);
        fireEvent.click(within(columns()).getByRole('button', {name: 'Reset to default columns'}));
        expect(headers()).toEqual(['Name', 'Object', 'Type', 'Network', 'Usage']);
        expect(kept['om3.columns']).toBeUndefined();
    });

    test('no network: the empty row across the columns shown', async () => {
        kept['om3.columns'] = JSON.stringify({networks: ['type', 'network']});
        reloadHiddenColumns();
        mockGet.mockResolvedValue({data: {items: []}});
        render(<Network/>, {wrapper: MemoryRouter});
        expect(screen.getByText('No networks available.').closest('td')).toHaveAttribute('colspan', '3');
        await waitFor(() => expect(mockGet).toHaveBeenCalled());
    });

    test('the column sorted on hidden: sorted on the name again', async () => {
        render(<Network/>, {wrapper: MemoryRouter});
        await screen.findByText('lo');
        fireEvent.click(screen.getByRole('button', {name: 'Type'}));
        fireEvent.click(screen.getByRole('button', {name: 'Type'}));
        expect(rows().map((r) => r[0])).toEqual(['test', 'lo', 'default', 'mid']);
        fireEvent.click(box('Type'));
        expect(rows().map((r) => r[0])).toEqual(['default', 'lo', 'mid', 'test']);
        expect(screen.getByRole('columnheader', {name: 'Name'})).toHaveAttribute('aria-sort', 'ascending');
    });
});
