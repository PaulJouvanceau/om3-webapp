import {describe, expect, test} from "vitest";
import {streamOf, streamReached} from "../heartbeat-progress";

const store = (streams) => ({heartbeatStatus: {n1: {streams}}});

describe("streamOf", () => {
    test("the stream of the node by its id, none for a node or a store without it", () => {
        const rx = {id: "hb#1.rx", state: "running"};
        expect(streamOf(store([rx]), "n1", "hb#1.rx")).toBe(rx);
        expect(streamOf(store([rx]), "n2", "hb#1.rx")).toBeUndefined();
        expect(streamOf(undefined, "n1", "hb#1.rx")).toBeUndefined();
    });
});

describe("streamReached", () => {
    test("stop: done once the stream is stopped", () => {
        const done = streamReached({node: "n1", id: "hb#1.rx", action: "stop"});
        expect(done(store([{id: "hb#1.rx", state: "running"}]))).toBe(false);
        expect(done(store([{id: "hb#1.rx", state: "stopped"}]))).toBe(true);
    });

    test("start: done once the stream runs, not while the node does not report it", () => {
        const done = streamReached({node: "n1", id: "hb#1.rx", action: "start"});
        expect(done(store([]))).toBe(false);
        expect(done(store([{id: "hb#1.rx", state: "stopped"}]))).toBe(false);
        expect(done(store([{id: "hb#1.rx", state: "running"}]))).toBe(true);
    });

    test("restart: done once the stream runs created anew", () => {
        const done = streamReached({node: "n1", id: "hb#1.rx", action: "restart", createdBefore: "t1"});
        expect(done(store([{id: "hb#1.rx", state: "running", created_at: "t1"}]))).toBe(false);
        expect(done(store([{id: "hb#1.rx", state: "running", created_at: "t2"}]))).toBe(true);
    });
});
