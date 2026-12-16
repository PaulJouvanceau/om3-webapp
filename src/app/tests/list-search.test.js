import {describe, expect, test} from 'vitest';
import {definedIn, filtersOf, fullTextMatch, sameFilters, withFilters} from '../list-search';

describe('the words searched over all a row shows', () => {
    test('each word in any of its values, in any order, any case', () => {
        const row = ['tank', 'system/pool/tank', 'zfs', ['n1', 'n2']];
        expect(fullTextMatch('ZFS tank', row)).toBe(true);
        expect(fullTextMatch('  tank   n2 ', row)).toBe(true);
        expect(fullTextMatch('tank lvm', row)).toBe(false);
        expect(fullTextMatch('pool/ta', row)).toBe(true);
    });

    test('no words, every row; values of nothing, none of them', () => {
        expect(fullTextMatch('', ['x'])).toBe(true);
        expect(fullTextMatch('   ', [])).toBe(true);
        expect(fullTextMatch('undefined', [undefined, null, ''])).toBe(false);
        expect(fullTextMatch('0', [0])).toBe(true);
    });

    test('a word not across two values: the values apart', () => {
        expect(fullTextMatch('ab', ['a', 'b'])).toBe(false);
    });
});

describe('the filters in the address', () => {
    const keys = ['type', 'defined'];

    test('read: the values of each facet, the words searched; none, empty', () => {
        expect(filtersOf('?type=zfs,lvm&q=tank&sel=x', keys)).toEqual({search: 'tank', chosen: {type: ['zfs', 'lvm'], defined: []}});
        expect(filtersOf('', keys)).toEqual({search: '', chosen: {type: [], defined: []}});
    });

    test('written: the other parameters kept, a filter not set not written', () => {
        const query = withFilters('?sel=tank&type=old&q=old', {search: 'web', chosen: {type: [], defined: ['object']}}, keys);
        expect(new URLSearchParams(query).get('sel')).toBe('tank');
        expect(new URLSearchParams(query).get('type')).toBeNull();
        expect(new URLSearchParams(query).get('defined')).toBe('object');
        expect(new URLSearchParams(query).get('q')).toBe('web');
        expect(withFilters('?sel=tank&q=x', {search: '  ', chosen: {type: [], defined: []}}, keys)).toBe('sel=tank');
    });

    test('the same filters: the same words, the same values in the same order', () => {
        const a = {search: 'x', chosen: {type: ['a'], defined: []}};
        expect(sameFilters(a, {search: 'x', chosen: {type: ['a'], defined: []}}, keys)).toBe(true);
        expect(sameFilters(a, {search: 'y', chosen: {type: ['a'], defined: []}}, keys)).toBe(false);
        expect(sameFilters(a, {search: 'x', chosen: {type: ['a', 'b'], defined: []}}, keys)).toBe(false);
    });

    test('where a record is defined: its object, a sec, the cluster configuration', () => {
        expect(definedIn('system/pool/tank')).toBe('object');
        expect(definedIn(undefined, 'ns/sec/stores')).toBe('sec');
        expect(definedIn('')).toBe('cluster');
    });
});
