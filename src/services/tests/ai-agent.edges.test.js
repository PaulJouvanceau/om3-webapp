import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createAiAgentClient} from '../ai-agent.js';
import {GOLDEN_THREAD, aguiFrame, goldenStream, runFinished, runStarted, streamResponse} from './agui-fixtures.js';

const baseUrl = 'https://agent.example.com:8090';
// The answer of a call, sync or async, as a promise.
const settle = (call) => (async () => call())();

describe('AI agent client, the answers it cannot read', () => {
    let client, fetchMock;
    beforeEach(() => {
        client = createAiAgentClient({
            baseUrl,
            getCredentials: () => ({accessToken: 'token', clusterId: 'cluster-id'}),
            newId: () => 'run-1',
        });
        fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
    });
    afterEach(() => {
        client.cancelAll();
        vi.unstubAllGlobals();
    });

    // A 200 that announces JSON and holds none.
    const notJson = () => new Response('{not json', {status: 200, headers: {'Content-Type': 'application/json'}});

    it.each([
        ['the conversation created', (c) => c.createConversation()],
        ['the tools', (c) => c.listTools()],
        ['the skills', (c) => c.listSkills()],
        ['the models', (c) => c.listModels()],
        ['the state of a conversation', (c) => c.getConversationState('conversation-1')],
        ['the feedback stored', (c) => c.setFeedback('conversation-1', 'turn-1', {rating: 'up'})],
    ])('refuses %s answered with a body that is no JSON', async (_what, call) => {
        fetchMock.mockResolvedValueOnce(notJson());
        await expect(call(client)).rejects.toMatchObject({code: 'invalid_response', message: 'Invalid response from the AI agent.'});
    });

    it.each([
        ['a code it does not explain', JSON.stringify({error: {code: 'quota_of_tokens', message: 'secret details'}})],
        ['a body that is no JSON', '{"error": '],
    ])('a creation refused with %s says the status in its own words', async (_what, body) => {
        fetchMock.mockResolvedValueOnce(new Response(body, {status: 503, headers: {'Content-Type': 'application/json'}}));
        const refused = client.createConversation();
        await expect(refused).rejects.toMatchObject({code: 'http_error', status: 503, message: 'Authentication or agent temporarily unavailable.'});
        await expect(refused).rejects.not.toMatchObject({message: expect.stringContaining('secret')});
    });

    describe('in the stream of a run', () => {
        const run = (frames, input = {prompt: 'hello', promptId: 'u-1'}) => {
            fetchMock.mockResolvedValue(streamResponse(frames));
            const onEvent = vi.fn();
            return {result: client.run(GOLDEN_THREAD, input, {onEvent}), onEvent};
        };
        const start = (id, name = 'get_object_status') => ({type: 'TOOL_CALL_START', toolCallId: id, toolCallName: name});
        const args = (id, delta) => ({type: 'TOOL_CALL_ARGS', toolCallId: id, delta});
        const end = (id) => ({type: 'TOOL_CALL_END', toolCallId: id});
        const interruptOn = (toolCallId) => {
            const finished = goldenStream('confirmation').body.split('\n\n').filter(Boolean)
                .map((frame) => JSON.parse(frame.replace(/^data: /, '')))
                .find((event) => event.type === 'RUN_FINISHED');
            return runFinished({result: undefined, outcome: {type: 'interrupt', interrupts: [{...finished.outcome.interrupts[0], toolCallId}]}});
        };

        it('shows the arguments of a step that do not read as none, the result that is no JSON as an excerpt', async () => {
            const {result, onEvent} = run([
                aguiFrame(runStarted),
                aguiFrame(start('call-1')),
                aguiFrame(args('call-1', '{"path": "web"')),
                aguiFrame(end('call-1')),
                aguiFrame({type: 'TOOL_CALL_RESULT', messageId: 'call-1-result', toolCallId: 'call-1', role: 'tool', content: 'plain text, no JSON'}),
                aguiFrame(runFinished()),
            ]);
            await expect(result).resolves.toMatchObject({outcome: 'success', turnId: 'turn-1'});
            const events = onEvent.mock.calls.map(([event]) => event);
            expect(events.find((event) => event.type === 'TOOL_CALL_END')).toEqual({type: 'TOOL_CALL_END', toolCallId: 'call-1', arguments: null});
            expect(events.find((event) => event.type === 'TOOL_CALL_RESULT')).toMatchObject({
                rejected: false,
                structured: false,
                refusal: '',
                excerpt: 'plain text, no JSON',
                truncated: false,
            });
        });

        it('keeps no arguments past the bound of a confirmation, and refuses to confirm such a call', async () => {
            const huge = `{"yaml": "${'x'.repeat(256 * 1024)}"}`;
            const {result, onEvent} = run([
                aguiFrame(runStarted),
                aguiFrame(start('call-7', 'update_object_config')),
                aguiFrame(args('call-7', huge)),
                aguiFrame(args('call-7', '}')),
                aguiFrame(end('call-7')),
                aguiFrame(interruptOn('call-7')),
            ]);
            await expect(result).rejects.toMatchObject({code: 'invalid_response'});
            expect(onEvent.mock.calls.map(([event]) => event).find((event) => event.type === 'TOOL_CALL_END')).toMatchObject({arguments: null});
        });

        it('refuses to confirm a call whose arguments are no JSON', async () => {
            const {result} = run([
                aguiFrame(runStarted),
                aguiFrame(start('call-7', 'update_object_config')),
                aguiFrame(args('call-7', '{"path": ')),
                aguiFrame(end('call-7')),
                aguiFrame(interruptOn('call-7')),
            ]);
            await expect(result).rejects.toMatchObject({code: 'invalid_response'});
        });

        it('refuses bytes that are no UTF-8, without retrying', async () => {
            const {result} = run([new Uint8Array([0x64, 0x61, 0x74, 0x61, 0x3a, 0x20, 0xff, 0xfe, 0x0a, 0x0a])]);
            await expect(result).rejects.toMatchObject({code: 'invalid_response'});
            expect(fetchMock).toHaveBeenCalledTimes(1);
        });
    });

    it.each([
        ['no edited arguments', {}],
        ['edited arguments that are no object', {editedArgs: ['web']}],
        ['no call waiting', {editedArgs: {path: 'web'}}],
        ['a call without arguments', {editedArgs: {path: 'web'}, pending: {name: 'update_object_config'}}],
    ])('asks no preview again with %s, nothing sent', async (_what, fields) => {
        await expect(settle(() => client.run(GOLDEN_THREAD, {resume: {interruptId: 'confirmation-1', preview: true, ...fields}}))).rejects.toMatchObject({
            code: 'invalid_confirmation',
            message: 'A valid confirmation and edited arguments are required.',
        });
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
