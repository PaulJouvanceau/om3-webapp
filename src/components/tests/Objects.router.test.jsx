import React from 'react';
import '@testing-library/jest-dom';
import {act, render, screen, fireEvent, waitFor, within} from '@testing-library/react';
import {MemoryRouter, useLocation, useNavigate} from 'react-router-dom';
import {vi} from 'vitest';
import Objects from '../Objects';
import '../../i18n';

// The Objects view against the router itself, not mocked: the URL holds the filters
// and the open panel together.

vi.mock('../../hooks/useEventStore', async (importOriginal) => {
    const actual = await importOriginal();
    const state = {
        objectStatus: {
            'a/svc/one': {avail: 'up'},
            'a/svc/two': {avail: 'down'},
            'b/svc/three': {avail: 'up'},
        },
        objectInstanceStatus: {
            'a/svc/one': {node1: {avail: 'up'}},
            'a/svc/two': {node1: {avail: 'down'}},
            'b/svc/three': {node1: {avail: 'up'}},
        },
        instanceMonitor: {},
        removeObjects: vi.fn(),
        setObjectStatuses: vi.fn(),
    };
    const useEventStore = vi.fn((selector) => selector(state));
    useEventStore.getState = () => state;
    return {...actual, __esModule: true, default: useEventStore, getState: useEventStore.getState};
});
vi.mock('../../eventSourceManager', () => ({
    retainEventReception: () => () => {},
    forceFlush: vi.fn(),
    startLoggerReception: vi.fn(),
    closeLoggerEventSource: vi.fn(),
}));
vi.mock('../RecordPanels', () => ({
    ObjectDetailPanel: ({path}) => (path ? <div data-testid="object-panel">{path}</div> : null),
}));

let location;
let navigate;
const LocationSpy = () => {
    location = useLocation();
    navigate = useNavigate();
    return null;
};

const objectRow = (name) => screen.getByRole('row', {name: new RegExp(name)});

test('a row opened after a filter changed keeps the filter', async () => {
    render(
        <MemoryRouter initialEntries={['/objects']}>
            <Objects/>
            <LocationSpy/>
        </MemoryRouter>
    );
    await waitFor(() => expect(objectRow('b/svc/three')).toBeInTheDocument());

    const namespaces = screen.getByRole('group', {name: 'Namespace'});
    fireEvent.click(namespaces.closest('details').querySelector('summary'));
    fireEvent.click(within(namespaces).getByRole('checkbox', {name: /^a$/}));
    await waitFor(() => expect(location.search).toBe('?namespace=a'));
    await waitFor(() => expect(screen.queryByRole('row', {name: /b\/svc\/three/})).not.toBeInTheDocument());

    fireEvent.click(within(objectRow('a/svc/one')).getByText('a/svc/one'));
    await waitFor(() => expect(screen.getByTestId('object-panel')).toHaveTextContent('a/svc/one'));
    expect(new URLSearchParams(location.search).get('namespace')).toBe('a');
    expect(screen.queryByRole('row', {name: /b\/svc\/three/})).not.toBeInTheDocument();
});

const renderAt = (entries) => render(
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
        <Objects/>
        <LocationSpy/>
    </MemoryRouter>
);
const rowShown = (name) => screen.queryByRole('row', {name: new RegExp(name.replaceAll('/', '\\/'))});

test('a name typed and its row opened at once, before the name reached the address: the name kept', async () => {
    renderAt(['/objects']);
    await waitFor(() => expect(objectRow('b/svc/three')).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'one'}});
    await waitFor(() => expect(rowShown('b/svc/three')).not.toBeInTheDocument());
    // Within the 300 ms the name takes to reach the address.
    expect(location.search).toBe('');
    fireEvent.click(within(objectRow('a/svc/one')).getByText('a/svc/one'));

    await waitFor(() => expect(screen.getByTestId('object-panel')).toHaveTextContent('a/svc/one'));
    await waitFor(() => expect(new URLSearchParams(location.search).get('name')).toBe('one'));
    expect(new URLSearchParams(location.search).get('sel')).toBe('a/svc/one');
    expect(screen.getByLabelText('Name')).toHaveValue('one');
    expect(rowShown('b/svc/three')).not.toBeInTheDocument();
});

test('a namespace ticked and a row opened at once: the namespace kept', async () => {
    renderAt(['/objects']);
    await waitFor(() => expect(objectRow('b/svc/three')).toBeInTheDocument());

    const namespaces = screen.getByRole('group', {name: 'Namespace'});
    fireEvent.click(namespaces.closest('details').querySelector('summary'));
    fireEvent.click(within(namespaces).getByRole('checkbox', {name: /^a$/}));
    expect(location.search).toBe('');
    fireEvent.click(within(objectRow('a/svc/one')).getByText('a/svc/one'));

    await waitFor(() => expect(new URLSearchParams(location.search).get('namespace')).toBe('a'));
    expect(new URLSearchParams(location.search).get('sel')).toBe('a/svc/one');
    expect(rowShown('b/svc/three')).not.toBeInTheDocument();
});

test('Back to an address of other filters: its filters, those of the page let go', async () => {
    renderAt(['/objects', '/objects?name=one']);
    await waitFor(() => expect(objectRow('a/svc/one')).toBeInTheDocument());
    expect(rowShown('b/svc/three')).not.toBeInTheDocument();

    act(() => navigate(-1));

    await waitFor(() => expect(objectRow('b/svc/three')).toBeInTheDocument());
    expect(screen.getByLabelText('Name')).toHaveValue('');
    expect(location.search).toBe('');
});

test('a name with a space at its end, written to the address trimmed: the space kept in the box', async () => {
    renderAt(['/objects']);
    await waitFor(() => expect(objectRow('b/svc/three')).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'one '}});
    await waitFor(() => expect(new URLSearchParams(location.search).get('name')).toBe('one'));
    expect(screen.getByLabelText('Name')).toHaveValue('one ');
});
