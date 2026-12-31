import {render, renderHook, act} from '@testing-library/react';
import {describe, test, expect, beforeEach, afterEach, vi} from 'vitest';
import useSidebarAlerts, {
    MenuStateFeed,
    slicesOf,
    useMenuState,
    applySidebarEvent,
    objectsAlert,
    volMonitors,
    ofClusterNodes,
    heartbeatAlert,
    nodesAlert,
    SIDEBAR_EVENTS_URL,
    SIDEBAR_FLUSH_MS,
    SIDEBAR_RECONNECT_MS,
    SIDEBAR_USAGE_REFRESH_MS,
} from '../useSidebarAlerts';
import {URL_NETWORK, URL_POOL} from '../../config/apiPath.js';
import {EVENT_STREAM_HEARTBEAT_TIMEOUT} from '../../config/eventStream.js';
import {endSession} from '../../app/session-end';
import useEventStore from '../useEventStore.js';
import logger from '../../utils/logger.js';

const {sources} = vi.hoisted(() => ({sources: []}));

// The pools and networks polled: their lists, as the daemon answers them.
const answer = (body, status = 200) => Promise.resolve({ok: status < 300, status, json: async () => body});
const usageCalls = () => fetch.mock.calls.filter(([url]) => url === URL_POOL || url === URL_NETWORK);
vi.mock('event-source-polyfill', () => ({
    EventSourcePolyfill: vi.fn().mockImplementation(function (url, options) {
        this.url = url;
        this.options = options;
        this.listeners = {};
        this.closed = false;
        this.addEventListener = (type, listener) => {
            this.listeners[type] = listener;
        };
        this.close = () => {
            this.closed = true;
        };
        this.emit = (type, data) => this.listeners[type]?.({data: JSON.stringify(data)});
        sources.push(this);
    }),
}));
vi.mock('../../utils/logger.js', () => ({default: {warn: vi.fn(), error: vi.fn(), debug: vi.fn(), info: vi.fn()}}));
// The tray it hands the orchestrations to, tested with the tracker.
const {observeOrchestration, observeMonitors, followRunningOrchestrations} = vi.hoisted(() => ({
    observeOrchestration: vi.fn(),
    observeMonitors: vi.fn(),
    followRunningOrchestrations: vi.fn(() => Promise.resolve()),
}));
vi.mock('../../app/action-tracker', () => ({observeOrchestration, observeMonitors, followRunningOrchestrations}));

describe('objectsAlert', () => {
    test('none while no actor is down and no object warns', () => {
        expect(objectsAlert({})).toBeNull();
        expect(objectsAlert({'ns1/svc/a': {avail: 'up', overall: 'up'}, 'ns1/cfg/c': {avail: 'n/a', overall: 'n/a'}})).toBeNull();
    });

    test('red when an actor, a svc or a vol, is down, whatever warns', () => {
        expect(objectsAlert({
            'ns1/svc/a': {avail: 'down', overall: 'down'},
            web: {avail: 'up', overall: 'warn'},
        })).toEqual({level: 'down', text: '1 object down'});
        expect(objectsAlert({'ns1/vol/v': {avail: 'down'}, 'ns1/vol/w': {avail: 'down'}}))
            .toEqual({level: 'down', text: '2 objects down'});
    });

    test('orange when an object is overall warn and no actor is down', () => {
        expect(objectsAlert({'ns1/svc/a': {avail: 'up', overall: 'warn'}, 'ns1/sec/s': {avail: 'n/a', overall: 'warn'}}))
            .toEqual({level: 'warn', text: '2 objects in warn'});
    });

    test('a vol down raises red under a child up, nothing when its children are down too', () => {
        const objects = {'ns1/vol/v': {avail: 'down', overall: 'down'}};
        const monitorsOf = (child) => (path) => volMonitors({'ns1/vol/v': {n1: {'ns1/svc/s': child}, n2: {'ns1/svc/s': child}}}, path);
        expect(objectsAlert(objects, monitorsOf('up'))).toEqual({level: 'down', text: '1 object down'});
        expect(objectsAlert(objects, monitorsOf('down'))).toBeNull();
        // Its children no objects, or none: no alert; its monitors not known yet: red.
        expect(objectsAlert(objects, monitorsOf('undef'))).toBeNull();
        expect(objectsAlert(objects, (path) => volMonitors({'ns1/vol/v': {n1: {}}}, path))).toBeNull();
        expect(objectsAlert(objects, () => [])).toEqual({level: 'down', text: '1 object down'});
    });

    test('a down object that is no actor, a cfg say, raises nothing red', () => {
        expect(objectsAlert({'ns1/cfg/c': {avail: 'down'}, cluster: {avail: 'down'}, 'ns1/': {avail: 'down'}})).toBeNull();
    });
});

describe('applySidebarEvent', () => {
    test('keeps the configuration of each node, for the views of the nodes to read again as it changes', () => {
        const state = {objects: {}, nodeStatus: {}, heartbeatStatus: {}, volChildren: {}, clusterConfig: null, nodeConfig: {}};
        applySidebarEvent(state, 'NodeConfigUpdated', {node: 'n1', node_config: {env: 'TST', labels: {}}});
        applySidebarEvent(state, 'NodeConfigUpdated', {labels: {node: 'n2'}, node_config: {env: 'PRD'}});
        applySidebarEvent(state, 'NodeConfigUpdated', {node: 'n3'});
        expect(state.nodeConfig).toEqual({n1: {env: 'TST', labels: {}}, n2: {env: 'PRD'}});
    });

    test('keeps the orchestration each monitor runs, of an instance or of a node, for the actions tray', () => {
        const state = {objects: {}, nodeStatus: {}, heartbeatStatus: {}, volChildren: {}, clusterConfig: null, orchestrations: {}};
        const monitor = {global_expect: 'started', orchestration_id: 'o1', global_expect_updated_at: '2026-11-24T10:00:00Z', state: 'ready'};
        applySidebarEvent(state, 'InstanceMonitorUpdated', {path: 'ns/svc/a', node: 'n1', instance_monitor: monitor});
        applySidebarEvent(state, 'InstanceMonitorUpdated', {path: 'ns/svc/a', node: 'n2', instance_monitor: {...monitor, orchestration_is_done: true}});
        applySidebarEvent(state, 'InstanceMonitorUpdated', {path: 'ns/svc/b', node: 'n1', instance_monitor: monitor});
        applySidebarEvent(state, 'NodeMonitorUpdated', {labels: {node: 'n2'}, node_monitor: {global_expect: 'drained', orchestration_id: 'o2'}});
        expect(state.orchestrations).toEqual({
            'n1:ns/svc/a': {path: 'ns/svc/a', node: 'n1', globalExpect: 'started', orchestrationId: 'o1', since: '2026-11-24T10:00:00Z', done: false},
            'n2:ns/svc/a': {path: 'ns/svc/a', node: 'n2', globalExpect: 'started', orchestrationId: 'o1', since: '2026-11-24T10:00:00Z', done: true},
            'n1:ns/svc/b': {path: 'ns/svc/b', node: 'n1', globalExpect: 'started', orchestrationId: 'o1', since: '2026-11-24T10:00:00Z', done: false},
            n2: {node: 'n2', globalExpect: 'drained', orchestrationId: 'o2', since: null, done: false},
        });
        // An instance gone, an object deleted: their monitors with them.
        applySidebarEvent(state, 'InstanceMonitorDeleted', {path: 'ns/svc/a', node: 'n2'});
        applySidebarEvent(state, 'ObjectDeleted', {path: 'ns/svc/b'});
        expect(Object.keys(state.orchestrations)).toEqual(['n1:ns/svc/a', 'n2']);
    });

    test('a monitor saying nothing of an orchestration: none, not done', () => {
        const state = {objects: {}, nodeStatus: {}, heartbeatStatus: {}, volChildren: {}, clusterConfig: null, orchestrations: {}};
        applySidebarEvent(state, 'InstanceMonitorUpdated', {path: 'ns/svc/a', node: 'n1', instance_monitor: {state: 'idle'}});
        applySidebarEvent(state, 'NodeMonitorUpdated', {node: 'n1'});
        expect(state.orchestrations).toEqual({
            'n1:ns/svc/a': {path: 'ns/svc/a', node: 'n1', globalExpect: null, orchestrationId: null, since: null, done: false},
            n1: {node: 'n1', globalExpect: null, orchestrationId: null, since: null, done: false},
        });
    });

    test('applies object, node and heartbeat events, and object deletions', () => {
        const state = {objects: {}, nodeStatus: {}, nodeAgent: {}, heartbeatStatus: {}, volChildren: {}, clusterConfig: null};
        applySidebarEvent(state, 'ObjectStatusUpdated', {path: 'a', object_status: {avail: 'up'}});
        applySidebarEvent(state, 'ObjectStatusUpdated', {labels: {path: 'b'}, object_status: {avail: 'down'}});
        applySidebarEvent(state, 'NodeStatusUpdated', {node: 'n1', node_status: {frozen_at: 'x'}});
        applySidebarEvent(state, 'NodeAgentUpdated', {node: 'n1', agent: {version: 'v3.0.1', config_compat: 3}});
        applySidebarEvent(state, 'DaemonHeartbeatUpdated', {labels: {node: 'n1'}, heartbeat: {streams: []}});
        applySidebarEvent(state, 'ObjectDeleted', {path: 'b'});
        applySidebarEvent(state, 'Unknown', {path: 'c'});
        // The children of the vols only, by node.
        applySidebarEvent(state, 'InstanceMonitorUpdated', {path: 'ns/vol/v', node: 'n1', instance_monitor: {child: {'ns/svc/s': 'down'}}});
        applySidebarEvent(state, 'InstanceMonitorUpdated', {path: 'ns/vol/v', node: 'n2', instance_monitor: {}});
        applySidebarEvent(state, 'InstanceMonitorUpdated', {path: 'ns/svc/s', node: 'n1', instance_monitor: {child: {}}});
        applySidebarEvent(state, 'InstanceMonitorDeleted', {path: 'ns/vol/v', node: 'n2'});
        expect(state).toEqual({
            objects: {a: {avail: 'up'}},
            nodeStatus: {n1: {frozen_at: 'x'}},
            nodeAgent: {n1: {version: 'v3.0.1', config_compat: 3}},
            heartbeatStatus: {n1: {streams: []}},
            volChildren: {'ns/vol/v': {n1: {'ns/svc/s': 'down'}}},
            clusterConfig: null,
        });
        applySidebarEvent(state, 'ObjectDeleted', {path: 'ns/vol/v'});
        expect(state.volChildren).toEqual({});
    });

    test('a node dropped: nothing left of it, the blank heartbeats said just after it none; said again once back', () => {
        const state = {
            objects: {}, volChildren: {}, clusterConfig: {nodes: ['n1', 'n2']},
            nodeStatus: {n1: {}, n2: {is_overloaded: true}}, nodeAgent: {n1: {}, n2: {}},
            heartbeatStatus: {n1: {streams: []}, n2: {streams: [{id: 'hb#1.rx'}]}}, nodeConfig: {n1: {}, n2: {}},
            orchestrations: {n1: {node: 'n1'}, n2: {node: 'n2'}, 'n1:a': {node: 'n1', path: 'a'}},
        };
        applySidebarEvent(state, 'NodeMonitorDeleted', {node: 'n2'});
        applySidebarEvent(state, 'DaemonHeartbeatUpdated', {node: 'n2', heartbeat: {updated_at: '0001-01-01T00:00:00Z', streams: null}});
        for (const slice of ['nodeStatus', 'nodeAgent', 'heartbeatStatus', 'nodeConfig']) expect(Object.keys(state[slice])).toEqual(['n1']);
        expect(Object.keys(state.orchestrations)).toEqual(['n1', 'n1:a']);
        // Still a node of the cluster: dropped, not gone out of it.
        expect(state.clusterConfig.nodes).toEqual(['n1', 'n2']);
        applySidebarEvent(state, 'NodeStatusUpdated', {node: 'n2', node_status: {is_overloaded: false}});
        applySidebarEvent(state, 'DaemonHeartbeatUpdated', {node: 'n2', heartbeat: {updated_at: '2026-12-31T10:00:00Z', streams: []}});
        expect(state.nodeStatus.n2).toEqual({is_overloaded: false});
        expect(state.heartbeatStatus.n2).toBeDefined();
    });

    test('keeps the configuration of the cluster, and only a configuration', () => {
        const state = {objects: {}, nodeStatus: {}, heartbeatStatus: {}, clusterConfig: null};
        applySidebarEvent(state, 'ClusterConfigUpdated', {node: 'n1', cluster_config: 'not a configuration'});
        expect(state.clusterConfig).toBeNull();
        const config = {id: 'cluster-id', name: 'dev5', ai: {agent_url: 'https://agent.example.com:8090'}};
        applySidebarEvent(state, 'ClusterConfigUpdated', {node: 'n1', cluster_config: config});
        expect(state.clusterConfig).toEqual(config);
    });
});

describe('the cluster configuration', () => {
    test('read from the stream, the nodes of the others kept out', () => {
        const state = {objects: {}, nodeStatus: {}, heartbeatStatus: {}, volChildren: {}, clusterConfig: null};
        applySidebarEvent(state, 'ClusterConfigUpdated', {cluster_config: {name: 'dev3', id: 'x', nodes: ['n1'], ai: {agent_url: 'https://a'}}});
        expect(state.clusterConfig).toEqual({name: 'dev3', id: 'x', nodes: ['n1'], ai: {agent_url: 'https://a'}});
        // A node gone out of the cluster, replayed by the daemon: kept out.
        const byNode = {n1: {}, gone: {}};
        expect(ofClusterNodes(byNode, state.clusterConfig)).toEqual({n1: {}});
        // The configuration not read: all of them.
        expect(ofClusterNodes(byNode, null)).toBe(byNode);
    });
});

describe('slicesOf', () => {
    test('the maps each event changes: a monitor of a vol its children, of another none; the cluster configuration the maps by node too', () => {
        expect(slicesOf('DaemonHeartbeatUpdated', {node: 'n1'})).toEqual(['heartbeatStatus']);
        expect(slicesOf('ObjectDeleted', {path: 'a'})).toEqual(['objects', 'volChildren']);
        expect(slicesOf('InstanceMonitorUpdated', {path: 'ns/vol/v', node: 'n1'})).toEqual(['volChildren']);
        expect(slicesOf('InstanceMonitorDeleted', {labels: {path: 'ns/vol/v', node: 'n1'}})).toEqual(['volChildren']);
        expect(slicesOf('InstanceMonitorUpdated', {path: 'ns/svc/a', node: 'n1'})).toEqual([]);
        expect(slicesOf('ClusterConfigUpdated', {})).toEqual(['clusterConfig', 'nodeStatus', 'nodeAgent', 'heartbeatStatus', 'nodeConfig']);
        expect(slicesOf('NodeMonitorUpdated', {node: 'n1'})).toEqual([]);
        expect(slicesOf('NodeMonitorDeleted', {node: 'n1'})).toEqual(['nodeStatus', 'nodeAgent', 'heartbeatStatus', 'nodeConfig']);
    });
});

describe('heartbeatAlert', () => {
    const stream = (state, beating) => ({state, peer: {n2: {is_beating: beating}}});

    test('none while every link, rx and tx of every node, runs and beats', () => {
        expect(heartbeatAlert({})).toBeNull();
        expect(heartbeatAlert({n1: {streams: [stream('running', true), stream('running', true)]}})).toBeNull();
    });

    test('orange when one link is down: stopped or with a peer not beating', () => {
        expect(heartbeatAlert({
            n1: {streams: [stream('running', true), stream('running', false)]},
            n2: {streams: [stream('running', true), stream('running', true)]},
        })).toEqual({level: 'warn', text: '1 of 4 heartbeat links down'});
        expect(heartbeatAlert({n1: {streams: [stream('stopped', true), stream('running', true)]}}).level).toBe('warn');
    });

    test('a link a stream and a peer, as the overview counts them: three nodes, a peer of two not beating', () => {
        // Each node, hb#1 rx and tx toward its two peers: 3 × 2 × 2 = 12 links.
        const peers = (node, down) => Object.fromEntries(['n1', 'n2', 'n3'].filter((n) => n !== node)
            .map((n) => [n, {is_beating: !(down && n === 'n3')}]));
        const streams = (node, down = false) => [
            {id: 'hb#1.rx', state: 'running', peer: peers(node, down)},
            {id: 'hb#1.tx', state: 'running', peer: peers(node)},
        ];
        const status = {n1: {streams: streams('n1', true)}, n2: {streams: streams('n2')}, n3: {streams: streams('n3')}};
        // n1 not hearing n3: one link down of 12, not one stream of 6.
        expect(heartbeatAlert(status)).toEqual({level: 'warn', text: '1 of 12 heartbeat links down'});
        // A stream stopped: down toward each of its peers.
        status.n2.streams[1].state = 'stopped';
        expect(heartbeatAlert(status)).toEqual({level: 'warn', text: '3 of 12 heartbeat links down'});
    });

    test('red when all the links are down', () => {
        expect(heartbeatAlert({n1: {streams: [stream('stopped', true), stream('running', false)]}}))
            .toEqual({level: 'down', text: '2 of 2 heartbeat links down'});
    });
});

describe('alerts in French', () => {
    test('say what they are about in the language of the page', async () => {
        const i18n = (await import('../../i18n')).default;
        await i18n.changeLanguage('fr');
        try {
            expect(nodesAlert({n1: {is_overloaded: true}, n2: {}}).text).toBe('1 nœud sur 2 surchargé : n1');
            expect(objectsAlert({'ns1/svc/a': {avail: 'down'}}).text).toBe('1 objet down');
        } finally {
            await i18n.changeLanguage('en');
        }
    });
});

describe('nodesAlert', () => {
    test('none while no node is overloaded', () => {
        expect(nodesAlert({})).toBeNull();
        expect(nodesAlert({n1: {is_overloaded: false}, n2: {}})).toBeNull();
    });

    test('orange when one node is overloaded, red when all are', () => {
        expect(nodesAlert({n1: {is_overloaded: true}, n2: {is_overloaded: false}}))
            .toEqual({level: 'warn', text: '1 of 2 nodes overloaded: n1'});
        expect(nodesAlert({n1: {is_overloaded: true}, n2: {is_overloaded: true}}))
            .toEqual({level: 'down', text: '2 of 2 nodes overloaded: n1, n2'});
    });
});

describe('useSidebarAlerts', () => {
    const flush = async () => {
        await act(async () => {
            vi.advanceTimersByTime(SIDEBAR_FLUSH_MS);
        });
    };

    // The polls answered: the request, its body, the lists set.
    const settle = async () => {
        await act(async () => {
            for (let i = 0; i < 10; i += 1) await Promise.resolve();
        });
    };

    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        sources.length = 0;
        localStorage.clear();
        localStorage.setItem('authToken', 'tok');
        global.fetch = vi.fn((url) => answer({items: url === URL_POOL ? [{size: 10, used: 10}] : [{size: 10, used: 1}]}));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    test('opens its own event stream, with the cache, and the token', () => {
        renderHook(() => useSidebarAlerts());
        expect(sources).toHaveLength(1);
        expect(sources[0].url).toBe(SIDEBAR_EVENTS_URL);
        expect(sources[0].url).toContain('cache=true');
        for (const filter of ['ObjectStatusUpdated', 'ObjectDeleted', 'NodeStatusUpdated', 'DaemonHeartbeatUpdated', 'ClusterConfigUpdated']) {
            expect(sources[0].url).toContain(`filter=${filter}`);
        }
        expect(sources[0].options.headers.Authorization).toBe('Bearer tok');
        // Not closed at the polyfill's default 45s of a quiet stream: the daemon sends no keepalive.
        expect(sources[0].options.heartbeatTimeout).toBe(EVENT_STREAM_HEARTBEAT_TIMEOUT);
    });

    test('hands every orchestration of the cluster to the actions tray, those running read once open', async () => {
        const {result} = renderHook(() => useSidebarAlerts());
        for (const kind of ['Object', 'Node']) {
            for (const event of ['Accepted', 'End', 'Refused']) {
                expect(sources[0].url).toContain(`filter=${kind}Orchestration${event}`);
            }
        }
        act(() => {
            sources[0].onopen();
        });
        expect(followRunningOrchestrations).toHaveBeenCalledTimes(1);
        const accepted = {id: 'o1', node: 'n1', path: 'ns/svc/a', global_expect: 'stopped'};
        act(() => {
            sources[0].emit('ObjectOrchestrationAccepted', accepted);
            sources[0].emit('NodeOrchestrationEnd', {id: 'o2', node: 'n1', expect: 'frozen'});
        });
        await flush();
        expect(observeOrchestration).toHaveBeenCalledWith('ObjectOrchestrationAccepted', accepted);
        expect(observeOrchestration).toHaveBeenCalledWith('NodeOrchestrationEnd', {id: 'o2', node: 'n1', expect: 'frozen'});
        // Nothing of the menu's: no object, no node from them.
        expect(result.current['objects-any'].alert).toBeNull();
        expect(result.current.nodes.alert).toBeNull();
    });

    test('hands the orchestrations the monitors run to the actions tray, those of the cache too', async () => {
        renderHook(() => useSidebarAlerts());
        expect(sources[0].url).toContain('filter=NodeMonitorUpdated');
        act(() => {
            sources[0].emit('InstanceMonitorUpdated', {path: 'ns/svc/a', node: 'n1', instance_monitor: {global_expect: 'started', orchestration_id: 'o1'}});
            sources[0].emit('NodeMonitorUpdated', {node: 'n1', node_monitor: {global_expect: 'none'}});
        });
        await flush();
        expect(observeMonitors).toHaveBeenLastCalledWith([
            expect.objectContaining({path: 'ns/svc/a', node: 'n1', globalExpect: 'started', orchestrationId: 'o1'}),
            expect.objectContaining({node: 'n1', globalExpect: 'none'}),
        ]);
    });

    test('updates the alerts from the events, without any user action', async () => {
        const {result} = renderHook(() => useSidebarAlerts());
        expect(result.current['objects-any'].alert).toBeNull();

        act(() => {
            sources[0].emit('ObjectStatusUpdated', {path: 'a', object_status: {avail: 'up'}});
            sources[0].emit('NodeStatusUpdated', {node: 'n1', node_status: {frozen_at: '2026-10-05T10:00:00Z', is_overloaded: true}});
            sources[0].emit('DaemonHeartbeatUpdated', {
                node: 'n1', heartbeat: {streams: [{state: 'running', peer: {n2: {is_beating: false}}}]},
            });
        });
        await flush();
        expect(result.current['objects-any'].alert).toBeNull();
        expect(result.current.nodes.alert).toEqual({level: 'down', text: '1 of 1 nodes overloaded: n1'});
        expect(result.current.links.alert).toEqual({level: 'down', text: '1 of 1 heartbeat links down'});

        act(() => {
            sources[0].emit('ObjectStatusUpdated', {path: 'b', object_status: {avail: 'down'}});
        });
        await flush();
        expect(result.current['objects-any'].alert).toEqual({level: 'down', text: '1 object down'});
        // A service: the services' alert, not the volumes'.
        expect(result.current['objects-services'].alert).toEqual({level: 'down', text: '1 object down'});
        expect(result.current['objects-volumes'].alert).toBeNull();

        act(() => {
            sources[0].emit('ObjectDeleted', {path: 'b'});
        });
        await flush();
        expect(result.current['objects-any'].alert).toBeNull();
    });

    test('a flush copies the maps its events changed only: a heartbeat beating, the objects and the alerts the same objects', async () => {
        renderHook(() => useSidebarAlerts());
        act(() => {
            sources[0].emit('ObjectStatusUpdated', {path: 'ns/svc/a', object_status: {avail: 'down'}});
            sources[0].emit('NodeStatusUpdated', {node: 'n1', node_status: {}});
            sources[0].emit('DaemonHeartbeatUpdated', {node: 'n1', heartbeat: {streams: [{state: 'running', peer: {n2: {is_beating: true}}}]}});
        });
        await flush();
        const before = useMenuState.getState();
        expect(before.alerts['objects-any'].alert).toEqual({level: 'down', text: '1 object down'});

        act(() => {
            sources[0].emit('DaemonHeartbeatUpdated', {node: 'n1', heartbeat: {streams: [{state: 'running', peer: {n2: {is_beating: true, last_at: 'now'}}}]}});
        });
        await flush();
        const after = useMenuState.getState();
        expect(after.heartbeatStatus).not.toBe(before.heartbeatStatus);
        expect(after.heartbeatStatus.n1.streams[0].peer.n2.last_at).toBe('now');
        for (const slice of ['objects', 'nodeStatus', 'nodeAgent', 'volChildren', 'nodeConfig', 'clusterConfig']) {
            expect(after[slice]).toBe(before[slice]);
        }
        // The links still up: the alerts said the same, the same object, the menu not rendered again.
        expect(after.alerts).toBe(before.alerts);

        // The monitor of a svc instance: its orchestration only, no map changed, none published.
        act(() => {
            sources[0].emit('InstanceMonitorUpdated', {path: 'ns/svc/a', node: 'n1', instance_monitor: {global_expect: 'started'}});
        });
        await flush();
        expect(useMenuState.getState()).toBe(after);
        expect(observeMonitors).toHaveBeenLastCalledWith([expect.objectContaining({path: 'ns/svc/a', globalExpect: 'started'})]);

        act(() => {
            sources[0].emit('ObjectStatusUpdated', {path: 'ns/svc/a', object_status: {avail: 'up'}});
        });
        await flush();
        expect(useMenuState.getState().objects).not.toBe(after.objects);
        expect(useMenuState.getState().heartbeatStatus).toBe(after.heartbeatStatus);
        expect(useMenuState.getState().alerts['objects-any'].alert).toBeNull();
    });

    test('a node crashing while the page is open: its status gone from the menu state, its alert with it', async () => {
        render(<MenuStateFeed enabled/>);
        act(() => {
            sources[0].emit('ClusterConfigUpdated', {cluster_config: {nodes: ['n1', 'n2']}});
            sources[0].emit('NodeStatusUpdated', {node: 'n1', node_status: {}});
            sources[0].emit('NodeStatusUpdated', {node: 'n2', node_status: {is_overloaded: true}});
            sources[0].emit('NodeMonitorUpdated', {node: 'n2', node_monitor: {global_expect: 'drained'}});
        });
        await flush();
        expect(useMenuState.getState().alerts.nodes.alert.text).toBe('1 of 2 nodes overloaded: n2');
        expect(sources[0].url).toContain('filter=NodeMonitorDeleted');
        act(() => sources[0].emit('NodeMonitorDeleted', {node: 'n2'}));
        await flush();
        const state = useMenuState.getState();
        expect(Object.keys(state.nodeStatus)).toEqual(['n1']);
        expect(state.clusterConfig.nodes).toEqual(['n1', 'n2']);
        expect(state.alerts.nodes.alert).toBeNull();
        expect(observeMonitors).toHaveBeenLastCalledWith([]);
    });

    test('the menu state fed by a component of its own, the one rendering it not rendered again by its events', async () => {
        let renders = 0;
        const Shell = () => {
            renders += 1;
            return <MenuStateFeed enabled/>;
        };
        render(<Shell/>);
        const initial = renders;
        act(() => {
            sources[0].emit('ObjectStatusUpdated', {path: 'ns/svc/a', object_status: {avail: 'up'}});
            sources[0].emit('DaemonHeartbeatUpdated', {node: 'n1', heartbeat: {streams: []}});
        });
        await flush();
        expect(useMenuState.getState().objects['ns/svc/a']).toEqual({avail: 'up'});
        expect(renders).toBe(initial);
    });

    test('shares the configuration of the cluster its stream replays, live', async () => {
        renderHook(() => useSidebarAlerts());
        expect(useMenuState.getState().clusterConfig).toBeNull();
        act(() => {
            sources[0].emit('ClusterConfigUpdated', {cluster_config: {id: 'cluster-id', name: 'dev5', ai: {agent_url: 'https://a.example.com'}}});
        });
        await flush();
        expect(useMenuState.getState().clusterConfig).toMatchObject({id: 'cluster-id', name: 'dev5', ai: {agent_url: 'https://a.example.com'}});
        act(() => {
            sources[0].emit('ClusterConfigUpdated', {cluster_config: {id: 'cluster-id', name: 'dev5', ai: {}}});
        });
        await flush();
        expect(useMenuState.getState().clusterConfig.ai).toEqual({});
    });

    test('the nodes out of the cluster configuration are forgotten by the event store', async () => {
        useEventStore.setState({nodeStatus: {n1: {state: 'idle'}, gone: {state: 'idle'}}});
        renderHook(() => useSidebarAlerts());
        act(() => {
            sources[0].emit('ClusterConfigUpdated', {cluster_config: {id: 'cluster-id', name: 'dev5', nodes: ['n1']}});
        });
        await flush();
        expect(useEventStore.getState().clusterNodes).toEqual(['n1']);
        expect(Object.keys(useEventStore.getState().nodeStatus)).toEqual(['n1']);
    });

    test('ignores an event whose data is not JSON', async () => {
        const {result} = renderHook(() => useSidebarAlerts());
        act(() => {
            sources[0].listeners.ObjectStatusUpdated({data: 'not json'});
        });
        await flush();
        expect(result.current['objects-any'].alert).toBeNull();
    });

    test('reconnects after an error with the current token, and replaces the state', async () => {
        const {result} = renderHook(() => useSidebarAlerts());
        act(() => {
            sources[0].emit('ObjectStatusUpdated', {path: 'a', object_status: {avail: 'down'}});
        });
        await flush();
        expect(result.current['objects-any'].alert?.level).toBe('down');

        localStorage.setItem('authToken', 'tok2');
        act(() => {
            sources[0].onerror({status: 401});
        });
        expect(sources[0].closed).toBe(true);
        // The last known alert stays until the new stream replays the state.
        expect(result.current['objects-any'].alert?.level).toBe('down');

        await act(async () => {
            vi.advanceTimersByTime(SIDEBAR_RECONNECT_MS);
        });
        expect(sources).toHaveLength(2);
        expect(sources[1].options.headers.Authorization).toBe('Bearer tok2');

        act(() => {
            sources[1].emit('ObjectStatusUpdated', {path: 'c', object_status: {avail: 'up'}});
        });
        await flush();
        expect(result.current['objects-any'].alert).toBeNull();
    });

    test('reconnected, a replay slower than a flush: the configuration of the cluster kept until it says it again', async () => {
        const config = {id: 'cluster-id', name: 'dev5', nodes: ['n1'], ai: {agent_url: 'https://a.example.com'}};
        renderHook(() => useSidebarAlerts());
        act(() => {
            sources[0].emit('ClusterConfigUpdated', {cluster_config: config});
        });
        await flush();
        expect(useMenuState.getState().clusterConfig).toEqual(config);

        act(() => {
            sources[0].onerror({status: 502});
        });
        await act(async () => {
            vi.advanceTimersByTime(SIDEBAR_RECONNECT_MS);
        });
        // The replay begun, its configuration not come yet when the state is flushed.
        act(() => {
            sources[1].emit('NodeStatusUpdated', {node: 'n1', node_status: {}});
        });
        await flush();
        expect(useMenuState.getState().clusterConfig).toEqual(config);
        expect(Object.keys(useMenuState.getState().nodeStatus)).toEqual(['n1']);

        // Said again, changed: the new one.
        act(() => {
            sources[1].emit('ClusterConfigUpdated', {cluster_config: {...config, name: 'dev6'}});
        });
        await flush();
        expect(useMenuState.getState().clusterConfig.name).toBe('dev6');
    });

    test('a session ended: the configuration of the cluster not kept for the next one\'s stream', async () => {
        renderHook(() => useSidebarAlerts());
        act(() => {
            sources[0].emit('ClusterConfigUpdated', {cluster_config: {id: 'cluster-id', name: 'dev5', nodes: ['n1']}});
        });
        await flush();
        act(() => endSession());
        expect(useMenuState.getState().clusterConfig).toBeNull();
        await act(async () => {
            vi.advanceTimersByTime(SIDEBAR_RECONNECT_MS);
        });
        act(() => {
            sources[1].emit('NodeStatusUpdated', {node: 'n1', node_status: {}});
        });
        await flush();
        expect(useMenuState.getState().clusterConfig).toBeNull();
    });

    test('the page left, its stream closed before the browser cuts it; back from the back-forward cache, opened again', async () => {
        const page = (type, persisted = false) => window.dispatchEvent(Object.assign(new Event(type), {persisted}));
        renderHook(() => useSidebarAlerts());
        // A reconnection waiting, of a stream failed before.
        act(() => {
            sources[0].onerror({status: 502});
        });
        act(() => page('pagehide'));
        await act(async () => {
            vi.advanceTimersByTime(SIDEBAR_RECONNECT_MS * 2);
        });
        expect(sources).toHaveLength(1);

        act(() => page('pageshow', false));
        expect(sources).toHaveLength(1);
        localStorage.setItem('authToken', 'tok2');
        act(() => page('pageshow', true));
        expect(sources).toHaveLength(2);
        expect(sources[1].options.headers.Authorization).toBe('Bearer tok2');
    });

    test('the page left with its stream open: closed', () => {
        renderHook(() => useSidebarAlerts());
        act(() => window.dispatchEvent(new Event('pagehide')));
        expect(sources[0].closed).toBe(true);
    });

    test('waits for a token before opening the stream', async () => {
        localStorage.clear();
        renderHook(() => useSidebarAlerts());
        expect(sources).toHaveLength(0);
        localStorage.setItem('authToken', 'tok');
        await act(async () => {
            vi.advanceTimersByTime(SIDEBAR_RECONNECT_MS);
        });
        expect(sources).toHaveLength(1);
    });

    test('a session ended, the menu still shown: what it read dropped, its stream closed, the next session read with its token', async () => {
        renderHook(() => useSidebarAlerts());
        await settle();
        act(() => {
            sources[0].emit('ObjectStatusUpdated', {path: 'ns1/svc/secret-app', object_status: {avail: 'up'}});
        });
        await flush();
        expect(Object.keys(useMenuState.getState().objects)).toEqual(['ns1/svc/secret-app']);
        expect(useMenuState.getState().pools).toHaveLength(1);

        localStorage.removeItem('authToken');
        act(() => endSession());
        expect(sources[0].closed).toBe(true);
        expect(useMenuState.getState().objects).toEqual({});
        expect(useMenuState.getState().pools).toEqual([]);
        // An event the old stream had in flight: none applied.
        act(() => {
            sources[0].emit('ObjectStatusUpdated', {path: 'ns1/svc/late', object_status: {avail: 'up'}});
        });
        await flush();
        expect(useMenuState.getState().objects).toEqual({});

        // The next user signed in: a stream of their own, their token.
        localStorage.setItem('authToken', 'tok2');
        await act(async () => {
            vi.advanceTimersByTime(SIDEBAR_RECONNECT_MS);
        });
        expect(sources).toHaveLength(2);
        expect(sources[1].options.headers.Authorization).toBe('Bearer tok2');
    });

    test('disabled, the sign-in screens: no stream opened, no list polled', async () => {
        renderHook(() => useSidebarAlerts({enabled: false}));
        await settle();
        await act(async () => {
            vi.advanceTimersByTime(SIDEBAR_USAGE_REFRESH_MS);
        });
        expect(sources).toHaveLength(0);
        expect(usageCalls()).toHaveLength(0);
    });

    test('a stream failing twice, or of no status, reconnects once; failing after unmount, not at all', async () => {
        const {unmount} = renderHook(() => useSidebarAlerts());
        act(() => {
            sources[0].onerror(undefined);
            sources[0].onerror({status: 502});
        });
        expect(logger.warn).toHaveBeenCalledWith('Sidebar event stream error, reconnecting', '');
        await act(async () => {
            vi.advanceTimersByTime(SIDEBAR_RECONNECT_MS);
        });
        expect(sources).toHaveLength(2);
        unmount();
        act(() => {
            sources[1].onerror({status: 502});
        });
        await act(async () => {
            vi.advanceTimersByTime(SIDEBAR_RECONNECT_MS * 2);
        });
        expect(sources).toHaveLength(2);
    });

    test('lists answered without items: none', async () => {
        fetch.mockImplementation(() => answer({}));
        renderHook(() => useSidebarAlerts());
        await settle();
        expect(useMenuState.getState().pools).toEqual([]);
        expect(useMenuState.getState().networks).toEqual([]);
        expect(useMenuState.getState().usageReads).toEqual({pools: {read: true, error: null}, networks: {read: true, error: null}});
    });

    test('closes the stream on unmount', () => {
        const {unmount} = renderHook(() => useSidebarAlerts());
        unmount();
        expect(sources[0].closed).toBe(true);
    });

    test('polls pools and networks', async () => {
        const {result} = renderHook(() => useSidebarAlerts());
        await settle();
        // Pools and networks raise no alert: their lists go to the menu state.
        expect(result.current.pools).toBeUndefined();
        expect(result.current.networks).toBeUndefined();
        expect(useMenuState.getState().pools).toEqual([{size: 10, used: 10}]);
        expect(fetch).toHaveBeenCalledWith(URL_POOL, {headers: {Authorization: 'Bearer tok'}});
        expect(fetch).toHaveBeenCalledWith(URL_NETWORK, {headers: {Authorization: 'Bearer tok'}});
        expect(usageCalls()).toHaveLength(2);

        fetch.mockImplementation(() => answer({items: []}));
        await act(async () => {
            vi.advanceTimersByTime(SIDEBAR_USAGE_REFRESH_MS);
        });
        await settle();
        expect(usageCalls()).toHaveLength(4);
        expect(useMenuState.getState().pools).toEqual([]);
    });

    test('keeps the last lists when a poll fails', async () => {
        renderHook(() => useSidebarAlerts());
        await settle();
        expect(useMenuState.getState().pools).toEqual([{size: 10, used: 10}]);
        fetch.mockRejectedValue(new Error('down'));
        await act(async () => {
            vi.advanceTimersByTime(SIDEBAR_USAGE_REFRESH_MS);
        });
        await settle();
        expect(useMenuState.getState().pools).toEqual([{size: 10, used: 10}]);
        // Read once, the last read failed: both said.
        expect(useMenuState.getState().usageReads).toEqual({pools: {read: true, error: 'down'}, networks: {read: true, error: 'down'}});
    });

    test('says each list read or not, and why: not read yet, an empty list is not "none"', async () => {
        useMenuState.setState({usageReads: {pools: {read: false, error: null}, networks: {read: false, error: null}}});
        // A refusal said by its status.
        fetch.mockImplementation((url) => answer(url === URL_POOL ? null : {items: []}, url === URL_POOL ? 403 : 200));
        renderHook(() => useSidebarAlerts());
        await settle();
        expect(useMenuState.getState().usageReads).toEqual({
            pools: {read: false, error: 'Request failed with status code 403'},
            networks: {read: true, error: null},
        });
        // Nothing changed at the next poll: the same state, nothing drawn again.
        const before = useMenuState.getState().usageReads;
        await act(async () => {
            vi.advanceTimersByTime(SIDEBAR_USAGE_REFRESH_MS);
        });
        await settle();
        expect(useMenuState.getState().usageReads).toBe(before);
    });
});
