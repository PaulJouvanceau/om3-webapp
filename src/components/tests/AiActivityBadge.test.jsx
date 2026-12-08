import {render, screen} from '@testing-library/react';
import {describe, expect, test} from 'vitest';
import '../../i18n';
import AiActivityBadge from '../AiActivityBadge.jsx';
import {AiActivityContext} from '../../context/AiChatContext.js';

const renderWith = (activity) => render(
    <AiActivityContext.Provider value={activity}>
        <AiActivityBadge/>
    </AiActivityContext.Provider>,
);

const dot = (container) => container.querySelector('[aria-hidden="true"]');

describe('AiActivityBadge', () => {
    test('nothing shown while the assistant does nothing, or outside of a provider', () => {
        expect(renderWith(null).container).toBeEmptyDOMElement();
        expect(renderWith({answering: false, ended: false, waiting: false}).container).toBeEmptyDOMElement();
        expect(render(<AiActivityBadge/>).container).toBeEmptyDOMElement();
    });

    test.each([
        ['an action waiting for the user, orange', {waiting: true, answering: true}, 'An action of the assistant waits for your decision', ['bg-state-warn']],
        ['a turn running, beating', {answering: true}, 'The assistant is answering', ['animate-pulse', 'bg-accent']],
        ['a turn failed, red', {ended: true, failed: true}, 'The answer of the assistant failed', ['bg-state-down']],
        ['a turn ended, plain', {ended: true}, 'The assistant has finished', ['bg-accent']],
    ])('%s: its words for screen readers and as a title', (_label, activity, words, classes) => {
        const {container} = renderWith(activity);
        expect(screen.getByText(words)).toHaveClass('sr-only');
        expect(screen.getByTitle(words)).toBeInTheDocument();
        expect(dot(container)).toHaveClass('h-2', 'w-2', 'rounded-full', ...classes);
        if (!classes.includes('animate-pulse')) expect(dot(container)).not.toHaveClass('animate-pulse');
    });
});
