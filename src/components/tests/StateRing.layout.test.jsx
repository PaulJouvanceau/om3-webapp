import {fireEvent, render} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {describe, expect, test} from 'vitest';
import {StateRing} from '../StateRing';

const ringOf = (parts) => render(<MemoryRouter><StateRing parts={parts}/></MemoryRouter>).container;

/** The line of a label: from the ring, its turn beside it, its end at the side of the drawing. */
const lineOf = (container, part) => {
    const points = container.querySelector(`[data-label="${part}"] polyline`).getAttribute('points').split(' ')
        .map((p) => p.split(',').map(Number));
    return {turn: points[1], end: points[2]};
};

// The drawing 248 wide, the ring at its middle, 120 high.
const CX = 124;

describe('StateRing labels placed', () => {
    test('a short arc at the bottom of the ring: its label turned beside the ring, under its middle', () => {
        const container = ringOf([
            ['a', 5, 'stroke-a'],
            ['b', 1, 'stroke-b', {word: 'b'}],
            ['c', 5, 'stroke-c'],
        ]);
        const {turn, end} = lineOf(container, 'b');
        expect(turn[0]).toBeGreaterThan(CX);
        expect(turn[1]).toBeGreaterThan(60);
        expect(end[0]).toBe(246);
    });

    test('a short arc at the top of the ring, left of it: its label turned beside the ring, on the left', () => {
        const container = ringOf([
            ['a', 10, 'stroke-a'],
            ['b', 1, 'stroke-b', {word: 'b'}],
        ]);
        const {turn, end} = lineOf(container, 'b');
        expect(turn[0]).toBeLessThan(CX);
        expect(turn[1]).toBeLessThan(60);
        expect(end[0]).toBe(2);
    });

    test('more labels on a side than its height holds: moved back up, all in the drawing, apart still', () => {
        const parts = [...Array.from({length: 9}, (_, i) => [`p${i}`, 1, 'stroke-p', {word: `p${i}`}]), ['rest', 9, 'stroke-rest']];
        const container = ringOf(parts);
        const ys = parts.slice(0, 9).map(([part]) => lineOf(container, part).end[1]).sort((a, b) => a - b);
        expect(Math.max(...ys)).toBeLessThanOrEqual(116);
        for (let i = 1; i < ys.length; i += 1) expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(11 - 1e-9);
    });

    test('a long label on the left of the ring: on two lines, read whole', () => {
        const container = ringOf([
            ['ok', 3, 'stroke-up', {word: 'ok'}],
            ['quiet', 1, 'stroke-line', {word: 'down, sans problème'}],
        ]);
        const text = container.querySelector('[data-label="quiet"] text');
        expect(text).toHaveAttribute('text-anchor', 'start');
        expect([...text.children].map((line) => line.textContent)).toEqual(['down, sans ', 'problème 1']);
        expect(text.textContent).toBe('down, sans problème 1');
    });
});

describe('StateRing parts pointed at', () => {
    const parts = [
        ['up', 3, 'stroke-state-up', {word: 'up', to: '/objects?globalState=up', title: 'Filtered: up'}],
        ['down', 1, 'stroke-state-down', {word: 'down', to: '/objects?globalState=down', title: 'Filtered: down'}],
    ];

    test('the pointer leaving one arc while the keyboard is on another label: that one stays pointed; its focus gone, none', () => {
        const container = ringOf(parts);
        const arc = (part) => container.querySelector(`[data-arc="${part}"]`);
        fireEvent.mouseEnter(arc('down').closest('a'));
        const up = container.querySelector('a[aria-label="Filtered: up"]');
        fireEvent.focus(up);
        fireEvent.mouseLeave(arc('down').closest('a'));
        expect(arc('up')).toHaveStyle({strokeWidth: '13'});
        expect(arc('down').style.strokeWidth).toBe('');
        fireEvent.blur(up);
        expect(arc('up').style.strokeWidth).toBe('');
    });
});
