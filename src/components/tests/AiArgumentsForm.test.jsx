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

describe('the fields of a schema, and the values they give back', () => {
    test('a type that may be null: the type besides; a list of texts as lines, of anything else as JSON', () => {
        const fields = formFields({
            type: 'object',
            properties: {
                name: {type: ['null', 'string']},
                tags: {type: 'array', items: {type: 'string'}},
                ports: {type: 'array', items: {type: 'integer'}},
            },
        }, {});
        expect(fields.map((f) => [f.name, f.kind])).toEqual([['name', 'string'], ['tags', 'lines'], ['ports', 'json']]);
    });

    test('a schema of no properties nor list of the required: the arguments of the call, none required', () => {
        expect(formFields({type: 'object', required: 'path'}, {path: 'a', count: 2}).map((f) => [f.name, f.kind, f.required]))
            .toEqual([['path', 'json', false], ['count', 'json', false]]);
    });

    test('a value not of the kind of its control: shown as JSON', () => {
        expect(draftOf({kind: 'lines'}, 'a')).toBe('"a"');
        expect(draftOf({kind: 'string'}, {a: 1})).toBe('{"a":1}');
        expect(draftOf({kind: 'lines'}, ['a', 'b'])).toBe('a\nb');
    });

    test('a box left unticked the call did not set: unset; one it set: false', () => {
        const fields = [{name: 'force', kind: 'boolean'}];
        expect(argumentsOf(fields, {force: false}, {})).toEqual({args: {}, errors: {}});
        expect(argumentsOf(fields, {force: false}, {force: true})).toEqual({args: {force: false}, errors: {}});
        expect(argumentsOf(fields, {force: true}, {})).toEqual({args: {force: true}, errors: {}});
    });

    test('a number: left empty unset, not a number an error, else the number', () => {
        const fields = [{name: 'count', kind: 'number'}];
        expect(argumentsOf(fields, {count: ' '}, {count: 2})).toEqual({args: {}, errors: {}});
        expect(argumentsOf(fields, {count: 'many'}, {})).toEqual({args: {}, errors: {count: 'A number is required.'}});
        expect(argumentsOf(fields, {count: '3'}, {})).toEqual({args: {count: 3}, errors: {}});
    });

    test('lines: none, and none set by the call, unset; none where the call set some, an empty list', () => {
        const fields = [{name: 'tags', kind: 'lines'}];
        expect(argumentsOf(fields, {tags: '\n '}, {})).toEqual({args: {}, errors: {}});
        expect(argumentsOf(fields, {tags: ''}, {tags: ['a']})).toEqual({args: {tags: []}, errors: {}});
        expect(argumentsOf(fields, {tags: 'a\n\nb'}, {})).toEqual({args: {tags: ['a', 'b']}, errors: {}});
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

    test('a box: ticked and unticked as told, its error under it', () => {
        const onChange = vi.fn();
        const fields = formFields({type: 'object', properties: {force: {type: 'boolean'}}}, {});
        render(<AiArgumentsForm fields={fields} drafts={{force: false}} errors={{force: 'must be boolean'}} onChange={onChange}/>);
        fireEvent.click(screen.getByRole('checkbox', {name: 'force'}));
        expect(onChange).toHaveBeenCalledWith('force', true);
        expect(screen.getByText('must be boolean')).toBeInTheDocument();
    });

    test('an error of no field: shown as an alert under the form', () => {
        render(<AiArgumentsForm fields={[]} drafts={{}} errors={{'': 'must NOT have fewer than 2 properties'}} onChange={vi.fn()}/>);
        expect(screen.getByRole('alert')).toHaveTextContent('must NOT have fewer than 2 properties');
    });
});
