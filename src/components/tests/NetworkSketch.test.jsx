import {render, screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {describe, test, expect} from 'vitest';
import {NetworkSketch} from '../NetworkSketch';

describe('NetworkSketch', () => {
    const network = {name: 'backend3', type: 'routed_bridge', network: '10.100.0.0/22'};

    test('a routed bridge never tunnelled, none of its nodes reporting yet: routed between them, a single line, said routed', () => {
        render(
            <MemoryRouter>
                <NetworkSketch network={network} section={'[network#backend3]\ntype = routed_bridge\ntunnel = never\n'}
                               nodes={['n1', 'n2']} addresses={[]} reports={undefined}/>
            </MemoryRouter>,
        );
        const sketch = screen.getByRole('group', {name: /^Sketch of the network backend3 over 2 nodes/});
        const route = sketch.querySelector('[data-route=routed]');
        expect(route).not.toBeNull();
        expect(route).toHaveTextContent(/^routed$/);
        expect(sketch.querySelector('[data-route=tunnel]')).toBeNull();
    });

    const report = (node, peer, via) => ({name: 'backend3', node, peers: [{nodename: peer, via, remote: '10.0.0.1'}]});

    test('the nodes reaching each other by vxlan, a network of no section: said a vxlan mesh', () => {
        render(
            <MemoryRouter>
                <NetworkSketch network={network} nodes={['n1', 'n2']} addresses={[]}
                               reports={[report('n1', 'n2', 'vxlan'), report('n2', 'n1', 'vxlan')]}/>
            </MemoryRouter>,
        );
        const sketch = screen.getByRole('group', {name: /^Sketch of the network backend3/});
        expect(sketch.querySelector('[data-route=tunnel]')).toHaveTextContent(/^vxlan mesh$/);
    });

    test('more objects holding addresses on a node than it shows: those left out counted', () => {
        const addresses = Array.from({length: 8}, (_, i) => ({ip: `10.100.0.${i + 1}`, node: 'n1', path: `ns1/svc/s${i}`, rid: 'ip#1'}));
        render(
            <MemoryRouter>
                <NetworkSketch network={network} section={'[network#backend3]\ntype = routed_bridge\n'}
                               nodes={['n1', 'n2']} addresses={addresses} reports={undefined}/>
            </MemoryRouter>,
        );
        expect(screen.getByText(/^\+\d+ more objects$/)).toBeInTheDocument();
    });
});
