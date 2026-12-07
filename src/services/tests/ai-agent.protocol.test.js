import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createAiAgentClient, parsePreview} from '../ai-agent.js';
import {GOLDEN_THREAD, aguiFrame, runFinished, runStarted, streamResponse} from './agui-fixtures.js';

/*
 * What the client reads of answers and streams saying less, or other, than the
 * usual: the fields left out taken as their default, the shapes out of the
 * protocol refused as an invalid response.
 */

const baseUrl = 'https://agent.example.com:8090';
const credentials = () => ({accessToken: 'token', clusterId: 'cluster-id'});

describe('AI agent client, the protocol at its edges', () => {
    let client, fetchMock;
    beforeEach(() => {
        client = createAiAgentClient({baseUrl, getCredentials: credentials, newId: () => 'run-1'});
        fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
    });
    afterEach(() => {
        client.cancelAll();
        vi.unstubAllGlobals();
    });

    const run = (frames) => {
        fetchMock.mockResolvedValue(streamResponse(frames));
        const onEvent = vi.fn();
        return {result: client.run(GOLDEN_THREAD, {prompt: 'hello', promptId: 'u-1'}, {onEvent}), onEvent};
    };
    const events = (onEvent) => onEvent.mock.calls.map(([event]) => event);
    const start = (id, name = 'stop_instance') => ({type: 'TOOL_CALL_START', toolCallId: id, toolCallName: name});
    const end = (id) => ({type: 'TOOL_CALL_END', toolCallId: id});
    const toolResult = (id, content) => ({type: 'TOOL_CALL_RESULT', messageId: `${id}-result`, toolCallId: id, role: 'tool', content});
    const interrupt = (toolCallId, fields = {}) => runFinished({
        result: undefined,
        outcome: {type: 'interrupt', interrupts: [{
            id: 'confirmation-1',
            reason: 'tool_call',
            toolCallId,
            expiresAt: '2026-10-09T17:45:00Z',
            metadata: {tool: {destructive: true, name: 'stop_instance', title: ''}, turnId: 'turn-c'},
            ...fields,
        }]},
    });

    describe('the history of a conversation', () => {
        const answer = {id: 'turn-1:4', turn_id: 'turn-1', role: 'assistant', text: 'Stopped.', created_at: '2026-10-05T12:00:01Z'};
        const step = {
            id: 'call-1', tool: 'get_object_status', arguments: {path: 'web'}, ended_at: 1400,
            status: 'completed', result_excerpt: '', result_truncated: false, refusal: '',
        };

        it('a step or a run of no start or no end: their times null; runs of no step: no step', async () => {
            fetchMock.mockResolvedValueOnce(Response.json({messages: [{...answer, steps: [step], runs: [{started_at: 1000}]}], next_cursor: ''}));
            const {messages: [withSteps]} = await client.getMessages('conversation-1');
            expect(withSteps.history.steps[0]).toMatchObject({startedAt: null, endedAt: 1400});
            expect(withSteps.history.runs).toEqual([{startedAt: 1000, endedAt: null}]);
            fetchMock.mockResolvedValueOnce(Response.json({messages: [{...answer, runs: [{started_at: 1000, ended_at: 2000}]}], next_cursor: ''}));
            const {messages: [runsOnly]} = await client.getMessages('conversation-1');
            expect(runsOnly.history).toEqual({steps: [], stepsOmitted: 0, runs: [{startedAt: 1000, endedAt: 2000}], usage: null});
        });

        it('a state of no conversation: refused', async () => {
            fetchMock.mockResolvedValueOnce(Response.json({pending_confirmation: undefined}));
            await expect(client.getConversationState('conversation-1')).rejects.toMatchObject({code: 'invalid_response'});
        });
    });

    describe('the lists of an agent that has none', () => {
        it.each([
            ['procedures', (c) => c.listSkills(), 'This agent does not list its procedures.'],
            ['tools', (c) => c.listTools(), 'This agent does not list its tools.'],
        ])('its %s not served (404): said so; another refusal, in the words of its status', async (_what, list, said) => {
            fetchMock.mockResolvedValueOnce(new Response('', {status: 404}));
            await expect(list(client)).rejects.toMatchObject({code: 'http_error', message: said});
            fetchMock.mockResolvedValueOnce(new Response('', {status: 429}));
            await expect(list(client)).rejects.toMatchObject({code: 'http_error', message: 'Agent busy. Try again later.'});
        });

        it('a refusal whose body is past 4 KiB: its code not read, the status said', async () => {
            const body = JSON.stringify({error: {code: 'skills_unavailable'}, padding: 'x'.repeat(5000)});
            fetchMock.mockResolvedValueOnce(new Response(body, {status: 502, headers: {'Content-Type': 'application/json'}}));
            await expect(client.listSkills()).rejects.toMatchObject({code: 'http_error'});
        });
    });

    describe('the preview of a confirmation', () => {
        it('a summary of no params: none', () => {
            expect(parsePreview({summary: {text: 'Stop web.', key: 'stop'}})).toMatchObject({summary: {text: 'Stop web.', key: 'stop', params: {}}});
        });

        it('past its bound in size: none', () => {
            expect(parsePreview({summary: {text: 'Stop web.', key: 'stop'}, warnings: ['x'.repeat(300 * 1024)]})).toBeNull();
        });
    });

    describe('in the stream of a run', () => {
        it('a run of no turn and an empty list of tokens: its turn empty, no tokens', async () => {
            const {result} = run([aguiFrame(runStarted), aguiFrame(runFinished({result: {}, usage: []}))]);
            await expect(result).resolves.toMatchObject({outcome: 'success', turnId: '', tokens: null, startedAt: null});
        });

        it('tokens that are no list: refused', async () => {
            const {result} = run([aguiFrame(runStarted), aguiFrame(runFinished({usage: 'many'}))]);
            await expect(result).rejects.toMatchObject({code: 'invalid_response'});
        });

        it('a call of no arguments, or of arguments that are no object: {} and none', async () => {
            const {result, onEvent} = run([
                aguiFrame(runStarted),
                aguiFrame(start('call-1')),
                aguiFrame(end('call-1')),
                aguiFrame(start('call-2')),
                aguiFrame({type: 'TOOL_CALL_ARGS', toolCallId: 'call-2', delta: '[1, 2]'}),
                aguiFrame(end('call-2')),
                aguiFrame(runFinished()),
            ]);
            await result;
            expect(events(onEvent).filter((event) => event.type === 'TOOL_CALL_END').map((event) => event.arguments)).toEqual([{}, null]);
        });

        it('an error result whose content is no list: no refusal text', async () => {
            const {result, onEvent} = run([
                aguiFrame(runStarted),
                aguiFrame(toolResult('call-1', JSON.stringify({isError: true, content: 'denied'}))),
                aguiFrame(runFinished()),
            ]);
            await result;
            expect(events(onEvent).find((event) => event.type === 'TOOL_CALL_RESULT')).toMatchObject({isError: true, refusal: ''});
        });

        it('a call to confirm of no arguments and a tool of no title: {} asked, the tool named by its name', async () => {
            const {result} = run([aguiFrame(runStarted), aguiFrame(start('call-1')), aguiFrame(end('call-1')), aguiFrame(interrupt('call-1'))]);
            await expect(result).resolves.toMatchObject({
                outcome: 'interrupt',
                turnId: 'turn-c',
                confirmation: {arguments: {}, tool: {name: 'stop_instance', title: 'stop_instance'}},
            });
        });

        it('a snapshot cut: the turns it left out said', async () => {
            const {result, onEvent} = run([
                aguiFrame(runStarted),
                aguiFrame({type: 'MESSAGES_SNAPSHOT', messages: [{id: 'u-1', role: 'user', content: 'hi'}], metadata: {'opensvc.truncated': {omittedTurns: 3}}}),
                aguiFrame(runFinished()),
            ]);
            await result;
            expect(events(onEvent)[1]).toMatchObject({type: 'MESSAGES_SNAPSHOT', omittedTurns: 3});
        });

        it('data lines of no space after their colon, or of no colon: read all the same', async () => {
            const {result, onEvent} = run([
                `data:${JSON.stringify(runStarted)}\n\n`,
                `event: message\ndata\ndata:${JSON.stringify({type: 'TEXT_MESSAGE_START', messageId: 'turn-1:2'})}\n\n`,
                aguiFrame({type: 'TEXT_MESSAGE_END', messageId: 'turn-1:2'}),
                aguiFrame(runFinished()),
            ]);
            await expect(result).resolves.toMatchObject({outcome: 'success'});
            expect(events(onEvent).map((event) => event.type)).toEqual(['RUN_STARTED', 'TEXT_MESSAGE_START']);
        });

        it.each([
            ['a content that is neither text nor parts', [toolResult('call-1', 42)]],
            ['a snapshot of no list', [{type: 'MESSAGES_SNAPSHOT', messages: 'none'}]],
            ['a snapshot message of no id', [{type: 'MESSAGES_SNAPSHOT', messages: [{role: 'user', content: 'hi'}]}]],
            ['a snapshot answer whose calls are no list', [{type: 'MESSAGES_SNAPSHOT', messages: [{id: 'a-1', role: 'assistant', content: '', toolCalls: {}}]}]],
            ['a snapshot call of a name that is none', [{type: 'MESSAGES_SNAPSHOT', messages: [{id: 'a-1', role: 'assistant', content: '', toolCalls: [{id: 'c-1', function: {name: 'stop instance'}}]}]}]],
            ['a snapshot result of no call', [{type: 'MESSAGES_SNAPSHOT', messages: [{id: 't-1', role: 'tool', content: '{}'}]}]],
            ['a text opened twice', [{type: 'TEXT_MESSAGE_START', messageId: 'm-1'}, {type: 'TEXT_MESSAGE_START', messageId: 'm-2'}]],
            ['a text closed never opened', [{type: 'TEXT_MESSAGE_END', messageId: 'm-1'}]],
            ['a call started twice', [start('call-1'), start('call-1')]],
            ['a call ended never started', [end('call-1')]],
            ['a call ended twice', [start('call-1'), end('call-1'), end('call-1')]],
            ['a result of no call id', [toolResult('', '{}')]],
            ['an outcome that is no interrupt', [runFinished({outcome: {type: 'paused'}})]],
            ['an interrupt of no metadata', [start('call-1'), end('call-1'), interrupt('call-1', {metadata: undefined})]],
            ['an interrupt of another tool than its call', [start('call-1', 'start_instance'), end('call-1'), interrupt('call-1')]],
        ])('%s: refused', async (_what, frames) => {
            const {result} = run([aguiFrame(runStarted), ...frames.map(aguiFrame)]);
            await expect(result).rejects.toMatchObject({code: 'invalid_response'});
        });
    });

    it('a request aborted on the way: its abort given as is', async () => {
        fetchMock.mockRejectedValueOnce(new DOMException('The operation was aborted.', 'AbortError'));
        await expect(client.listTools()).rejects.toMatchObject({name: 'AbortError'});
    });
});

describe('AI agent client, made', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('of no URL: refused, the agent not configured', () => {
        expect(() => createAiAgentClient({baseUrl: '', getCredentials: credentials})).toThrow(expect.objectContaining({code: 'disabled'}));
    });

    it('of no way to name its runs: each a random id of 128 bits', async () => {
        const fetchMock = vi.fn().mockResolvedValue(streamResponse(['']));
        vi.stubGlobal('fetch', fetchMock);
        const client = createAiAgentClient({baseUrl, getCredentials: credentials});
        await client.run(GOLDEN_THREAD, {prompt: 'hello', promptId: 'u-1'}).catch(() => {});
        expect(JSON.parse(fetchMock.mock.calls[0][1].body).runId).toMatch(/^[0-9a-f]{32}$/);
        client.cancelAll();
    });
});
