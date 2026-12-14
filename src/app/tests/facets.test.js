import {describe, expect, test} from 'vitest';
import {exclusive, matches} from '../facets';

describe('matches', () => {
    test('a value missing is searched as empty, not as the word "undefined" nor "null"', () => {
        expect(matches('undef', undefined, 'web')).toBe(false);
        expect(matches('null', null)).toBe(false);
        expect(matches('WE', undefined, 'web')).toBe(true);
    });
});

describe('exclusive', () => {
    test('one value at most: chosen alone, the other unchosen; chosen again, none', () => {
        expect(exclusive([], 'yes')).toEqual(['yes']);
        expect(exclusive(['yes'], 'no')).toEqual(['no']);
        expect(exclusive(['no'], 'no')).toEqual([]);
    });
});
