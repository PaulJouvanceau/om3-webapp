import {act, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, test} from 'vitest';
import '../../i18n';
import useEventStore from '../../hooks/useEventStore.js';
import {DatastoreCells, FlexBadge, OrchestrateBadge, PropertyCells, StatusMarks, markState, volumeUsage} from '../ObjectCells';

describe('the cells of an object row', () => {
    afterEach(() => {
        act(() => useEventStore.setState({objectStatus: {}}));
    });

    test('an availability as a mark: none is n/a, a value not known is unknown', () => {
        expect(markState('up')).toBe('up');
        expect(markState(undefined)).toBe('na');
        expect(markState('stdby')).toBe('unknown');
    });

    test('no availability said: n/a, in the n/a tint', () => {
        render(<StatusMarks avail={undefined}/>);
        expect(screen.getByText('n/a')).toHaveAttribute('data-state', 'na');
    });

    test('a flex badge: min-max, then its target when it has one', () => {
        const {rerender, container} = render(<FlexBadge min={1} max={3} target={2}/>);
        expect(container.querySelector('[data-flex]')).toHaveTextContent('1-3 · 2');
        rerender(<FlexBadge min={1} max={3}/>);
        expect(container.querySelector('[data-flex]')).toHaveTextContent(/^1-3$/);
    });

    test('what a volume uses: of the node using the most, whichever comes first', () => {
        const most = {used: 30, size: 100};
        expect(volumeUsage({n1: {usage: {used: 10, size: 100}}, n2: {usage: most}, n3: {usage: {used: 20, size: 100}}})).toBe(most);
        expect(volumeUsage({n1: {usage: most}, n2: {usage: {used: 5, size: 100}}})).toBe(most);
        expect(volumeUsage({n1: {}})).toBeUndefined();
    });

    test('keys of no size: 0 B, not a dash', () => {
        act(() => useEventStore.setState({objectStatus: {'root/cfg/a': {datastore: {keys: 0, size: 0}}}}));
        const {container} = render(<table><tbody><tr><DatastoreCells objectName="root/cfg/a" columns={['keys', 'keysSize']}/></tr></tbody></table>);
        expect(container.querySelector('[data-column="keys"]')).toHaveTextContent('0');
        expect(container.querySelector('[data-column="keysSize"]')).toHaveTextContent('0 B');
    });

    test('a registry or a store not saying its server, user, type or url: a dash for each', () => {
        act(() => useEventStore.setState({objectStatus: {
            'ns1/registry/hub': {registry: {server: 'r.example.com'}},
            'ns1/store/backup': {store: {}},
        }}));
        const cells = (name, columns) => render(<table><tbody><tr><DatastoreCells objectName={name} columns={columns}/></tr></tbody></table>).container;
        const registry = cells('ns1/registry/hub', ['server', 'username']);
        expect(registry.querySelector('[data-column="server"]')).toHaveTextContent('r.example.com');
        expect(registry.querySelector('[data-column="username"]')).toHaveTextContent('–');
        const store = cells('ns1/store/backup', ['storeType', 'url']);
        expect(store.querySelector('[data-column="storeType"]')).toHaveTextContent('–');
        expect(store.querySelector('[data-column="url"]')).toHaveTextContent('–');
    });

    test('a pool or a network object: its kind for a badge, no orchestrate nor topology whatever its status says', () => {
        act(() => useEventStore.setState({objectStatus: {
            'system/pool/p': {orchestrate: 'ha', topology: 'failover', up_instances_count: 1},
            'system/network/n': {},
        }}));
        const {container} = render(<><OrchestrateBadge objectName="system/pool/p"/><OrchestrateBadge objectName="system/network/n"/></>);
        expect([...container.querySelectorAll('[data-mark="kind"]')].map((b) => b.textContent)).toEqual(['pool', 'network']);
        expect(container.querySelector('[data-mark="orchestrate"]')).toBeNull();
        const row = (narrow) => render(<table><tbody><tr><PropertyCells objectName="system/pool/p" narrow={narrow}/></tr></tbody></table>).container;
        expect([...row(false).querySelectorAll('td')].map((c) => c.textContent)).toEqual(['', '']);
        expect([...row(true).querySelectorAll('td')].map((c) => c.textContent)).toEqual(['']);
    });

    test('an array object: its kind for a badge, no orchestrate, topology nor instances up', () => {
        act(() => useEventStore.setState({objectStatus: {'system/array/xt': {orchestrate: 'ha', topology: 'failover', up_instances_count: 1}}}));
        const {container} = render(<OrchestrateBadge objectName="system/array/xt"/>);
        expect(container.querySelector('[data-mark="kind"]')).toHaveTextContent(/^array$/);
        const row = (narrow) => render(<table><tbody><tr><PropertyCells objectName="system/array/xt" narrow={narrow}/></tr></tbody></table>).container;
        expect([...row(false).querySelectorAll('td')].map((c) => c.textContent)).toEqual(['', '']);
        expect([...row(true).querySelectorAll('td')].map((c) => c.textContent)).toEqual(['']);
    });
});
