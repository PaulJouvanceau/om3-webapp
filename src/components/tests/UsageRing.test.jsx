import {render, screen} from '@testing-library/react';
import '@testing-library/jest-dom';
import {describe, expect, test} from 'vitest';
import {UsageRing} from '../UsageRing';

describe('UsageRing', () => {
    test('a size unknown: a dash for the share, no percentage made up, the track alone', () => {
        render(<UsageRing used={0} size={undefined} label="u" usedText="0 used" freeText="? free"/>);
        const group = screen.getByRole('group', {name: 'u'});
        expect(group.firstChild).toHaveTextContent(/^–$/);
        expect(group).not.toHaveTextContent('%');
        expect(document.querySelectorAll('circle')).toHaveLength(1);
    });
});
