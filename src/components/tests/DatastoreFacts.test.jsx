import React from 'react';
import {render, screen, within} from '@testing-library/react';
import {afterEach, describe, expect, test} from 'vitest';
import {DatastoreFacts} from '../DatastoreFacts';
import useEventStore from '../../hooks/useEventStore';

const facts = () => Object.fromEntries([...document.querySelectorAll('[data-fact]')].map((dd) => [dd.dataset.fact, dd.textContent]));

describe('DatastoreFacts', () => {
    afterEach(() => useEventStore.setState({objectStatus: {}}));

    test('a registry: its server, the user its pulls log in as, the namespaces it is shared with', () => {
        useEventStore.setState({objectStatus: {'ns1/registry/hub': {
            datastore: {keys: 1, size: 190, share: ['dev', 'test']},
            registry: {server: 'registry.example.com:5000', username: 'puller'},
        }}});
        render(<DatastoreFacts path="ns1/registry/hub"/>);
        expect(within(screen.getByRole('region', {name: 'Registry'})).getByText('Server')).toBeInTheDocument();
        expect(facts()).toEqual({server: 'registry.example.com:5000', username: 'puller', share: 'dev, test'});
    });

    test('a store: its type and where it keeps the backups; shared with every namespace', () => {
        useEventStore.setState({objectStatus: {'system/store/main': {
            datastore: {keys: 0, size: 0, share: ['*']},
            store: {type: 'tar', url: '/srv/backup'},
        }}});
        render(<DatastoreFacts path="system/store/main"/>);
        expect(screen.getByRole('region', {name: 'Store'})).toBeInTheDocument();
        expect(facts()).toEqual({storeType: 'tar', url: '/srv/backup', share: 'All namespaces'});
    });

    test('a registry of no user, a sec shared with none: dashes', () => {
        useEventStore.setState({objectStatus: {
            'ns1/registry/anon': {datastore: {keys: 0, size: 0}, registry: {server: 'docker.io'}},
            'ns1/sec/tls': {datastore: {keys: 2, size: 400}},
        }});
        const {unmount} = render(<DatastoreFacts path="ns1/registry/anon"/>);
        expect(facts()).toEqual({server: 'docker.io', username: '–', share: '–'});
        unmount();
        render(<DatastoreFacts path="ns1/sec/tls"/>);
        expect(screen.getByRole('region', {name: 'Datastore'})).toBeInTheDocument();
        expect(facts()).toEqual({share: '–'});
    });

    test('a registry of no server, a store of no type nor url: dashes', () => {
        useEventStore.setState({objectStatus: {
            'ns1/registry/blank': {registry: {server: '', username: 'puller'}},
            'system/store/blank': {store: {type: '', url: ''}},
        }});
        const {unmount} = render(<DatastoreFacts path="ns1/registry/blank"/>);
        expect(facts()).toEqual({server: '–', username: 'puller'});
        unmount();
        render(<DatastoreFacts path="system/store/blank"/>);
        expect(facts()).toEqual({storeType: '–', url: '–'});
    });

    test('nothing from a daemon publishing none of it', () => {
        useEventStore.setState({objectStatus: {'ns1/cfg/app': {}}});
        const {container} = render(<DatastoreFacts path="ns1/cfg/app"/>);
        expect(container).toBeEmptyDOMElement();
    });
});
