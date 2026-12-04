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
});
