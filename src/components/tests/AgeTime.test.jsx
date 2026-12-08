import {render} from '@testing-library/react';
import {describe, test, expect} from 'vitest';
import {AgeTime, ZERO_DATE, formatAge} from '../AgeTime';

describe('formatAge', () => {
    test('no time, or the zero time a daemon reports for one that never happened: a dash', () => {
        expect(formatAge(undefined, 'en')).toBe('–');
        expect(formatAge('', 'en')).toBe('–');
        expect(formatAge(ZERO_DATE, 'en')).toBe('–');
    });

    test('a time: how long ago, in words', () => {
        const twoDaysAgo = new Date(Date.now() - 2 * 86400000).toISOString();
        expect(formatAge(twoDaysAgo, 'en')).toMatch(/2 days ago/);
    });
});

describe('AgeTime', () => {
    test('the zero time: a dash, no time element', () => {
        const {container} = render(<AgeTime value={ZERO_DATE}/>);
        expect(container).toHaveTextContent(/^–$/);
        expect(container.querySelector('time')).toBeNull();
    });
});
