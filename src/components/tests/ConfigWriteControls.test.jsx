import {fireEvent, render, screen} from '@testing-library/react';
import {describe, expect, test, vi} from 'vitest';
import {ForceRefusal} from '../ConfigWriteControls';

describe('ForceRefusal', () => {
    test('no refusal: nothing shown', () => {
        const {container} = render(<ForceRefusal messages={[]} lifts="root" isRoot onForce={vi.fn()}/>);
        expect(container).toBeEmptyDOMElement();
    });

    test('several refusals: each listed, root forcing them all at once', () => {
        const onForce = vi.fn();
        render(<ForceRefusal messages={['fs#1 is up', 'ip#1 is up']} lifts="root" isRoot onForce={onForce}/>);
        const items = screen.getAllByRole('listitem').map((li) => li.textContent);
        expect(items).toEqual(['fs#1 is up', 'ip#1 is up']);
        fireEvent.click(screen.getByRole('button', {name: 'Write anyway (--force)'}));
        expect(onForce).toHaveBeenCalledTimes(1);
        expect(screen.queryByText(/Only root can write it anyway/)).toBeNull();
    });

    test('one refusal: said as is, not listed; lifted by anyone, the label given', () => {
        render(<ForceRefusal messages={['exists']} lifts="anyone" isRoot={false} onForce={vi.fn()} forceLabel="Replace it"/>);
        expect(screen.getByText('exists')).toBeInTheDocument();
        expect(screen.queryByRole('listitem')).toBeNull();
        expect(screen.getByRole('button', {name: 'Replace it'})).toBeEnabled();
    });
});
