import React from 'react';
import '@testing-library/jest-dom';
import {act, fireEvent, render, screen} from '@testing-library/react';
import {MemoryRouter, useLocation, useNavigate} from 'react-router-dom';
import {useAddressFilters} from '../address-filters';

// A list of the filters node and status, in the address, against the router itself.
const KEYS = ['node', 'status'];
const read = (params) => ({
    node: (params.get('node') ?? '').split(',').filter(Boolean),
    status: params.get('down') === '1' ? ['down'] : (params.get('status') ?? '').split(',').filter(Boolean),
});

let location;
let navigate;
function List() {
    const [chosen, setChosen] = useAddressFilters(KEYS, read, ['down']);
    location = useLocation();
    navigate = useNavigate();
    return (
        <>
            <output data-testid="chosen">{KEYS.map((key) => `${key}:${chosen[key].join(',')}`).join(' ')}</output>
            <button type="button" onClick={() => setChosen((prev) => ({...prev, node: [...prev.node, 'n3']}))}>add n3</button>
        </>
    );
}
const renderAt = (entries) => render(
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
        <List/>
    </MemoryRouter>
);
const chosen = () => screen.getByTestId('chosen').textContent;

describe('useAddressFilters', () => {
    test('read from the address first', () => {
        renderAt(['/list?node=n1,n2&status=up']);
        expect(chosen()).toBe('node:n1,n2 status:up');
        expect(location.search).toBe('?node=n1%2Cn2&status=up');
    });

    test('Back to an address without filters: none, not written back over it', () => {
        renderAt(['/list', '/list?node=n2']);
        expect(chosen()).toBe('node:n2 status:');
        act(() => navigate(-1));
        expect(chosen()).toBe('node: status:');
        expect(location.search).toBe('');
    });

    test('a link to the list, as its menu entry: its filters, those of the page let go', () => {
        renderAt(['/list?node=n2&status=down']);
        act(() => navigate('/list'));
        expect(chosen()).toBe('node: status:');
        expect(location.search).toBe('');
        act(() => navigate('/list?status=up'));
        expect(chosen()).toBe('node: status:up');
    });

    test('changed by the page: written in place of the address, the other parameters kept', () => {
        renderAt(['/list?node=n1&sel=x']);
        fireEvent.click(screen.getByRole('button', {name: 'add n3'}));
        expect(chosen()).toBe('node:n1,n3 status:');
        expect(new URLSearchParams(location.search).get('node')).toBe('n1,n3');
        expect(new URLSearchParams(location.search).get('sel')).toBe('x');
    });

    test('the address changed otherwise, a row opened: the filters of the page kept', () => {
        renderAt(['/list?node=n1']);
        fireEvent.click(screen.getByRole('button', {name: 'add n3'}));
        act(() => navigate(`/list${location.search}&sel=x`));
        expect(chosen()).toBe('node:n1,n3 status:');
        expect(new URLSearchParams(location.search).get('node')).toBe('n1,n3');
    });

    test('a parameter of before read as its filter, written as it once read', () => {
        renderAt(['/list?down=1']);
        expect(chosen()).toBe('node: status:down');
        expect(location.search).toBe('?status=down');
    });

    test('a filter changed by the page, then Back: the address before it', () => {
        renderAt(['/list', '/list?node=n1']);
        fireEvent.click(screen.getByRole('button', {name: 'add n3'}));
        expect(new URLSearchParams(location.search).get('node')).toBe('n1,n3');
        // Written in place of ?node=n1: Back goes to the entry before it.
        act(() => navigate(-1));
        expect(chosen()).toBe('node: status:');
        expect(location.search).toBe('');
    });
});
