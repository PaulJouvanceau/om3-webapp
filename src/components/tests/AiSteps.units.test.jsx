import {fireEvent, render, screen} from '@testing-library/react';
import {describe, expect, test} from 'vitest';
import i18n from '../../i18n';
import {AiSteps, AnswerFooter, answerDuration, formatDuration, stepSentence} from '../AiSteps.jsx';

const t = i18n.t.bind(i18n);

describe('formatDuration, no duration to say', () => {
    test.each([NaN, Infinity, -1, undefined])('%s: nothing', (ms) => {
        expect(formatDuration(ms, 'en')).toBe('');
    });
});

describe('answerDuration', () => {
    test('an answer of no run: no time', () => {
        expect(answerDuration({steps: []})).toBe(0);
    });
});

describe('the sentence of a step, its arguments', () => {
    const sentence = (query) => stepSentence({tool: 'search_tools', arguments: {query}}, t, i18n);

    test('a number or a flag said as written', () => {
        expect(sentence(42)).toBe('Search the tools: “42”');
        expect(sentence(true)).toBe('Search the tools: “true”');
    });

    test('a list of words said joined', () => {
        expect(sentence(['locks', 'nodes'])).toBe('Search the tools: “locks, nodes”');
    });

    test('an empty list, a list of other things, an object: the name of the tool instead', () => {
        expect(sentence([])).toBe('Search tools');
        expect(sentence([1, 2])).toBe('Search tools');
        expect(sentence({q: 'x'})).toBe('Search tools');
    });
});

describe('the steps of an answer given as stored', () => {
    test('no step: nothing, or the wait for the agent while it runs', () => {
        const {container, rerender} = render(<AiSteps message={{status: 'done'}} status={{}}/>);
        expect(container).toBeEmptyDOMElement();
        rerender(<AiSteps message={{status: 'running'}} status={{}}/>);
        expect(screen.getByRole('status', {name: 'Waiting for the agent…'})).toBeInTheDocument();
    });

    test('steps of no run: listed in the order they started, the time of the model counted between them', () => {
        const message = {steps: [
            {id: 's2', tool: 'get_cluster_status', status: 'completed', startedAt: 1500, endedAt: 1600},
            {id: 's1', tool: 'list_networks', status: 'completed', startedAt: 1000, endedAt: 1100},
        ]};
        render(<AiSteps message={message} status={{}}/>);
        fireEvent.click(screen.getByRole('button', {name: /^2 steps/}));
        const list = screen.getByRole('list', {name: 'Steps of the answer'});
        expect([...list.children].map((li) => li.textContent)).toEqual([
            expect.stringContaining('List the networks'),
            'model 400 ms',
            expect.stringContaining('Read the cluster status'),
        ]);
    });
});

describe('the foot of an answer', () => {
    test('no step, no run, no tokens: nothing', () => {
        const {container} = render(<AnswerFooter message={{}}/>);
        expect(container).toBeEmptyDOMElement();
    });

    test('its tokens alone when it has no step', () => {
        render(<AnswerFooter message={{usage: {total_tokens: 1200}}}/>);
        expect(screen.getByText(/1,?200/)).toBeInTheDocument();
    });
});
