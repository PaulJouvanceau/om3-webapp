import {renderHook, waitFor} from '@testing-library/react';
import {beforeEach, describe, expect, test, vi} from 'vitest';
import {readClusterStatus} from '../clusterStatusOnce';
import {useApiNode} from '../useApiNode';

vi.mock('../clusterStatusOnce', () => ({readClusterStatus: vi.fn()}));

describe('useApiNode', () => {
    beforeEach(() => vi.mocked(readClusterStatus).mockReset());

    test('is undefined while read, then the node serving the api', async () => {
        vi.mocked(readClusterStatus).mockResolvedValue({daemon: {nodename: 'n1'}});
        const {result} = renderHook(() => useApiNode());
        expect(result.current).toBeUndefined();
        await waitFor(() => expect(result.current).toBe('n1'));
    });

    test('is null when the status could not be read', async () => {
        vi.mocked(readClusterStatus).mockResolvedValue(null);
        const {result} = renderHook(() => useApiNode());
        await waitFor(() => expect(result.current).toBeNull());
    });
});
