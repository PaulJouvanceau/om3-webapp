import React from 'react';
import {render, screen, fireEvent, waitFor, act} from '@testing-library/react';
import {vi} from 'vitest';
import {ContainerLogs} from '../ContainerLogs';
import {isContainerResource} from '../../app/resource-sessions';

/** A followed body: its chunks, then open; `ends`, closed after them. */
const body = (chunks, {ends = false} = {}) => ({
    getReader: () => {
        let i = 0;
        return {
            read: () => (i < chunks.length
                ? Promise.resolve({value: new TextEncoder().encode(chunks[i++]), done: false})
                : ends ? Promise.resolve({done: true}) : new Promise(() => {})),
            releaseLock: vi.fn(),
        };
    },
});

/** The daemon answers each read of the logs with the next of `answers`, the last one again past them. */
const answers = (...list) => {
    let n = 0;
    global.fetch = vi.fn((url, options) => Promise.resolve().then(() => {
        if (options?.signal?.aborted) throw Object.assign(new Error('aborted'), {name: 'AbortError'});
        return list[Math.min(n++, list.length - 1)]();
    }));
};
const ok = (chunks, options) => () => ({ok: true, status: 200, body: body(chunks, options)});
const lines = () => [...screen.getByRole('log', {name: 'Container log lines'}).querySelectorAll('.container-log-line')].map((l) => l.textContent);
const reads = () => global.fetch.mock.calls.filter(([, options]) => !options?.signal?.aborted).map(([url]) => url);

describe('ContainerLogs', () => {
    beforeEach(() => localStorage.setItem('authToken', 'tok'));
    afterEach(() => localStorage.clear());

    test('a container by its type, else by its section', () => {
        expect(isContainerResource('container#1', 'container.docker')).toBe(true);
        expect(isContainerResource('container#1', 'container.podman')).toBe(true);
        expect(isContainerResource('app#1', 'app.simple')).toBe(false);
        expect(isContainerResource('container#1', undefined)).toBe(true);
        expect(isContainerResource('fs#1', undefined)).toBe(false);
    });

    test('follows the container on the first node it is up on, its last lines first, as root reads them', async () => {
        answers(ok(['first line\nsecond ', 'line\n']));
        render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1', 'n2']} upNodes={['n2']}/>);
        await waitFor(() => expect(lines()).toEqual(['first line', 'second line']));
        expect(reads()).toEqual(['/api/node/name/n2/instance/path/prod/svc/web/container/log?rid=container%231&follow=true&lines=200']);
        expect(global.fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer tok');
        expect(screen.getByText('Connected').parentElement).toHaveAttribute('data-state', 'up');
    });

    test('opened before the instances are known: read once they are', async () => {
        answers(ok(['ready\n']));
        const {rerender} = render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={[]}/>);
        expect(global.fetch).not.toHaveBeenCalled();
        rerender(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1', 'n2']} upNodes={['n2']}/>);
        await waitFor(() => expect(lines()).toEqual(['ready']));
        expect(reads()).toEqual(['/api/node/name/n2/instance/path/prod/svc/web/container/log?rid=container%231&follow=true&lines=200']);
    });

    test('another node chosen: its container read, the lines of the other gone', async () => {
        answers(ok(['on n2\n']), ok(['on n1\n']));
        render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1', 'n2']} upNodes={['n2']}/>);
        await waitFor(() => expect(lines()).toEqual(['on n2']));
        fireEvent.change(screen.getByRole('combobox', {name: 'Node of the container'}), {target: {value: 'n1'}});
        await waitFor(() => expect(lines()).toEqual(['on n1']));
        expect(reads().at(-1)).toContain('/node/name/n1/');
    });

    test('the node changing on its own, the instances known: the lines of the first dropped, the last lines of the other read', async () => {
        answers(ok(['stopped on n1\n'], {ends: true}), ok(['running on n2\n']));
        // Opened before the status of the instances: up nowhere yet, the first node read.
        const {rerender} = render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1', 'n2']} upNodes={[]}/>);
        await waitFor(() => expect(lines()).toEqual(['stopped on n1']));
        // Up on n2, known now: read there.
        rerender(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1', 'n2']} upNodes={['n2']}/>);
        await waitFor(() => expect(lines()).toEqual(['running on n2']));
        expect(reads().at(-1)).toBe('/api/node/name/n2/instance/path/prod/svc/web/container/log?rid=container%231&follow=true&lines=200');
    });

    test('the node changing while paused: none of its lines shown under the other, its last lines read on resuming', async () => {
        answers(ok(['on n1\n']), ok(['on n2\n']));
        const {rerender} = render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1', 'n2']} upNodes={['n1']}/>);
        await waitFor(() => expect(lines()).toEqual(['on n1']));
        fireEvent.click(screen.getByRole('button', {name: 'Pause'}));
        rerender(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1', 'n2']} upNodes={['n2']}/>);
        await waitFor(() => expect(lines()).toEqual([]));
        await act(async () => fireEvent.click(screen.getByRole('button', {name: 'Resume'})));
        await waitFor(() => expect(lines()).toEqual(['on n2']));
        expect(reads().at(-1)).toMatch(/\/node\/name\/n2\/.*&lines=200$/);
    });

    test('refused to a user not root: said', async () => {
        answers(() => ({ok: false, status: 403}));
        render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1']}/>);
        expect(await screen.findByText('Reading the logs of a container takes the root role.')).toBeInTheDocument();
        expect(screen.getByText('Disconnected').parentElement).toHaveAttribute('data-state', 'down');
    });

    test('the stream ended while the container runs (the daemon restarted): said, read again without its last lines twice', async () => {
        answers(ok(['before\n'], {ends: true}), ok(['after\n']));
        render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1']} upNodes={['n1']}/>);
        await waitFor(() => expect(screen.getByText(/were lost/)).toBeInTheDocument());
        await waitFor(() => expect(lines()).toEqual(['before', 'after']), {timeout: 3000});
        expect(reads().at(-1)).toMatch(/&lines=0$/);
        expect(screen.queryByText(/were lost/)).not.toBeInTheDocument();
    });

    test('no container there (removed as it stopped): said once, not as a line, read again once it runs', async () => {
        // As the daemon passes the runtime's answer on: an HTTP 200, the stream ended at once.
        answers(ok(['Error response from daemon: No such container: encap.container.1\n'], {ends: true}), ok(['booted\n']));
        const {rerender} = render(<ContainerLogs path="encap" rid="container#1" nodes={['n1']} upNodes={[]}/>);
        expect(await screen.findByText(/No container container#1 on n1/)).toBeInTheDocument();
        expect(screen.queryByRole('log', {name: 'Container log lines'}).querySelectorAll('.container-log-line')).toHaveLength(0);
        expect(screen.queryByText(/were lost/)).not.toBeInTheDocument();
        // Not read again while it does not run.
        await new Promise((r) => setTimeout(r, 1500));
        expect(global.fetch).toHaveBeenCalledTimes(1);
        // It runs: read.
        rerender(<ContainerLogs path="encap" rid="container#1" nodes={['n1']} upNodes={['n1']}/>);
        await waitFor(() => expect(lines()).toEqual(['booted']));
        expect(screen.queryByText(/No container/)).not.toBeInTheDocument();
    });

    test('a container stopped: its last lines, said stopped, not read again', async () => {
        answers(ok(['last words\n'], {ends: true}));
        render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1']} upNodes={[]}/>);
        await waitFor(() => expect(lines()).toEqual(['last words']));
        expect(await screen.findByText(/container#1 does not run on n1/)).toBeInTheDocument();
        await new Promise((r) => setTimeout(r, 1500));
        expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    test('up, yet the stream ending at once: read again later each time, not every second', async () => {
        vi.useFakeTimers({shouldAdvanceTime: true});
        try {
            answers(ok(['Error response from daemon: No such container: x\n'], {ends: true}));
            render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1']} upNodes={['n1']}/>);
            await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
            // 2s, then 4s, then 8s: 3 reads more in 14s, not 14.
            await act(async () => { await vi.advanceTimersByTimeAsync(14500); });
            expect(global.fetch.mock.calls.length).toBeLessThanOrEqual(4);
            expect(screen.getByText(/No container container#1 on n1/)).toBeInTheDocument();
        } finally {
            vi.useRealTimers();
        }
    });

    test('refused for now (its daemon restarting): its status said, read again until it answers, its last lines still read', async () => {
        vi.useFakeTimers({shouldAdvanceTime: true});
        try {
            answers(() => ({ok: false, status: 500}), () => ({ok: false, status: 429}), ok(['last words\n']));
            render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1']} upNodes={['n1']}/>);
            expect(await screen.findByText('HTTP error! status: 500')).toBeInTheDocument();
            await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
            expect(await screen.findByText('HTTP error! status: 429')).toBeInTheDocument();
            await act(async () => { await vi.advanceTimersByTimeAsync(4100); });
            await waitFor(() => expect(lines()).toEqual(['last words']));
            expect(reads().at(-1)).toMatch(/&lines=200$/);
            expect(screen.queryByText(/HTTP error/)).not.toBeInTheDocument();
        } finally {
            vi.useRealTimers();
        }
    });

    test('lost, then refused for now: read again without its last lines twice; closed, not any more', async () => {
        vi.useFakeTimers({shouldAdvanceTime: true});
        try {
            answers(ok(['before\n'], {ends: true}), () => ({ok: false, status: 500}));
            const {unmount} = render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1']} upNodes={['n1']}/>);
            await waitFor(() => expect(lines()).toEqual(['before']));
            await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
            await act(async () => { await vi.advanceTimersByTimeAsync(4100); });
            expect(global.fetch).toHaveBeenCalledTimes(3);
            expect(reads().at(-1)).toMatch(/&lines=0$/);
            unmount();
            await vi.advanceTimersByTimeAsync(40000);
            expect(global.fetch).toHaveBeenCalledTimes(3);
        } finally {
            vi.useRealTimers();
        }
    });

    test('refused for good (403): not read again', async () => {
        vi.useFakeTimers({shouldAdvanceTime: true});
        try {
            answers(() => ({ok: false, status: 403}));
            render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1']} upNodes={['n1']}/>);
            await screen.findByText('Reading the logs of a container takes the root role.');
            await act(async () => { await vi.advanceTimersByTimeAsync(40000); });
            expect(global.fetch).toHaveBeenCalledTimes(1);
        } finally {
            vi.useRealTimers();
        }
    });

    test('the lines searched', async () => {
        answers(ok(['level=info ready\nlevel=error boom\n']));
        render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1']}/>);
        await waitFor(() => expect(lines()).toHaveLength(2));
        fireEvent.change(screen.getByPlaceholderText('Search logs...'), {target: {value: 'ERROR'}});
        expect(lines()).toEqual(['level=error boom']);
        expect(screen.getByText('1 / 2 lines')).toBeInTheDocument();
    });

    test('paused, nothing read; resumed, read again from now', async () => {
        // Resumed, the daemon sends what comes after (lines=0): nothing yet.
        answers(ok(['one\n']), ok([]));
        render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1']}/>);
        await waitFor(() => expect(lines()).toEqual(['one']));
        fireEvent.click(screen.getByRole('button', {name: 'Pause'}));
        expect(screen.getByText('Disconnected')).toBeInTheDocument();
        await act(async () => fireEvent.click(screen.getByRole('button', {name: 'Resume'})));
        // The first read stopped by the pause, the second from now.
        await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
        expect(global.fetch.mock.calls[1][0]).toMatch(/&lines=0$/);
        expect(lines()).toEqual(['one']);
    });

    test('the stream cut by a network error while up: said lost, read again from now', async () => {
        const cut = () => ({ok: true, status: 200, body: {getReader: () => ({read: () => Promise.reject(new TypeError('network error'))})}});
        answers(cut, ok(['back\n']));
        render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1']} upNodes={['n1']}/>);
        expect(await screen.findByText(/were lost/)).toBeInTheDocument();
        expect(screen.getByText('Disconnected')).toBeInTheDocument();
        await waitFor(() => expect(lines()).toEqual(['back']), {timeout: 3000});
        expect(reads().at(-1)).toMatch(/&lines=0$/);
    });

    test('the lines cleared: none shown, the clear button disabled', async () => {
        answers(ok(['one\ntwo\n']));
        render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1']}/>);
        await waitFor(() => expect(lines()).toEqual(['one', 'two']));
        fireEvent.click(screen.getByRole('button', {name: 'Clear logs'}));
        expect(lines()).toEqual([]);
        expect(screen.getByText('The container wrote nothing yet.')).toBeInTheDocument();
        expect(screen.getByRole('button', {name: 'Clear logs'})).toBeDisabled();
    });

    test('the lines shown downloaded as a text file named after the node, the object and the resource', async () => {
        answers(ok(['level=info ready\nlevel=error boom\n']));
        const blobs = [];
        const createObjectURL = vi.fn((blob) => {
            blobs.push(blob);
            return 'blob:logs';
        });
        const revokeObjectURL = vi.fn();
        const saved = {createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL};
        Object.assign(URL, {createObjectURL, revokeObjectURL});
        const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
            clicked.anchor = {href: this.href, download: this.download};
        });
        try {
            render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1']}/>);
            await waitFor(() => expect(lines()).toHaveLength(2));
            fireEvent.change(screen.getByPlaceholderText('Search logs...'), {target: {value: 'error'}});
            fireEvent.click(screen.getByRole('button', {name: 'Download logs'}));
            expect(clicked).toHaveBeenCalledTimes(1);
            expect(clicked.anchor.href).toBe('blob:logs');
            expect(clicked.anchor.download).toMatch(/^n1-prod_svc_web-container_1-.+\.log$/);
            const text = await new Promise((resolve) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.readAsText(blobs[0]);
            });
            expect(text).toBe('level=error boom');
            expect(revokeObjectURL).toHaveBeenCalledWith('blob:logs');
        } finally {
            clicked.mockRestore();
            Object.assign(URL, saved);
        }
    });

    /** A body whose chunks the test sends: `push(text)`, `fail(error)`. */
    const held = () => {
        const pending = [];
        const control = {
            push: (text) => pending.shift().resolve({value: new TextEncoder().encode(text), done: false}),
            fail: (error) => pending.shift().reject(error),
            end: () => pending.shift().resolve({done: true}),
            waiting: () => pending.length,
        };
        control.answer = () => ({ok: true, status: 200, body: {getReader: () => ({
            read: () => new Promise((resolve, reject) => pending.push({resolve, reject})),
        })}});
        return control;
    };

    test('another error of the daemon: said with its status', async () => {
        answers(() => ({ok: false, status: 500}));
        render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1']}/>);
        expect(await screen.findByText('HTTP error! status: 500')).toBeInTheDocument();
    });

    test('the last line of a stream ended without its line end: shown all the same', async () => {
        answers(ok(['one\ntwo'], {ends: true}));
        render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1']} upNodes={[]}/>);
        await waitFor(() => expect(lines()).toEqual(['one', 'two']));
    });

    test('a search matching none of the lines: said so', async () => {
        answers(ok(['level=info ready\n']));
        render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1']}/>);
        await waitFor(() => expect(lines()).toHaveLength(1));
        fireEvent.change(screen.getByPlaceholderText('Search logs...'), {target: {value: 'panic'}});
        expect(screen.getByText('No logs match current filters')).toBeInTheDocument();
    });

    test('no longer followed: the lines coming counted on the button back to the end, which follows again', async () => {
        const stream = held();
        answers(stream.answer);
        render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1']}/>);
        await waitFor(() => expect(stream.waiting()).toBe(1));
        await act(async () => stream.push('one\n'));
        fireEvent.click(screen.getByRole('button', {name: 'Following'}));
        expect(screen.getByRole('button', {name: 'Follow'})).toHaveAttribute('aria-pressed', 'false');
        expect(screen.getByRole('button', {name: 'Latest lines'})).toBeInTheDocument();
        await act(async () => stream.push('two\nthree\n'));
        fireEvent.click(screen.getByRole('button', {name: '2 new lines'}));
        expect(screen.getByRole('button', {name: 'Following'})).toHaveAttribute('aria-pressed', 'true');
        fireEvent.click(screen.getByRole('button', {name: 'Following'}));
        fireEvent.click(screen.getByRole('button', {name: 'Follow'}));
        expect(screen.getByRole('button', {name: 'Following'})).toBeInTheDocument();
    });

    test.each([
        ['a chunk', (stream) => stream.push('late\n')],
        ['an error', (stream) => stream.fail(Object.assign(new Error('aborted'), {name: 'AbortError'}))],
    ])('paused while a read waits, %s coming after: not shown, nothing read again', async (_, after) => {
        const stream = held();
        answers(stream.answer);
        render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1']} upNodes={['n1']}/>);
        await waitFor(() => expect(stream.waiting()).toBe(1));
        await act(async () => stream.push('one\n'));
        fireEvent.click(screen.getByRole('button', {name: 'Pause'}));
        await act(async () => after(stream));
        expect(lines()).toEqual(['one']);
        expect(screen.queryByText(/were lost/)).not.toBeInTheDocument();
        await act(async () => { await new Promise((r) => setTimeout(r, 1100)); });
        expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    test('a stream that lasted, then ended while up: read again after a second, not later as one ending at once', async () => {
        vi.useFakeTimers({shouldAdvanceTime: true});
        try {
            const stream = held();
            answers(stream.answer, ok([]));
            render(<ContainerLogs path="prod/svc/web" rid="container#1" nodes={['n1']} upNodes={['n1']}/>);
            await waitFor(() => expect(stream.waiting()).toBe(1));
            await act(async () => { await vi.advanceTimersByTimeAsync(11000); });
            await act(async () => stream.end());
            expect(global.fetch).toHaveBeenCalledTimes(1);
            await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
            expect(global.fetch).toHaveBeenCalledTimes(2);
        } finally {
            vi.useRealTimers();
        }
    });
});
