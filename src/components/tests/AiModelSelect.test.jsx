import {fireEvent, render, screen} from '@testing-library/react';
import {describe, expect, test, vi} from 'vitest';
import AiModelSelect from '../AiModelSelect';

const MODELS = [{id: 'small', label: 'Small', ready: true}, {id: 'big', label: 'Big', ready: false}];

describe('AiModelSelect', () => {
    test('offers the ready models, shows the others, and selects the one chosen', () => {
        const selectModel = vi.fn();
        render(<AiModelSelect chat={{models: MODELS, model: 'small', selectModel}}/>);
        const select = screen.getByRole('combobox');
        expect(select).toHaveValue('small');
        expect(screen.getByRole('option', {name: 'Big'})).toBeDisabled();
        fireEvent.change(select, {target: {value: 'small'}});
        expect(selectModel).toHaveBeenCalledWith('small');
    });

    test('shows nothing while the agent offers no model, or no model is chosen', () => {
        const {container, rerender} = render(<AiModelSelect chat={{models: null, model: 'small'}}/>);
        expect(container).toBeEmptyDOMElement();
        rerender(<AiModelSelect chat={{models: MODELS, model: null}}/>);
        expect(container).toBeEmptyDOMElement();
    });
});
