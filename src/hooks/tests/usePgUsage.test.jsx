import {act, renderHook} from '@testing-library/react';
import {vi, describe, test, expect, beforeEach, afterEach} from 'vitest';
import {PG_FIRST_RATE_MS, PG_SAME_RETRY_MS, resetPgUsage, usePgReadings} from '../usePgUsage';

/** A reading of the opensvc slice of a node, its walk at `at` seconds, `usec` of cpu used. */
const page = (at, usec) => [
    `opensvc_pg_collected_at_seconds{collection="walk"} ${at}`,
    'opensvc_pg_cgroup_exists{namespace="",path="",scope="opensvc"} 1',
    `opensvc_pg_cgroup_cpu_usage_usec{namespace="",path="",scope="opensvc"} ${usec}`,
    'opensvc_pg_cgroup_memory_current_bytes{namespace="",path="",scope="opensvc"} 1024',
].join('\n');

describe('usePgReadings', () => {
    /** The readings the daemon answers, one each read, the last again once they run out. */
    let answers;
    let reads;

    beforeEach(() => {
        vi.useFakeTimers();
        resetPgUsage();
        localStorage.setItem('authToken', 'tok');
        reads = 0;
        vi.spyOn(global, 'fetch').mockImplementation(async () => {
            const text = answers[Math.min(reads, answers.length - 1)];
            reads += 1;
            return new Response(text, {status: 200});
        });
    });

    afterEach(() => {
        resetPgUsage();
        vi.useRealTimers();
        vi.restoreAllMocks();
        localStorage.clear();
    });

    const settle = () => act(async () => {
        await vi.advanceTimersByTimeAsync(0);
    });

    test('the same reading again, a scrape apart: read again after the window, the rate counted then', async () => {
        // The first reading, then the same one at the read for the rate, then a new one.
        answers = [page(100, 1000000), page(100, 1000000), page(102, 3000000)];
        const {result} = renderHook(() => usePgReadings(['n1']));
        await settle();
        expect(reads).toBe(1);
        expect(result.current.totals.n1.cpu ?? null).toBeNull();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(PG_FIRST_RATE_MS);
        });
        expect(reads).toBe(2);
        // The same reading: no rate, read again after the window.
        expect(result.current.totals.n1.cpu ?? null).toBeNull();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(PG_SAME_RETRY_MS);
        });
        expect(reads).toBe(3);
        // 2 s of cpu over 2 s: one cpu.
        expect(result.current.totals.n1.cpu).toBeCloseTo(1);
    });

    test('a node two views ask for, one leaving: still read, its readings kept for the other', async () => {
        answers = [page(100, 1000000)];
        const first = renderHook(() => usePgReadings(['n1']));
        const second = renderHook(() => usePgReadings(['n1']));
        await settle();
        expect(second.result.current.totals.n1).toBeDefined();
        first.unmount();
        expect(second.result.current.totals.n1).toBeDefined();
        const before = reads;
        await act(async () => {
            await vi.advanceTimersByTimeAsync(12000);
        });
        expect(reads).toBeGreaterThan(before);
        second.unmount();
    });
});
