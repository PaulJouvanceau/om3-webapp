import {act, renderHook, waitFor} from '@testing-library/react';
import {beforeEach, describe, expect, test, vi} from 'vitest';
import {readClusterStatus} from '../clusterStatusOnce';
import {useMenuState} from '../useSidebarAlerts';
import {useClusterNodeOrder} from '../useClusterNodeOrder';

vi.mock('../clusterStatusOnce', () => ({readClusterStatus: vi.fn()}));

describe('useClusterNodeOrder', () => {
    beforeEach(() => {
        vi.mocked(readClusterStatus).mockReset();
        useMenuState.setState({clusterConfig: undefined});
    });

    test('reads the order in the cluster status until the menu stream tells it', async () => {
        vi.mocked(readClusterStatus).mockResolvedValue({cluster: {config: {nodes: ['n2', 'n1']}}});
        const {result} = renderHook(() => useClusterNodeOrder());
        expect(result.current).toBeNull();
        await waitFor(() => expect(result.current).toEqual(['n2', 'n1']));
        act(() => useMenuState.setState({clusterConfig: {nodes: ['n1']}}));
        expect(result.current).toEqual(['n1']);
    });

    test('takes the live order without reading the status', () => {
        useMenuState.setState({clusterConfig: {nodes: ['a', 'b']}});
        const {result} = renderHook(() => useClusterNodeOrder());
        expect(result.current).toEqual(['a', 'b']);
        expect(readClusterStatus).not.toHaveBeenCalled();
    });

    test('is null when the status holds no node list', async () => {
        vi.mocked(readClusterStatus).mockResolvedValue({cluster: {}});
        const {result} = renderHook(() => useClusterNodeOrder());
        await waitFor(() => expect(readClusterStatus).toHaveBeenCalled());
        await act(async () => {});
        expect(result.current).toBeNull();
    });

    test('is null and reads nothing when disabled', () => {
        useMenuState.setState({clusterConfig: {nodes: ['a']}});
        const {result} = renderHook(() => useClusterNodeOrder(false));
        expect(result.current).toBeNull();
        expect(readClusterStatus).not.toHaveBeenCalled();
    });

    test('drops a read answered after unmount', async () => {
        let resolve;
        vi.mocked(readClusterStatus).mockReturnValue(new Promise((r) => (resolve = r)));
        const {result, unmount} = renderHook(() => useClusterNodeOrder());
        unmount();
        await act(async () => resolve({cluster: {config: {nodes: ['x']}}}));
        expect(result.current).toBeNull();
    });
});
