import {describe, expect, test} from 'vitest';
import {toJSON} from '../JsonCode';

describe('toJSON', () => {
    test('a value JSON has no text for, an event without data, says itself', () => {
        expect(toJSON(undefined, 0)).toBe('undefined');
        expect(toJSON({a: 1}, 0)).toBe('{"a":1}');
    });
});
