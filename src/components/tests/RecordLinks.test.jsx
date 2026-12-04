import {fireEvent, render, screen} from '@testing-library/react';
import {MemoryRouter, useLocation} from 'react-router-dom';
import {vi, describe, test, expect, beforeEach, onTestFinished} from 'vitest';
import {ResourceSessionLinks} from '../RecordLinks';
import useEventStore from '../../hooks/useEventStore.js';

const mockGrants = vi.hoisted(() => ({value: {}}));
vi.mock('../../hooks/useGrants', () => ({useGrants: () => mockGrants.value}));

const Where = () => <output data-testid="where">{decodeURIComponent(useLocation().search)}</output>;

/** The links in a page whose rows open their own panel when clicked: `onRow`, told a click reached past them. */
const renderLinks = (props) => {
    const onRow = vi.fn();
    document.addEventListener('click', onRow);
    onTestFinished(() => document.removeEventListener('click', onRow));
    render(
        <MemoryRouter>
            <ResourceSessionLinks {...props}/>
            <Where/>
        </MemoryRouter>,
    );
    return onRow;
};

describe('ResourceSessionLinks', () => {
    beforeEach(() => {
        mockGrants.value = {root: null};
        useEventStore.setState({objectInstanceStatus: {}});
    });

    test('a kvm container: its console and its display, each opening the resource panel on that tab, on its node, the row not clicked', () => {
        const onRow = renderLinks({path: 'ns1/svc/vm', rid: 'container#1', node: 'n1', type: 'container.kvm'});
        expect(screen.getAllByRole('button')).toHaveLength(2);
        expect(screen.getByRole('button', {name: 'Open the console of container#1'})).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', {name: 'Open the display of container#1'}));
        const search = screen.getByTestId('where').textContent;
        expect(search).toContain('peek=resource:ns1/svc/vm:container#1@n1');
        expect(search).toContain('peektab=display');
        expect(onRow).not.toHaveBeenCalled();
    });

    test('its type unsaid by the row, read from the instances of the object', () => {
        useEventStore.setState({objectInstanceStatus: {'ns1/svc/vm': {
            n1: {resources: {'container#1': {type: 'container.kvm'}}},
        }}});
        renderLinks({path: 'ns1/svc/vm', rid: 'container#1'});
        expect(screen.getByRole('button', {name: 'Open the display of container#1'})).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', {name: 'Open the console of container#1'}));
        expect(screen.getByTestId('where')).toHaveTextContent('peek=resource:ns1/svc/vm:container#1&peektab=console');
    });

    test('a resource no container: no session to open', () => {
        renderLinks({path: 'ns1/svc/vm', rid: 'fs#1', type: 'fs.flag'});
        expect(screen.queryByRole('button')).toBeNull();
    });

    test('a user no admin of its namespace: nothing offered', () => {
        mockGrants.value = {admin: ['other']};
        renderLinks({path: 'ns1/svc/vm', rid: 'container#1', type: 'container.docker'});
        expect(screen.queryByRole('button')).toBeNull();
    });
});
