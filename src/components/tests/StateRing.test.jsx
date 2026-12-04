import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import {MemoryRouter, useLocation} from 'react-router-dom';
import {afterEach, describe, expect, test, vi} from 'vitest';
import {StateRing, labelLines} from '../StateRing';

const PARTS = [
    ['up', 3, 'stroke-state-up', {word: 'up'}],
    ['down', 1, 'stroke-state-down', {word: 'down'}],
];

/** The ring drawn in a box `width` pixels wide, its observer told at once. */
const drawn = (width) => {
    vi.stubGlobal('ResizeObserver', class {
        observe() {}
        disconnect() {}
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({width});
    const {container} = render(<MemoryRouter><StateRing parts={PARTS}/></MemoryRouter>);
    return parseFloat(container.querySelector('[data-ring-labels]').style.fontSize);
};

describe('StateRing labels', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    test('drawn wide, at their size in the drawing', () => {
        // 368px for a drawing 248 wide: 8 read at about 12px.
        expect(drawn(368)).toBe(8);
    });

    test('shrunk to a phone, larger in the drawing: read at 11.5px at the least', () => {
        const size = drawn(256);
        expect(size).toBeGreaterThan(8);
        expect(size * (256 / 248)).toBeCloseTo(11.5, 1);
    });

    test('no ResizeObserver: their size in the drawing', () => {
        vi.stubGlobal('ResizeObserver', undefined);
        const {container} = render(<MemoryRouter><StateRing parts={PARTS}/></MemoryRouter>);
        expect(container.querySelector('[data-ring-labels]').style.fontSize).toBe('8px');
    });
});

describe('StateRing targets for a finger', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        delete window.matchMedia;
    });

    // Three labels of pages on the right side of the ring, the first three parts of four.
    const LINKED = ['warn', 'down', 'ok'].map((part, i) => [part, 1, `stroke-${part}`, {word: part, to: `/x?s=${part}`, title: part}]);
    const parts = [...LINKED, ['n/a', 9, 'stroke-na']];
    /** The targets of the labels, drawn `width` pixels wide, the pointer a finger or not. */
    const targets = (width, coarse) => {
        window.matchMedia = vi.fn((query) => ({matches: coarse && query === '(pointer: coarse)', addEventListener() {}, removeEventListener() {}}));
        vi.stubGlobal('ResizeObserver', class {
            observe() {}
            disconnect() {}
        });
        vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({width});
        const {container} = render(<MemoryRouter><StateRing parts={parts}/></MemoryRouter>);
        return [...container.querySelectorAll('[data-label-target]')]
            .map((rect) => ({y: Number(rect.getAttribute('y')), height: Number(rect.getAttribute('height'))}))
            .sort((a, b) => a.y - b.y);
    };

    test('a finger on a phone: each label a target 24px high, none overlapping the next', () => {
        const width = 256;
        const shown = targets(width, true);
        expect(shown).toHaveLength(3);
        // 24px of the screen, in the units of the drawing 248 wide shown 256px wide.
        for (const t of shown) expect(t.height * (width / 248)).toBeGreaterThanOrEqual(24 - 1e-9);
        for (let i = 1; i < shown.length; i += 1) expect(shown[i].y).toBeGreaterThanOrEqual(shown[i - 1].y + shown[i - 1].height - 1e-9);
    });

    test('a mouse: the labels as close as their text, each its target the height of its text', () => {
        const shown = targets(256, false);
        expect(shown).toHaveLength(3);
        for (const t of shown) expect(t.height * (256 / 248)).toBeLessThan(24);
    });
});

describe('StateRing links', () => {
    test('tapped elsewhere than a link of its own, the ring lets it through to the link under it', () => {
        const {container} = render(<MemoryRouter><StateRing parts={PARTS}/></MemoryRouter>);
        expect(container.firstElementChild).toHaveClass('pointer-events-none');
        // No page to its parts: no link in it.
        expect(container.querySelector('a')).toBeNull();
    });

    test('an arc of a page, its link as its label, for the pointer alone: the label the way of the keyboard', () => {
        const parts = [
            ['up', 3, 'stroke-state-up', {word: 'up', to: '/objects?globalState=up', title: 'Filtered: up'}],
            ['down', 1, 'stroke-state-down', {word: 'down'}],
        ];
        const {container} = render(<MemoryRouter><StateRing parts={parts}/></MemoryRouter>);
        const arc = container.querySelector('[data-arc-link="up"]').closest('a');
        expect(arc).toHaveAttribute('href', '/objects?globalState=up');
        expect(arc).toHaveAttribute('tabindex', '-1');
        expect(arc).not.toHaveAttribute('aria-label');
        expect(arc).toHaveClass('pointer-events-auto');
        expect(screen.getByRole('link', {name: 'Filtered: up'})).toHaveAttribute('href', '/objects?globalState=up');
        // An arc of no page, none.
        expect(container.querySelector('[data-arc="down"]').closest('a')).toBeNull();
    });

    test('an arc of a page pointed at, by itself or its label: thicker, its label underlined; left, as before', () => {
        const parts = [
            ['up', 3, 'stroke-state-up', {word: 'up', to: '/objects?globalState=up', title: 'Filtered: up'}],
            ['down', 1, 'stroke-state-down', {word: 'down', to: '/objects?globalState=down', title: 'Filtered: down'}],
        ];
        const {container} = render(<MemoryRouter><StateRing parts={parts}/></MemoryRouter>);
        const arc = (part) => container.querySelector(`[data-arc="${part}"]`);
        const text = (part) => container.querySelector(`[data-label="${part}"] text`);
        // On a card pointed at, the whole ring a little thicker.
        expect(arc('up')).toHaveClass('[[data-card]:hover_&]:[stroke-width:10]');
        fireEvent.mouseEnter(arc('down').closest('a'));
        expect(arc('down')).toHaveStyle({strokeWidth: '13'});
        expect(text('down')).toHaveClass('underline');
        expect(arc('up').style.strokeWidth).toBe('');
        fireEvent.mouseLeave(arc('down').closest('a'));
        expect(arc('down').style.strokeWidth).toBe('');
        expect(text('down')).not.toHaveClass('underline');
        // Its label pointed at, or focused from the keyboard: its arc so too.
        fireEvent.focus(screen.getByRole('link', {name: 'Filtered: up'}));
        expect(arc('up')).toHaveStyle({strokeWidth: '13'});
    });
});

describe('StateRing long labels', () => {
    test('one line when it fits on its side of the ring; else its words wrapped, the count on the second line', () => {
        expect(labelLines('down', 75, 8)).toEqual(['down']);
        // After its comma when both halves fit; else as many words as fit first.
        expect(labelLines('down, no issue', 92, 8)).toEqual(['down,', 'no issue']);
        expect(labelLines('down, sans problème', 92, 8)).toEqual(['down, sans', 'problème']);
        // A single word too long is left whole: nothing to wrap it at.
        expect(labelLines('unprovisioned', 3, 8, 20)).toEqual(['unprovisioned']);
    });

    test('a long label drawn on two lines, read whole, the labels under it moved down', () => {
        const parts = [
            ['down', 1, 'stroke-state-down', {word: 'down'}],
            ['quiet', 1, 'stroke-line-strong', {word: 'down, sans problème'}],
            ['warn', 1, 'stroke-state-warn', {word: 'warn'}],
            ['ok', 3, 'stroke-state-up', {word: 'ok'}],
        ];
        const {container} = render(<MemoryRouter><StateRing parts={parts}/></MemoryRouter>);
        const text = (part) => container.querySelector(`[data-label="${part}"] text`);
        const lines = [...text('quiet').children];
        expect(lines.map((line) => line.textContent)).toEqual(['down, sans', ' problème 1']);
        expect(lines[1]).toHaveAttribute('dy', '9');
        expect(text('quiet').textContent).toBe('down, sans problème 1');
        // On the right of the ring both, the one under it a line further down than one line needs.
        const lineY = (part) => Number(container.querySelector(`[data-label="${part}"] polyline`).getAttribute('points').split(' ').at(-1).split(',')[1]);
        expect(lineY('warn') - lineY('quiet')).toBeGreaterThanOrEqual(11 + 9);
    });
});

describe('StateRing without labels', () => {
    test('no part labelled: a small ring, its words in it, no label drawn', () => {
        const {container} = render(
            <MemoryRouter><StateRing parts={[['up', 3, 'stroke-state-up'], ['down', 1, 'stroke-state-down']]}>
                <span>4 objects</span>
            </StateRing></MemoryRouter>,
        );
        expect(container.firstElementChild).toHaveClass('size-44');
        expect(container.querySelector('[data-ring-labels]')).toBeNull();
        expect(container.querySelector('[data-ring-words]')).toBeNull();
        expect(screen.getByText('4 objects')).toBeInTheDocument();
        expect(container.querySelectorAll('[data-arc]')).toHaveLength(2);
    });
});

describe('StateRing label links followed', () => {
    const parts = [['up', 3, 'stroke-state-up', {word: 'up', to: '/objects?globalState=up', title: 'Filtered: up'}]];
    const Where = () => <output data-testid="where">{useLocation().pathname + useLocation().search}</output>;
    const renderRing = () => render(
        <MemoryRouter initialEntries={['/']}><StateRing parts={parts}/><Where/></MemoryRouter>,
    );

    test('clicked, the page of its part opened in the app', () => {
        renderRing();
        fireEvent.click(screen.getByRole('link', {name: 'Filtered: up'}), {button: 0});
        expect(screen.getByTestId('where')).toHaveTextContent('/objects?globalState=up');
    });

    test('clicked with a modifier or another button, left to the browser: the app stays where it is', () => {
        renderRing();
        const link = screen.getByRole('link', {name: 'Filtered: up'});
        for (const init of [{ctrlKey: true}, {metaKey: true}, {shiftKey: true}, {altKey: true}, {button: 1}]) {
            const event = new MouseEvent('click', {bubbles: true, cancelable: true, ...init});
            link.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(false);
        }
        expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/);
    });
});

describe('StateRing labels measured', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.resetModules();
    });

    test('a canvas that measures: the label wrapped by the width it measures, not by a guess', async () => {
        vi.resetModules();
        // Each letter 10 units wide: "down, no issue" no longer fits on one line.
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({font: '', measureText: (text) => ({width: text.length * 10})});
        const fresh = await import('../StateRing');
        expect(fresh.labelLines('ok', 1, 8, 120)).toEqual(['ok']);
        // Guessed, about 4.4 units a letter, it would fit on one line.
        expect(labelLines('down, no issue', 92, 8, 120)).toEqual(['down, no issue']);
        expect(fresh.labelLines('down, no issue', 92, 8, 120)).toEqual(['down,', 'no issue']);
    });

    test('a canvas that measures nothing: the width guessed from the size of the letters', async () => {
        vi.resetModules();
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({font: '', measureText: () => ({width: 0})});
        const fresh = await import('../StateRing');
        expect(fresh.labelLines('down, no issue', 92, 8)).toEqual(labelLines('down, no issue', 92, 8));
    });

    test('a canvas that throws: the width guessed, the label laid out all the same', async () => {
        vi.resetModules();
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
            throw new Error('no canvas');
        });
        const fresh = await import('../StateRing');
        expect(fresh.labelLines('down', 75, 8)).toEqual(['down']);
        expect(fresh.labelLines('down, sans problème', 92, 8)).toEqual(['down, sans', 'problème']);
    });
});
