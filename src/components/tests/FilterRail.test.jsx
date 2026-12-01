import React from 'react';
import {act, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, onTestFinished, test, vi} from 'vitest';
import {FilterPopover, FilterToolbar} from '../FilterRail';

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
});
