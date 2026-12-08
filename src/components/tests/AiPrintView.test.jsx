import React, {StrictMode} from 'react';
import {fireEvent, render, waitFor} from '@testing-library/react';
import {afterEach, describe, expect, test, vi} from 'vitest';
import AiPrintView from '../AiPrintView.jsx';

const doc = {
    title: 'Why is web down',
    clusterName: 'Lab cluster',
    messages: [
        {id: 't1:1', turn_id: 't1', role: 'user', text: 'Why?', created_at: '2026-11-26T09:00:00Z'},
        {id: 't1:2', turn_id: 't1', role: 'assistant', text: 'See [docs](https://docs.example).', created_at: '2026-11-26T09:00:10Z'},
    ],
    exportedAt: new Date('2026-11-26T10:00:00Z'),
    timeZone: 'UTC',
};

describe('the print of a conversation', () => {
    afterEach(() => {
        document.documentElement.classList.remove('dark');
    });

    test('makes the sheet ready in a frame of its own, in the light theme, under StrictMode, the page as it is', async () => {
        document.documentElement.classList.add('dark');
        document.title = 'Lab cluster';
        const onReady = vi.fn();
        const view = render(
            <StrictMode>
                <AiPrintView doc={doc} onReady={onReady}/>
            </StrictMode>
        );
        await waitFor(() => expect(onReady).toHaveBeenCalled());
        const frame = document.querySelector('iframe[aria-hidden="true"]');
        expect(onReady).toHaveBeenLastCalledWith(frame.contentWindow);
        const sheet = frame.contentDocument;
        expect(sheet.title).toBe('why-is-web-down-2026-11-26');
        expect(sheet.documentElement).not.toHaveClass('dark');
        expect(sheet.body.querySelectorAll('.ai-print')).toHaveLength(1);
        expect(sheet.body.textContent).toContain('Why?');
        expect(sheet.body.querySelector('a[href="https://docs.example/"]')).not.toBeNull();
        // The page is not touched.
        expect(document.documentElement).toHaveClass('dark');
        expect(document.title).toBe('Lab cluster');
        expect(document.body.querySelector(':scope > .ai-print')).toBeNull();
        view.unmount();
        expect(document.querySelector('iframe[aria-hidden="true"]')).toBeNull();
    });

    test('untitled, its steps and the steps not kept, a question not yet answered, an answer alone; a second load of the frame not taken again', async () => {
        const onReady = vi.fn();
        const view = render(
            <AiPrintView
                doc={{
                    ...doc,
                    title: '  ',
                    messages: [
                        {id: 't1:1', turn_id: 't1', role: 'user', text: 'Status?', created_at: '2026-11-26T09:00:00Z'},
                        {
                            id: 't1:2', turn_id: 't1', role: 'assistant', text: 'Up.', created_at: '2026-11-26T09:00:10Z', model_id: 'haiku',
                            history: {steps: [{id: 'c1', tool: 'get_object_status', arguments: {path: 'prod/svc/web'}, status: 'failed'}], stepsOmitted: 2},
                        },
                        {id: 't2:1', turn_id: 't2', role: 'user', text: 'And now?', created_at: '2026-11-26T09:01:00Z'},
                        {id: 't3:1', turn_id: 't3', role: 'assistant', text: 'Alone.', created_at: '2026-11-26T09:02:00Z'},
                    ],
                }}
                onReady={onReady}
            />
        );
        await waitFor(() => expect(onReady).toHaveBeenCalledTimes(1));
        const frame = document.querySelector('iframe[aria-hidden="true"]');
        const sheet = frame.contentDocument.body;
        expect(sheet.querySelector('h1')).toHaveTextContent('Untitled conversation');
        expect(sheet.textContent).toContain('Steps');
        expect(sheet.textContent).toContain('2 steps not kept in the history');
        expect(sheet.textContent).toContain('haiku');
        const turns = sheet.querySelectorAll('.ai-print-turn');
        expect(turns).toHaveLength(3);
        expect(turns[1]).toHaveTextContent('And now?');
        expect(turns[1].querySelectorAll('h2')).toHaveLength(1);
        // An answer of no question kept: its answer alone.
        expect(turns[2].querySelectorAll('h2')).toHaveLength(1);
        expect(turns[2]).toHaveTextContent('Alone.');
        fireEvent.load(frame);
        expect(onReady).toHaveBeenCalledTimes(1);
        view.unmount();
    });
});
