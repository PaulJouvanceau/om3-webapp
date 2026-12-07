import {render, screen, within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {vi} from 'vitest';
import {ClusterTombstones, groupTombstones} from '../ClusterTombstones';
import useEventStore from '../../hooks/useEventStore';

/** A record of the daemon telling no more than its orchestration and path. */
const bare = (path, extra = {}) => ({orchestration_id: `orch-${path}`, path, kind: 'deleted', ...extra});

describe('groupTombstones, records telling only part of it', () => {
    test('no node, no holders, no moments: a line still, none of them made up', () => {
        expect(groupTombstones([bare('prod/svc/web')])).toEqual([{
            key: 'orch-prod/svc/web\u0000prod/svc/web',
            path: 'prod/svc/web',
            kind: 'deleted',
            orchestrationId: 'orch-prod/svc/web',
            objectId: undefined,
            nodes: [],
            holders: [],
            version: undefined,
            deletedAt: undefined,
        }]);
    });

    test('the moments one record tells kept over a record of the same delete telling none', () => {
        const [line] = groupTombstones([
            bare('prod/svc/web', {node: 'n1', version: '2026-11-20T09:00:00Z', deleted_at: '2026-11-20T09:05:00Z'}),
            bare('prod/svc/web', {node: 'n2'}),
        ]);
        expect(line).toMatchObject({nodes: ['n1', 'n2'], version: '2026-11-20T09:00:00Z', deletedAt: '2026-11-20T09:05:00Z'});
    });

    test('lines with no moment of their delete after those with one, then by path', () => {
        const lines = groupTombstones([
            bare('prod/svc/b'),
            bare('prod/svc/c', {deleted_at: '2026-11-20T09:05:00Z'}),
            bare('prod/svc/a'),
        ]);
        expect(lines.map((l) => l.path)).toEqual(['prod/svc/c', 'prod/svc/a', 'prod/svc/b']);
    });
});

describe('ClusterTombstones, a record of no node', () => {
    beforeEach(() => {
        localStorage.setItem('authToken', 'tok');
        useEventStore.setState({objectStatus: {}});
        global.fetch = vi.fn(async () => new Response(JSON.stringify({items: [bare('prod/svc/web', {holders: []})]}),
            {status: 200, headers: {'Content-Type': 'application/json'}}));
    });

    afterEach(() => {
        localStorage.clear();
    });

    test('recorded by no node told: a dash', async () => {
        render(<MemoryRouter><ClusterTombstones/></MemoryRouter>);
        const table = await screen.findByRole('table', {name: 'Tombstones'});
        const cells = within(table.querySelector('[data-tombstone="prod/svc/web"]')).getAllByRole('cell').map((c) => c.textContent);
        expect(cells[4]).toBe('–');
    });
});
