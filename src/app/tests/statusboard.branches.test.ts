import { describe, expect, test } from "vitest";
import {
  buildBoard,
  childrenDown,
  instanceMarksOf,
  instanceState,
  instanceStateContext,
  mixedStates,
  splitLabels,
  statusSpanOf,
  type Board,
  type ObjectData,
  type Text,
} from "../statusboard";

const plain = (text: Text) => text.map((s) => s.text).join("");
const at = "2026-10-12T10:00:00Z";
const loud = { quiet: false, placementNonOptimal: false };
const rowsOf = (board: Board, kind: string) => board.rows.filter((r) => r.kind === kind);
const cellsOf = (board: Board, name: string) => board.rows.find((r) => r.name === name)?.cells.map(plain);

describe("the mix of an instance in warn", () => {
  test("a container whose agent reports no resources adds nothing to the mix", () => {
    expect(mixedStates({ resource: { "container#1": { status: "up" }, "fs#1": { status: "down" } }, encap: { "container#1": {} } })).toBe(
      "mixed resource states: container#1 up, fs#1 down",
    );
  });
});

describe("the labels shared by the nodes", () => {
  test("no node with a label: nothing common, nothing varying", () => {
    const split = splitLabels(["n1", "n2"], new Map());
    expect(split.common).toBe("");
    expect(split.varying.size).toBe(0);
  });
});

describe("the state of an instance", () => {
  test("an undef status: the error question mark", () => {
    expect(statusSpanOf("undef", loud)).toEqual({ text: "?", tone: "error", status: "undef" });
  });

  test("a resource running in a container: the running mark", () => {
    const marks = instanceMarksOf({ status: { encap: { "container#1": { running: ["app#1"] } } } } as never, loud);
    expect(marks.map((m) => m.text)).toEqual(["R"]);
  });

  test("a disaster recovery node: the # mark", () => {
    expect(instanceMarksOf({ config: { drp: true } }, loud).map((m) => m.text)).toEqual(["#"]);
  });

  test("the leader of a placement not optimal: its mark in red", () => {
    const marks = instanceMarksOf({ monitor: { is_ha_leader: true } }, { quiet: false, placementNonOptimal: true });
    expect(marks).toEqual([{ text: "^", tone: "warning", mark: "^" }]);
    expect(instanceMarksOf({ monitor: { is_ha_leader: true } }, loud)[0]?.tone).toBe("secondary");
  });

  test("the icon, then the marks", () => {
    expect(instanceState({ status: { avail: "up" }, config: { drp: true } }, loud).map((s) => s.text)).toEqual(["O", "#"]);
  });
});

describe("the context of the state of the instances", () => {
  test("a flex object short of its target: the downs are issues", () => {
    expect(instanceStateContext("ns/svc/a", { avail: "down", flex: { target: 2 }, up_instances_count: 1 }, []).quiet).toBe(false);
    expect(instanceStateContext("ns/svc/a", { avail: "up", flex: { target: 2 }, up_instances_count: 2 }, []).quiet).toBe(true);
  });

  test("a flex object with no target: one instance up is enough", () => {
    expect(instanceStateContext("ns/svc/a", { avail: "up", flex: {}, up_instances_count: 1 }, []).quiet).toBe(true);
  });

  test("an object with no status of its own expects nothing, a placement not optimal marks the leader", () => {
    const context = instanceStateContext("ns/cfg/a", { placement_state: "non-optimal" }, []);
    expect(context).toEqual({ quiet: false, placementNonOptimal: true });
  });

  test("a vol down nothing uses is quiet", () => {
    expect(childrenDown("ns/vol/v", "down", [{ child: { "ns/svc/a": "down" } }])).toBe(true);
    expect(instanceStateContext("ns/vol/v", { avail: "down" }, [{ child: {} }]).quiet).toBe(true);
  });
});

describe("the board of objects in uncommon states", () => {
  test("an object with no instance yet: its instance row has no cell", () => {
    const board = buildBoard({ path: "ns/svc/a", object: { avail: "down", overall: "down" } });
    expect(board.nodes).toEqual([]);
    expect(plain(rowsOf(board, "instance")[0]?.desc ?? [])).toBe("0/1");
  });

  test("a flex object with no target: the count of its instances up alone", () => {
    const board = buildBoard({ path: "ns/svc/a", object: { avail: "up", overall: "up", topology: "flex", flex: {}, up_instances_count: 2 } });
    expect(plain(rowsOf(board, "instance")[0]?.desc ?? [])).toBe("2");
  });

  test("a node of the scope with no instance: its provisioned cell empty", () => {
    const object: ObjectData = {
      avail: "down",
      overall: "down",
      scope: ["n1", "n2"],
      instance: { n1: { monitor: { updated_at: at }, status: { avail: "down", provisioned: "false", resource: {} } } },
    };
    expect(cellsOf(buildBoard({ path: "ns/svc/a", object }), "provisioned")).toEqual(["false", ""]);
  });

  test("a vol down while a child is up on one node, its other monitor with no child", () => {
    const object: ObjectData = {
      avail: "down",
      overall: "down",
      instance: {
        n1: { monitor: { updated_at: at, child: { "ns/svc/a": "up" } }, status: { avail: "down" } },
        n2: { monitor: { updated_at: at }, status: { avail: "down" } },
      },
    };
    const board = buildBoard({ path: "ns/vol/v", object });
    expect(board.notes.find((n) => n.heads[0]?.subject === "children")?.text).toBe("down while its child ns/svc/a is up: the child needs the vol");
  });

  test("a mixed frozen object: said in its state", () => {
    const board = buildBoard({ path: "ns/svc/a", object: { avail: "up", overall: "up", frozen: "mixed" } });
    expect(plain(board.fields.find((f) => f.name === "state")?.value ?? [])).toBe("mixed-frozen");
  });
});

describe("the resources of the board", () => {
  const instance = (resources: Record<string, unknown>, config: Record<string, unknown> = {}) => ({
    config: { resource: {}, ...config },
    monitor: { state: "idle", updated_at: at },
    status: { avail: "up", overall: "up", resource: resources },
  });
  const board = (instances: Record<string, unknown>) =>
    buildBoard({ path: "ns/svc/a", object: { avail: "up", overall: "up", up_instances_count: 1, instance: instances } as unknown as ObjectData });

  test("the subsets of a group in the order of their names, the resources of each by theirs", () => {
    const b = board({
      n1: instance({
        "fs#3": { status: "up", subset: "b" },
        "fs#2": { status: "up", subset: "a" },
        "fs#1": { status: "up", subset: "a" },
        "fs#4": { status: "up", subset: "b" },
      }),
    });
    expect(b.rows.filter((r) => r.kind === "subset" || r.kind === "resource").map((r) => r.name)).toEqual([
      "subset#fs:a",
      "fs#1",
      "fs#2",
      "subset#fs:b",
      "fs#3",
      "fs#4",
    ]);
  });

  test("a subset its config runs in parallel: marked //", () => {
    const b = board({
      n1: instance({ "fs#1": { status: "up", subset: "a" } }, { subset: { "subset#fs:a": { parallel: true } } }),
    });
    expect(plain(rowsOf(b, "subset")[0]?.desc ?? [])).toBe("//");
  });

  test("the flags of an encapsulated, unprovisioned, standby resource", () => {
    const b = board({ n1: instance({ "fs#1": { status: "stdby up", encap: true, provisioned: { state: "false" }, standby: true } }) });
    expect(cellsOf(b, "fs#1")).toEqual(["o EPS"]);
  });

  test("a label part varying by node before a mount point: said without its @", () => {
    const b = board({
      n1: instance({ "fs#1": { status: "up", type: "fs.ext4", label: "ext4 /dev/sda@/mnt" } }),
      n2: instance({ "fs#1": { status: "up", type: "fs.ext4", label: "ext4 /dev/sdb@/mnt" } }),
    });
    expect(rowsOf(b, "label").map((r) => plain(r.desc))).toEqual(["@n1 /dev/sda", "@n2 /dev/sdb"]);
    expect(plain(b.rows.find((r) => r.name === "fs#1")?.desc ?? [])).toBe("/mnt");
  });

  test("a label part varying by node: said as it is, by node", () => {
    const b = board({
      n1: instance({ "disk#1": { status: "up", type: "disk.disk", label: "disk sda" } }),
      n2: instance({ "disk#1": { status: "up", type: "disk.disk", label: "disk sdb" } }),
    });
    expect(rowsOf(b, "label").map((r) => plain(r.desc))).toEqual(["@n1 sda", "@n2 sdb"]);
  });

  test("more than ten infos: ten listed, the others counted", () => {
    const log = Array.from({ length: 12 }, (_, i) => ({ level: "info", message: `info ${i}` }));
    const b = board({ n1: instance({ "app#1": { status: "up", log } }) });
    expect(b.notes.filter((n) => n.level === "info")).toHaveLength(10);
    expect(b.moreInfos).toBe(2);
  });
});
