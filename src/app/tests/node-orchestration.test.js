import {describe, expect, test} from "vitest";
import {nodeOrchestrationOf} from "../node-actions";

// A node monitor as om3 sends it: a cluster orchestration its global expect, set on
// every node (daemon/nmon), a drain the local expect of the node alone.
const monitor = (fields) => ({state: "idle", global_expect: "none", local_expect: "none", orchestration_id: "o-1", ...fields});

describe("the orchestration a node monitor says runs", () => {
    test("one of the cluster, by its global expect: not the node's own", () => {
        for (const globalExpect of ["frozen", "unfrozen", "upgraded"]) {
            expect(nodeOrchestrationOf(monitor({global_expect: globalExpect}))).toEqual({globalExpect, orchestrationId: "o-1", drain: false});
        }
    });

    test("a drain, by the local expect of the node: the node's own", () => {
        expect(nodeOrchestrationOf(monitor({state: "draining", local_expect: "drained"}))).toEqual({globalExpect: "drained", orchestrationId: "o-1", drain: true});
        expect(nodeOrchestrationOf(monitor({local_expect: "drained", orchestration_id: "00000000-0000-0000-0000-000000000000"}))).toEqual({globalExpect: "drained", orchestrationId: null, drain: true});
    });

    test("a cluster one while the node drains: the cluster's, its abort stopping the drain too", () => {
        expect(nodeOrchestrationOf(monitor({global_expect: "frozen", local_expect: "drained"}))).toEqual({globalExpect: "frozen", orchestrationId: "o-1", drain: false});
    });

    test("none at rest, nor of no monitor", () => {
        expect(nodeOrchestrationOf(monitor({}))).toEqual({globalExpect: null, orchestrationId: null, drain: false});
        expect(nodeOrchestrationOf(undefined)).toEqual({globalExpect: null, orchestrationId: null, drain: false});
    });
});
