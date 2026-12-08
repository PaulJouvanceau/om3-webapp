import {describe, expect, test} from 'vitest';
import {registryPicks} from '../ObjectDesigner';

describe('registryPicks', () => {
    const paths = ['ns1/registry/own', 'ns2/registry/shared', 'ns3/registry/private', 'system/registry/mirror', 'ns1/sec/registry', 'ns1/svc/web'];
    const instanceConfig = {
        'ns1/registry/own': {n1: {registry: {server: 'own.example'}, datastore: {keys: 1}}},
        'ns2/registry/shared': {n1: {registry: {server: 'shared.example:5000'}, datastore: {share: ['ns1', 'ns4']}}},
        'ns3/registry/private': {n1: {registry: {server: 'private.example'}, datastore: {}}},
        'system/registry/mirror': {n1: {datastore: {share: ['*']}}},
    };

    // The registries a container of ns1 may pull with: its namespace's by ./registry/<name>,
    // another's by its path when its share names ns1 or all; never one it does not share.
    test('the own registries of the namespace, and the ones shared with it', () => {
        expect(registryPicks('ns1', paths, instanceConfig)).toEqual([
            {value: './registry/own', info: ['own.example']},
            {value: 'ns2/registry/shared', info: ['shared.example:5000']},
            {value: 'system/registry/mirror', info: []},
        ]);
    });

    test('a namespace a share does not name sees the shared-to-all ones only', () => {
        expect(registryPicks('ns9', paths, instanceConfig).map((p) => p.value)).toEqual(['system/registry/mirror']);
    });
});
