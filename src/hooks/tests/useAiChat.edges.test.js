import {act, renderHook, waitFor} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import useAiChat from '../useAiChat.js';
import {AiAgentError} from '../../services/ai-agent.js';

const existing = {id: 'existing', title: 'Previous diagnostic'};
const other = {id: 'other', title: 'Other diagnostic'};
const created = {id: 'new', title: 'New diagnostic'};
const finished = (turnId = 'turn-9') => ({type: 'RUN_FINISHED', outcome: 'success', turnId, tokens: null});

/*
 * The data the agent may send that the other tests do not: the answers it
 * streams and stores, out of the usual shapes, and the lists it may not serve.
 */
describe('useAiChat, the answers of the agent as they may come', () => {
    let client;
    beforeEach(() => {
        localStorage.clear();
        client = {
            listConversations: vi.fn().mockResolvedValue([existing, other]),
            createConversation: vi.fn().mockResolvedValue(created),
            getConversation: vi.fn().mockResolvedValue(created),
            getConversationState: vi.fn(async (id) => ({conversation: id === 'other' ? other : existing, confirmation: null})),
            getMessages: vi.fn().mockResolvedValue({messages: [], next_cursor: ''}),
            newId: vi.fn(() => 'prompt-1'),
            run: vi.fn(async () => finished()),
        };
    });
    afterEach(() => localStorage.clear());
    const setup = async () => {
        const hook = renderHook((options) => useAiChat(options), {initialProps: {client, ready: true, scope: 'user:cluster'}});
        await waitFor(() => expect(hook.result.current.pending).toBe(''));
        return hook;
    };
    const send = async (result, prompt = 'hello', ...rest) => {
        await act(async () => {
            await result.current.send(prompt, ...rest);
        });
    };

    it('a call the user edited, read back from the history: shown with the arguments it ran with', async () => {
        client.getMessages.mockResolvedValue({messages: [
            {id: 'turn-1:1', turn_id: 'turn-1', role: 'user', text: 'Stop web', created_at: '2026-10-05T12:00:00Z'},
            {id: 'turn-1:2', turn_id: 'turn-1', role: 'assistant', text: 'Stopped.', created_at: '2026-10-05T12:00:01Z', history: {steps: [
                {id: 'c1', tool: 'stop_instance', arguments: {node: 'n1'}, editedArgs: {node: 'n2'}, status: 'completed'},
                {id: 'c2', tool: 'get_object_status', arguments: {path: 'web'}, status: 'completed'},
            ]}},
        ], next_cursor: ''});
        const {result} = await setup();
        await act(async () => {
            await result.current.resumeConversation('existing');
        });
        const [edited, plain] = result.current.messages[1].steps;
        expect(edited).toMatchObject({id: 'c1', arguments: {node: 'n2'}, editedArgs: {node: 'n2'}});
        expect(plain.arguments).toEqual({path: 'web'});
        expect(plain).not.toHaveProperty('editedArgs');
    });

    it('a message named out of the form <turn>:<n>: of no turn until the run names it; a run ending unnamed keeps the turn of its messages', async () => {
        client.run.mockImplementationOnce(async (_id, _input, {onEvent}) => {
            onEvent({type: 'TEXT_MESSAGE_START', messageId: 'free-form'});
            onEvent({type: 'TEXT_MESSAGE_CONTENT', messageId: 'free-form', delta: 'Hi'});
            return finished('turn-7');
        });
        const {result} = await setup();
        await send(result);
        expect(result.current.messages[1]).toMatchObject({text: 'Hi', turn_id: 'turn-7', messageIds: ['free-form']});
        client.run.mockImplementationOnce(async (_id, _input, {onEvent}) => {
            onEvent({type: 'TEXT_MESSAGE_START', messageId: 'turn-8:2'});
            onEvent({type: 'TEXT_MESSAGE_CONTENT', messageId: 'turn-8:2', delta: 'Again'});
            return finished('');
        });
        await send(result, 'again');
        expect(result.current.messages[3]).toMatchObject({text: 'Again', turn_id: 'turn-8'});
    });

    it('a call failing without a refusal said: failed, no refusal; the result of a call never started: ignored', async () => {
        client.run.mockImplementationOnce(async (_id, _input, {onEvent}) => {
            onEvent({type: 'TOOL_CALL_START', toolCallId: 'call-1', toolCallName: 'list_nodes', parentMessageId: 'turn-9:2'});
            onEvent({type: 'TOOL_CALL_RESULT', toolCallId: 'call-1', isError: true});
            onEvent({type: 'TOOL_CALL_RESULT', toolCallId: 'call-ghost', isError: false});
            return finished();
        });
        const {result} = await setup();
        await send(result);
        expect(result.current.messages[1].steps).toEqual([
            expect.objectContaining({id: 'call-1', status: 'failed', refusal: ''}),
        ]);
    });

    it('a snapshot of an answer named out of the turn form: of no turn', async () => {
        client.run.mockImplementationOnce(async (_id, _input, {onEvent}) => {
            onEvent({type: 'MESSAGES_SNAPSHOT', omittedTurns: 0, messages: [
                {id: 'u-1', role: 'user', content: 'Before'},
                {id: 'a-free', role: 'assistant', content: 'Said before', toolCalls: []},
            ]});
            return finished();
        });
        const {result} = await setup();
        await send(result);
        const before = result.current.messages.find((message) => message.text === 'Said before');
        expect(before).toMatchObject({role: 'assistant', messageIds: ['a-free']});
        expect(before.turn_id).toBeUndefined();
    });

    it('a conversation left while it is read: its read stopped', async () => {
        let signal;
        client.getConversationState.mockImplementationOnce((_id, options) => new Promise(() => {
            signal = options.signal;
        }));
        const {result} = await setup();
        act(() => {
            void result.current.resumeConversation('existing');
        });
        await waitFor(() => expect(signal).toBeDefined());
        await act(async () => {
            await result.current.resumeConversation('other');
        });
        expect(signal.aborted).toBe(true);
        expect(result.current.conversation).toEqual(other);
    });

    it('the list read again without the conversation shown: the conversation kept as it was', async () => {
        const {result} = await setup();
        await act(async () => {
            await result.current.resumeConversation('existing');
        });
        client.listConversations.mockResolvedValue([other]);
        await act(async () => {
            await result.current.refreshConversations();
        });
        expect(result.current.conversations).toEqual([other]);
        expect(result.current.conversation).toEqual(existing);
    });

    it('nothing running: a stop says nothing; nothing queued: nothing taken back', async () => {
        const {result} = await setup();
        act(() => result.current.stop());
        expect(result.current.notice).toBe('');
        let taken;
        act(() => {
            taken = result.current.takeQueued();
        });
        expect(taken).toBeNull();
    });

    it('a procedure asked alone, refused at the limit of the turns: queued again as the procedure, no words', async () => {
        client.run.mockRejectedValueOnce(new AiAgentError('too_many_user_requests', 'Too many turns.', 429));
        const {result} = await setup();
        await send(result, '/morning-check', undefined, undefined, 'morning-check');
        expect(result.current.queued).toMatchObject({text: '', skill: 'morning-check'});
    });

    it('a conversation told partial while its turn runs, selected again meanwhile: not read under its run', async () => {
        let finish;
        client.run.mockImplementationOnce((_id, _input, {onEvent}) => new Promise((resolve) => {
            onEvent({type: 'MESSAGES_SNAPSHOT', omittedTurns: 2, messages: [{id: 'turn-8:1', role: 'user', content: 'Later'}]});
            finish = () => resolve(finished());
        }));
        const {result} = await setup();
        act(() => {
            void result.current.send('hello');
        });
        await waitFor(() => expect(result.current.partial).toBe(true));
        await act(async () => {
            await result.current.resumeConversation('new');
        });
        expect(client.getMessages).not.toHaveBeenCalled();
        await act(async () => finish());
        expect(result.current.pending).toBe('');
    });

    it('a message refused at the limit of the turns, sent on a model chosen: queued again with that model', async () => {
        client.getCapabilities = vi.fn().mockResolvedValue({feedback: true, models: true});
        client.listModels = vi.fn().mockResolvedValue([{id: 'default', default: true, ready: true}, {id: 'luna', ready: true}]);
        client.run.mockRejectedValueOnce(new AiAgentError('too_many_user_requests', 'Too many turns.', 429));
        const {result} = await setup();
        await waitFor(() => expect(result.current.models).not.toBeNull());
        await send(result, 'hello', undefined, 'luna');
        expect(result.current.queued).toMatchObject({text: 'hello', model: 'luna'});
    });

    describe('the lists the agent may not serve', () => {
        it('the skills not read: read again with the next action of the user', async () => {
            client.getCapabilities = vi.fn().mockResolvedValue({feedback: true, skills: true});
            client.listSkills = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue([{name: 'node', description: 'Read a node.'}]);
            const {result} = await setup();
            await waitFor(() => expect(client.listSkills).toHaveBeenCalledTimes(1));
            expect(result.current.skills).toBeNull();
            await act(async () => {
                await result.current.resumeConversation('existing');
            });
            await waitFor(() => expect(result.current.skills).toEqual([{name: 'node', description: 'Read a node.'}]));
            expect(client.listSkills).toHaveBeenCalledTimes(2);
        });

        it.each([
            ['none the default: the first ready', [{id: 'a', ready: false}, {id: 'b', ready: true}, {id: 'c', ready: true}], 'b'],
            ['none ready: none', [{id: 'a', ready: false}, {id: 'b', ready: false}], null],
        ])('the model of a new conversation, %s', async (_, list, model) => {
            client.getCapabilities = vi.fn().mockResolvedValue({feedback: true, models: true});
            client.listModels = vi.fn().mockResolvedValue(list);
            const {result} = await setup();
            await waitFor(() => expect(result.current.models).toEqual(list));
            expect(result.current.model).toBe(model);
        });
    });
});
