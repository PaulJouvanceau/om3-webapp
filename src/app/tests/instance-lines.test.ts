import { describe, expect, test } from "vitest";
import { groupedByObject, instanceLines, isProblem, objectGroups, quietReason } from "../instance-lines";

const ZERO = "0001-01-01T00:00:00Z";
const SET = "2026-12-07T10:00:00Z";

describe("instanceLines", () => {
  const statuses = {
    "ns1/svc/web": {
      n1: { avail: "up", overall: "up", provisioned: "true", frozen_at: ZERO, stopped_at: ZERO, last_started_at: SET },
      n2: { avail: "down", overall: "down", provisioned: "true", frozen_at: SET, stopped_at: ZERO, last_started_at: ZERO },
    },
    "cfg/conf": { n1: { avail: "n/a", overall: "n/a", provisioned: "n/a" } },
    "ns1/svc/gone": { n1: undefined },
  };
  const monitors = {
    "n1:ns1/svc/web": { state: "idle", global_expect: "none", local_expect: "started", is_ha_leader: true },
    "n2:ns1/svc/web": { state: "start failed", global_expect: "started", local_expect: "none" },
  };
  const configs = { "ns1/svc/web": { n1: { topology: "failover", orchestrate: "ha" } } };

  test("a line per instance the store holds, from its status, its monitor and its configuration", () => {
    const lines = instanceLines(statuses, monitors, configs, { "ns1/svc/web": { avail: "up" } });
    expect(lines.map((l) => l.key)).toEqual(["ns1/svc/web@n1", "ns1/svc/web@n2", "cfg/conf@n1"]);
    const [n1, n2, conf] = lines;
    expect(n1).toMatchObject({
      object: "ns1/svc/web", node: "n1", kind: "svc", namespace: "ns1", avail: "up", leader: true,
      monitorState: "idle", globalExpect: "", localExpect: "started", topology: "failover", orchestrate: "ha",
      startedAt: SET, quiet: null, marks: ["leader"],
    });
    // Frozen, its monitor failed, a global expect; never started: no time.
    expect(n2).toMatchObject({ frozen: true, globalExpect: "started", localExpect: "", startedAt: "", marks: ["frozen", "failed"] });
    expect(conf).toMatchObject({ kind: "cfg", namespace: "root", avail: "n/a", monitorState: "", topology: "", marks: [] });
  });

  test("not provisioned, or partly: marked; stopped on purpose: marked", () => {
    const lines = instanceLines(
      { "ns1/svc/a": { n1: { avail: "down", provisioned: "false", stopped_at: SET }, n2: { avail: "up", provisioned: "mixed" } } },
      {}, {}, {},
    );
    expect(lines.map((l) => l.marks)).toEqual([["stopped", "notProvisioned"], ["notProvisioned"]]);
    expect(lines[0]?.quiet).toBe("stopped");
  });

  test("evicted by the monitor's switch, its object up on another node: failed, a problem though its down is passive", () => {
    // om3 evicts the instance a switch stopped for a resource down (imon): out of the
    // placement until cleared, as the status board says it.
    const lines = instanceLines(
      {
        "ns1/svc/a": {
          n1: { avail: "down", overall: "down", provisioned: "true" },
          n2: { avail: "up", overall: "up", provisioned: "true" },
        },
      },
      {
        "n1:ns1/svc/a": { state: "evicted", global_expect: "none", local_expect: "none" },
        "n2:ns1/svc/a": { state: "idle", global_expect: "none", local_expect: "started" },
      },
      {},
      { "ns1/svc/a": { avail: "up" } },
    );
    const [evicted, up] = lines;
    expect(evicted).toMatchObject({ monitorState: "evicted", quiet: "passive", marks: ["failed"] });
    expect(isProblem(evicted!)).toBe(true);
    expect(up?.marks).toEqual([]);
    // The other states a monitor gives up in, the same.
    for (const state of ["start failed", "stop failed", "provision failed", "unprovision failed", "purge failed", "delete failed"]) {
      const [line] = instanceLines({ "ns1/svc/a": { n1: { avail: "down" } } }, { "n1:ns1/svc/a": { state } }, {}, {});
      expect(line?.marks).toEqual(["failed"]);
    }
  });

  test("nothing held, nothing listed", () => {
    expect(instanceLines({}, {}, {}, {})).toEqual([]);
  });
});

describe("quietReason and isProblem", () => {
  test("down: stopped on purpose, or passive, its object up on another node; else a problem", () => {
    expect(quietReason("down", true, "down")).toBe("stopped");
    expect(quietReason("down", false, "up")).toBe("passive");
    expect(quietReason("down", false, "stdby up")).toBe("passive");
    expect(quietReason("down", false, "down")).toBeNull();
    expect(quietReason("up", true, "up")).toBeNull();
  });

  test("stdby down, its standby resources down, red in om mon: stopped on purpose, else a problem, passive or not", () => {
    expect(quietReason("stdby down", false, "up")).toBeNull();
    expect(quietReason("stdby down", false, "down")).toBeNull();
    expect(quietReason("stdby down", true, "up")).toBe("stopped");
  });

  const line = (over: object) => ({
    ...instanceLines({ "ns1/svc/a": { n1: { avail: "up", overall: "up" } } }, {}, {}, {})[0]!,
    ...over,
  });
  test("down for no reason, in warn, degraded or its monitor failed: a problem", () => {
    expect(isProblem(line({}))).toBe(false);
    expect(isProblem(line({ avail: "down", quiet: null }))).toBe(true);
    expect(isProblem(line({ avail: "down", quiet: "passive" }))).toBe(false);
    expect(isProblem(line({ avail: "stdby down", quiet: null }))).toBe(true);
    expect(isProblem(line({ avail: "stdby down", quiet: "stopped" }))).toBe(false);
    expect(isProblem(line({ avail: "warn" }))).toBe(true);
    expect(isProblem(line({ overall: "warn" }))).toBe(true);
    expect(isProblem(line({ marks: ["failed"] }))).toBe(true);
    expect(isProblem(line({ marks: ["frozen"] }))).toBe(false);
  });
});

describe("groupedByObject and objectGroups", () => {
  const l = (object: string, node: string) => ({ object, node });

  test("the lines of each object together, where its first line is, in their own order", () => {
    const sorted = [l("b", "n2"), l("a", "n1"), l("b", "n1"), l("c", "n1"), l("a", "n2")];
    expect(groupedByObject(sorted)).toEqual([l("b", "n2"), l("b", "n1"), l("a", "n1"), l("a", "n2"), l("c", "n1")]);
    expect(groupedByObject([])).toEqual([]);
  });

  test("the lines of an object next to each other, a group", () => {
    expect(objectGroups([l("b", "n2"), l("b", "n1"), l("a", "n1"), l("a", "n2"), l("c", "n1")]))
      .toEqual([[l("b", "n2"), l("b", "n1")], [l("a", "n1"), l("a", "n2")], [l("c", "n1")]]);
    expect(objectGroups([])).toEqual([]);
  });
});
