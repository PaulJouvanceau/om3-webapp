import React from 'react';
import {act, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, onTestFinished, test, vi} from 'vitest';
import {FilterPopover, FilterRail, FilterToolbar} from '../FilterRail';

// A phone: the filters folded under their button.
vi.mock('../../ui/lib/media', async (importOriginal) => ({
    ...(await importOriginal()),
    useMediaQuery: vi.fn((query) => query.includes('max-width')),
}));

const facet = (selected) => ({
    label: 'Status', options: [{value: 'up', text: 'up'}, {value: 'down', text: 'down'}],
    selected, onToggle: vi.fn(), onClear: vi.fn(),
});

describe('FilterToolbar, folded', () => {
    test('nothing filtered: its button says nothing more', () => {
        render(<FilterToolbar facets={[facet([])]} search="" onSearch={vi.fn()} searchLabel="Name"/>);
        const button = screen.getByRole('button', {name: 'Show filters'});
        expect(button).toHaveAttribute('aria-expanded', 'false');
        expect(button).not.toHaveClass('border-accent');
    });

    test('folded while filtering, its button says how many filters are on, in the accent', () => {
        render(
            <FilterToolbar facets={[facet(['down']), facet([])]} search=" web " onSearch={vi.fn()} searchLabel="Name" active={1}>
                <input type="checkbox" aria-label="Problems only" defaultChecked/>
            </FilterToolbar>
        );
        // A facet chosen, the words searched, the checkbox of the list: three.
        const button = screen.getByRole('button', {name: 'Show filters · 3 on'});
        expect(button).toHaveClass('border-accent', 'bg-accent-soft');
        expect(button).toHaveTextContent('3');
        fireEvent.click(button);
        expect(screen.getByRole('button', {name: 'Hide filters · 3 on'})).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByRole('checkbox', {name: 'Problems only'})).toBeInTheDocument();
    });
});

/*
 * On a phone no scrollbar shows: a popover taller than its room, cut at a rule between
 * its sections, was taken for all of it. Faded out at an edge more values lie past, an
 * arrow there scrolling to them. jsdom lays nothing out: the heights given.
 */
describe('FilterPopover, taller than its room', () => {
    const sized = (box, {scrollHeight, clientHeight, scrollTop = 0}) => {
        Object.defineProperty(box, 'scrollHeight', {configurable: true, value: scrollHeight});
        Object.defineProperty(box, 'clientHeight', {configurable: true, value: clientHeight});
        box.scrollTop = scrollTop;
    };
    const open = () => {
        const {container} = render(<FilterPopover {...facet([])}/>);
        const details = container.querySelector('details');
        const box = container.querySelector('[data-filter="Status"] [role="group"] > div');
        return {details, box, arrows: () => [...container.querySelectorAll('[data-more-arrow]')].map((a) => a.dataset.moreArrow)};
    };

    afterEach(() => {
        vi.restoreAllMocks();
    });

    test('opened, more values below: faded at its bottom, an arrow there; none above', () => {
        const {details, box, arrows} = open();
        sized(box, {scrollHeight: 700, clientHeight: 400});
        act(() => {
            details.open = true;
            fireEvent(details, new Event('toggle'));
        });
        expect(box).toHaveAttribute('data-more-end');
        expect(box).not.toHaveAttribute('data-more-start');
        expect(box.style.maskImage).toBe('linear-gradient(to bottom, #000 0, #000 calc(100% - 28px), transparent 100%)');
        expect(arrows()).toEqual(['end']);
    });

    test('scrolled to its end: faded at its top, the arrow there; all of it fitting, none', () => {
        const {details, box, arrows} = open();
        sized(box, {scrollHeight: 700, clientHeight: 400});
        act(() => {
            details.open = true;
            fireEvent(details, new Event('toggle'));
        });
        sized(box, {scrollHeight: 700, clientHeight: 400, scrollTop: 300});
        fireEvent.scroll(box);
        expect(box).toHaveAttribute('data-more-start');
        expect(box).not.toHaveAttribute('data-more-end');
        expect(arrows()).toEqual(['start']);
        sized(box, {scrollHeight: 400, clientHeight: 400});
        fireEvent.scroll(box);
        expect(box).not.toHaveAttribute('data-more-start');
        expect(box.style.maskImage).toBe('');
        expect(arrows()).toEqual([]);
    });

    test('no taller than the room under it on the screen as seen, Safari\'s bars shown, read again as they come and go', () => {
        // jsdom has none: the screen as seen given, before the popover listens to it.
        const viewport = new EventTarget();
        viewport.height = 560;
        Object.defineProperty(window, 'visualViewport', {configurable: true, value: viewport});
        onTestFinished(() => {
            delete window.visualViewport;
        });
        const {details, box} = open();
        vi.spyOn(box, 'getBoundingClientRect').mockReturnValue({top: 180});
        // Closed, it has no room to measure: its cap alone.
        expect(box.style.maxHeight).toBe('18rem');
        act(() => {
            details.open = true;
            fireEvent(details, new Event('toggle'));
        });
        // 560 seen, 180 above it, 12 kept under it.
        expect(box.style.maxHeight).toBe('min(18rem, 368px)');
        viewport.height = 664;
        act(() => viewport.dispatchEvent(new Event('resize')));
        expect(box.style.maxHeight).toBe('min(18rem, 472px)');
        // However little the room, a few values seen.
        viewport.height = 250;
        act(() => viewport.dispatchEvent(new Event('resize')));
        expect(box.style.maxHeight).toBe('min(18rem, 160px)');
    });

    test('kept on a 390px phone: moved left to end at the gutter of the page, no wider than the screen less its gutters', () => {
        // jsdom lays nothing out: the screen, where its button is and how wide it is given.
        vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390);
        const {details} = open();
        const frame = details.querySelector('[role="group"]');
        const at = (left, width) => {
            vi.spyOn(details, 'getBoundingClientRect').mockReturnValue({left, top: 0});
            Object.defineProperty(frame, 'offsetWidth', {configurable: true, value: width});
        };
        // Closed, nothing measured: under its button, as laid out.
        expect(frame.style.left).toBe('');
        // The third button of the row, at 227: its 176px would end at 403, past 390.
        at(227, 176);
        act(() => {
            details.open = true;
            fireEvent(details, new Event('toggle'));
        });
        // Ends at 374, 16 from the edge: 29px to the left of its button.
        expect(frame.style.left).toBe('-29px');
        expect(frame.style.maxWidth).toBe('358px');
        // Room enough on its right: under its button.
        at(16, 181);
        act(() => window.dispatchEvent(new Event('resize')));
        expect(frame.style.left).toBe('0px');
        // Wider than the screen: its width that of the screen less its gutters, from the gutter on the left.
        at(120, 500);
        act(() => window.dispatchEvent(new Event('resize')));
        expect(frame.style.left).toBe('-104px');
    });

    test('its arrow scrolls by most of its height, a value of before still seen; out of the reading, not a stop of the keyboard', () => {
        const {details, box} = open();
        sized(box, {scrollHeight: 700, clientHeight: 400});
        box.scrollBy = vi.fn();
        act(() => {
            details.open = true;
            fireEvent(details, new Event('toggle'));
        });
        const arrow = details.querySelector('[data-more-arrow="end"]');
        expect(arrow).toHaveAttribute('aria-hidden', 'true');
        expect(arrow).toHaveAttribute('tabindex', '-1');
        fireEvent.click(arrow);
        expect(box.scrollBy).toHaveBeenCalledWith({top: 400 - 2 * 28, behavior: 'smooth'});
    });

    test('no smooth scroll in the browser: its arrow scrolls all the same, by as much', () => {
        const {details, box} = open();
        sized(box, {scrollHeight: 700, clientHeight: 400});
        box.scrollBy = undefined;
        act(() => {
            details.open = true;
            fireEvent(details, new Event('toggle'));
        });
        fireEvent.click(details.querySelector('[data-more-arrow="end"]'));
        expect(box.scrollTop).toBe(400 - 2 * 28);
    });

    test('resized, its content or its values changing its size: measured again, kept on the screen; let go once closed', () => {
        // Every observer told its box was resized, as a browser tells them.
        const observers = new Set();
        vi.stubGlobal('ResizeObserver', class {
            constructor(callback) {
                this.callback = callback;
            }

            observe() {
                observers.add(this.callback);
            }

            disconnect() {
                observers.delete(this.callback);
            }
        });
        onTestFinished(() => vi.unstubAllGlobals());
        vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390);
        const {container, unmount} = render(<FilterPopover {...facet([])}/>);
        const details = container.querySelector('details');
        const box = container.querySelector('[data-filter="Status"] [role="group"] > div');
        const frame = details.querySelector('[role="group"]');
        vi.spyOn(details, 'getBoundingClientRect').mockReturnValue({left: 16, top: 0});
        Object.defineProperty(frame, 'offsetWidth', {configurable: true, value: 100});
        sized(box, {scrollHeight: 400, clientHeight: 400});
        act(() => {
            details.open = true;
            fireEvent(details, new Event('toggle'));
        });
        expect(box).not.toHaveAttribute('data-more-end');
        expect(frame.style.left).toBe('0px');
        expect(observers.size).toBe(2);
        // More values than room now, and wider: faded at its bottom, moved left.
        sized(box, {scrollHeight: 700, clientHeight: 400});
        Object.defineProperty(frame, 'offsetWidth', {configurable: true, value: 380});
        act(() => observers.forEach((callback) => callback()));
        expect(box).toHaveAttribute('data-more-end');
        expect(frame.style.left).toBe('0px');
        expect(frame.style.maxWidth).toBe('358px');
        unmount();
        expect(observers.size).toBe(0);
    });
});

describe('FilterRail, the values', () => {
    test('a mark against the left edge of its box, at the level of the words of a value of none', () => {
        const values = (label, mark) => ({
            label, options: [{value: 'a', text: 'a', mark}, {value: 'b', text: 'b', mark}],
            selected: [], counts: {a: 1, b: 1}, onToggle: vi.fn(), onClear: vi.fn(),
        });
        render(<FilterRail label="Filters" facets={[values('Status', <span>■</span>), values('Node')]}/>);
        const marks = document.querySelectorAll('[data-facet="Status"] button [data-mark]');
        expect(marks).toHaveLength(2);
        for (const mark of marks) expect(mark).toHaveClass('[&>*]:justify-start');
        // A value of none: its words first, no room before them.
        expect(document.querySelector('[data-facet="Node"] button [data-mark]')).toBeNull();
    });
});
