import {fireEvent, render, screen} from '@testing-library/react';
import {vi, describe, test, expect} from 'vitest';
import {Sketch} from '../Sketch';
import {MAX_OBJECTS, MAX_SHARED, layoutSketch} from '../../app/sketch-layout';

const texts = {
    count: (n) => `${n} items`,
    shared: (n) => `${n} shared`,
    group: (block) => `${block.count} shared items`,
    object: (o) => `${o.path} on ${o.node}`,
    sharedObject: (o) => `${o.path} on ${o.nodes.join(', ')}`,
    more: (n) => `${n} more`,
};

/** A sketch of two nodes: `own` objects on n1 alone, `shared` on both. */
const draw = ({own = 0, shared = 0}, onOpen = vi.fn()) => {
    const items = [
        ...Array.from({length: own}, (_, i) => ({key: `own${i}`, path: `ns/svc/own${i}`, node: 'n1'})),
        ...Array.from({length: shared}, (_, i) => [
            {key: `sh${i}`, path: `ns/svc/sh${i}`, node: 'n1'},
            {key: `sh${i}`, path: `ns/svc/sh${i}`, node: 'n2'},
        ]).flat(),
    ];
    const layout = layoutSketch({title: 'pool', bandFacts: [], nodes: ['n1', 'n2'], nodeFacts: {}, items});
    const {container} = render(
        <Sketch layout={layout} title="pool · zpool" caption="The pool" computed="computed" route={{label: ''}} texts={texts} onOpen={onOpen}/>,
    );
    return container;
};

describe('Sketch', () => {
    test('more objects on a node than its chips: the first shown, the others counted under them', () => {
        const container = draw({own: MAX_OBJECTS + 3});
        expect(container.querySelectorAll('[data-object^="ns/svc/own"]')).toHaveLength(MAX_OBJECTS);
        expect(screen.getByText('3 more')).toBeInTheDocument();
    });

    test('more shared objects than pills: the first shown, the others counted in their group', () => {
        const onOpen = vi.fn();
        const container = draw({shared: MAX_SHARED + 2}, onOpen);
        const group = container.querySelector('[data-shared]');
        expect(group.querySelectorAll('[data-object]')).toHaveLength(MAX_SHARED);
        expect(group).toHaveTextContent('2 more');
        fireEvent.click(screen.getByRole('button', {name: 'ns/svc/sh0 on n1, n2'}));
        expect(onOpen).toHaveBeenCalledWith('ns/svc/sh0');
    });

    test('as many as there is room for: nothing said more', () => {
        draw({own: MAX_OBJECTS, shared: MAX_SHARED});
        expect(screen.queryByText(/more$/)).toBeNull();
    });

    test('a chip opened from the keyboard by Enter or Space, other keys left alone', () => {
        const onOpen = vi.fn();
        draw({own: 1}, onOpen);
        const chip = screen.getByRole('button', {name: 'ns/svc/own0 on n1'});
        fireEvent.keyDown(chip, {key: 'Tab'});
        expect(onOpen).not.toHaveBeenCalled();
        fireEvent.keyDown(chip, {key: 'Enter'});
        fireEvent.keyDown(chip, {key: ' '});
        expect(onOpen).toHaveBeenCalledTimes(2);
        expect(onOpen).toHaveBeenCalledWith('ns/svc/own0');
    });
});
