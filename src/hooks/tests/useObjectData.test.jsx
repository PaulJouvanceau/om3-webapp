import {act, renderHook} from '@testing-library/react';
import {describe, test, expect, beforeEach, afterEach} from 'vitest';
import {useObjectData} from '../useObjectData';
import useEventStore from '../useEventStore';

describe('useObjectData', () => {
    let original;

    beforeEach(() => {
        original = useEventStore.getState();
    });

    afterEach(() => {
        useEventStore.setState(original, true);
    });

    test('an object deleted while shown: said gone, not as it was; the same value each time', () => {
        useEventStore.setState({
            objectStatus: {'ns1/svc/web': {avail: 'up', frozen: 'frozen'}},
            objectInstanceStatus: {'ns1/svc/web': {n1: {frozen_at: '2026-10-10T10:00:00Z'}}},
        });
        const {result, rerender} = renderHook(() => useObjectData('ns1/svc/web'));
        expect(result.current).toMatchObject({avail: 'up', isFrozen: true, hasAnyNodeFrozen: true});

        act(() => useEventStore.setState({objectStatus: {}, objectInstanceStatus: {}}));
        const gone = result.current;
        expect(gone).toEqual({
            avail: 'n/a', frozen: 'unfrozen', globalExpect: null, isNotProvisioned: false,
            isFrozen: false, hasAnyNodeFrozen: false, rawStatus: undefined,
        });
        rerender();
        expect(result.current).toBe(gone);
    });
});
