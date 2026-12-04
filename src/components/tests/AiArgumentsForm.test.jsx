import {fireEvent, render, screen} from '@testing-library/react';
import {describe, expect, test, vi} from 'vitest';
import AiArgumentsForm, {argumentsOf, compileSchema, draftOf, formFields, schemaErrors} from '../AiArgumentsForm';

describe('the drafts and arguments of the form', () => {
    test('a boolean: checked only when true', () => {
        const field = {name: 'force', kind: 'boolean'};
        expect(draftOf(field, true)).toBe(true);
        expect(draftOf(field, 'yes')).toBe(false);
        expect(draftOf(field, undefined)).toBe(false);
    });

    test('a JSON value: parsed back, an invalid text an error, an empty one left unset', () => {
        const fields = [{name: 'env', kind: 'json'}];
        expect(argumentsOf(fields, {env: '{"a": 1}'}, {})).toEqual({args: {env: {a: 1}}, errors: {}});
        expect(argumentsOf(fields, {env: '{a: 1'}, {})).toEqual({args: {}, errors: {env: 'Valid JSON is required.'}});
        expect(argumentsOf(fields, {env: '  '}, {env: {a: 1}})).toEqual({args: {}, errors: {}});
    });
});

describe('the validation by the input schema', () => {
    test('a schema that cannot be compiled: no validator, nothing said by it', () => {
        expect(compileSchema(null)).toBeNull();
        expect(compileSchema({type: 12})).toBeNull();
        expect(schemaErrors(null, {})).toEqual({});
    });

    test('a property missing or not declared: said on its field; another error under its path', () => {
        const validate = compileSchema({
            $schema: 'https://json-schema.org/draft/2020-12/schema',
            type: 'object',
            properties: {path: {type: 'string'}, count: {type: 'integer'}},
            required: ['path'],
            additionalProperties: false,
        });
        expect(schemaErrors(validate, {count: 1, extra: true})).toEqual({
            path: 'A value is required.',
            extra: 'must NOT have additional properties',
        });
        expect(schemaErrors(validate, {path: 'a', count: 'x'})).toEqual({count: 'must be integer'});
        expect(schemaErrors(validate, {path: 'a'})).toEqual({});
    });

    test('an error of the whole arguments: under no field', () => {
        const validate = compileSchema({type: 'object', minProperties: 2});
        expect(schemaErrors(validate, {})).toEqual({'': 'must NOT have fewer than 2 properties'});
    });
});

describe('AiArgumentsForm', () => {
    const schema = {
        type: 'object',
        properties: {
            mode: {type: 'string', enum: ['fast', 'safe'], description: 'How to run.'},
            level: {type: 'string', enum: ['low', 'high']},
        },
        required: ['level'],
    };

    test('a value among a list: picked from it, empty allowed only when not required', () => {
        const onChange = vi.fn();
        const fields = formFields(schema, {mode: 'fast', level: 'low'});
        expect(fields.map((f) => f.kind)).toEqual(['enum', 'enum']);
        render(<AiArgumentsForm fields={fields} drafts={{mode: 'fast', level: 'low'}} errors={{}} onChange={onChange}/>);
        const [mode, level] = screen.getAllByRole('combobox');
        expect([...mode.options].map((o) => o.value)).toEqual(['', 'fast', 'safe']);
        expect([...level.options].map((o) => o.value)).toEqual(['low', 'high']);
        expect(level).toHaveAttribute('aria-required', 'true');
        expect(screen.getByText('How to run.')).toBeInTheDocument();
        fireEvent.change(mode, {target: {value: 'safe'}});
        expect(onChange).toHaveBeenCalledWith('mode', 'safe');
    });

    test('an error of no field: shown as an alert under the form', () => {
        render(<AiArgumentsForm fields={[]} drafts={{}} errors={{'': 'must NOT have fewer than 2 properties'}} onChange={vi.fn()}/>);
        expect(screen.getByRole('alert')).toHaveTextContent('must NOT have fewer than 2 properties');
    });
});
