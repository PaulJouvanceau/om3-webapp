import {act, fireEvent, render, screen, within} from '@testing-library/react';
import {describe, expect, test, vi} from 'vitest';
import {FilterPopover, FilterRail} from '../FilterRail';

describe('FilterRail, a field typed in', () => {
    test('what is typed not one it takes: marked invalid, what it takes said in red under it', () => {
        render(
            <FilterRail label="Filters" facets={[]} fields={[
                {label: 'Older than', value: 'soon', onChange: vi.fn(), placeholder: '1h', invalid: true, hint: 'A duration, as 1h or 2d'},
            ]}/>,
        );
        const field = screen.getByRole('textbox', {name: 'Older than'});
        expect(field).toHaveAttribute('aria-invalid', 'true');
        expect(field).toHaveClass('border-state-down');
        const hint = screen.getByText('A duration, as 1h or 2d');
        expect(field).toHaveAttribute('aria-describedby', hint.id);
        expect(hint).toHaveClass('text-state-down');
    });
});

describe('FilterPopover, a value chosen no longer offered', () => {
    const gone = {label: 'Node', options: [], selected: ['n9'], onToggle: vi.fn(), onClear: vi.fn()};

    test('its summary says the value as chosen; opened, none offered', () => {
        const {container} = render(<FilterPopover {...gone}/>);
        expect(container.querySelector('summary')).toHaveTextContent('Noden9');
        const group = screen.getByRole('group', {name: 'Node', hidden: true});
        expect(within(group).getByText('None')).toBeInTheDocument();
        expect(within(group).queryByRole('checkbox', {hidden: true})).toBeNull();
    });
});

describe('FilterPopover, the keyboard', () => {
    test('Escape on it closed: left to the page, nothing taken', () => {
        const {container} = render(<FilterPopover label="Status" options={[{value: 'up', text: 'up'}, {value: 'down', text: 'down'}]} selected={[]} onToggle={vi.fn()}/>);
        const summary = container.querySelector('summary');
        // fireEvent tells whether the event was let through, not prevented.
        expect(fireEvent.keyDown(summary, {key: 'Escape'})).toBe(true);
    });

    test('Escape on it opened: closed, the focus back on its button, the key taken', () => {
        const {container} = render(<FilterPopover label="Status" options={[{value: 'up', text: 'up'}, {value: 'down', text: 'down'}]} selected={[]} onToggle={vi.fn()}/>);
        const details = container.querySelector('details');
        details.open = true;
        const checkbox = within(details).getByRole('checkbox', {name: 'up'});
        expect(fireEvent.keyDown(checkbox, {key: 'Escape'})).toBe(false);
        expect(details.open).toBe(false);
        expect(container.querySelector('summary')).toHaveFocus();
    });
});

describe('FilterPopover, scrolled down', () => {
    test('its arrow at the top scrolls back up by most of its height', () => {
        const {container} = render(<FilterPopover label="Status" options={[{value: 'up', text: 'up'}, {value: 'down', text: 'down'}]} selected={[]} onToggle={vi.fn()}/>);
        const details = container.querySelector('details');
        const box = container.querySelector('[data-filter="Status"] [role="group"] > div');
        Object.defineProperty(box, 'scrollHeight', {configurable: true, value: 700});
        Object.defineProperty(box, 'clientHeight', {configurable: true, value: 400});
        box.scrollBy = vi.fn();
        act(() => {
            details.open = true;
            fireEvent(details, new Event('toggle'));
        });
        box.scrollTop = 300;
        fireEvent.scroll(box);
        fireEvent.click(details.querySelector('[data-more-arrow="start"]'));
        expect(box.scrollBy).toHaveBeenCalledWith({top: -(400 - 2 * 28), behavior: 'smooth'});
    });
});
