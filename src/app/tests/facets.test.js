import {describe, expect, test} from 'vitest';
import {matches} from '../facets';

describe('matches', () => {
    test('a value missing is searched as empty, not as the word "undefined" nor "null"', () => {
        expect(matches('undef', undefined, 'web')).toBe(false);
        expect(matches('null', null)).toBe(false);
        expect(matches('WE', undefined, 'web')).toBe(true);
    });
});
