import { describe, expect, test } from "vitest";
import { relayClock, servedSlots, slotCounts } from "../heartbeat-relays";

describe("the slots a relay holds", () => {
  const now = Date.parse("2026-10-30T10:00:30Z");
  const items = [
    { relay: "", cluster_name: "prod", nodename: "p2", node_addr: "10.0.0.2", updated_at: "2026-10-30T10:00:25Z" },
    { relay: "", cluster_name: "prod", nodename: "p1", node_addr: "10.0.0.1", updated_at: "2026-10-30T09:59:00Z" },
    { relay: "", cluster_id: "c2", nodename: "q1", updated_at: "2026-10-30T10:00:29Z" },
    { relay: "r", status: "unreachable" },
  ];

  test("by cluster then node, active within the timeout, stale past it; an item of no node left out", () => {
    expect(servedSlots(items, now).map((s) => [s.cluster, s.node, s.state])).toEqual([
      ["c2", "q1", "active"],
      ["prod", "p1", "stale"],
      ["prod", "p2", "active"],
    ]);
    expect(slotCounts(servedSlots(items, now))).toEqual({ active: 2, stale: 1 });
  });

  test("a slot never written stale; one of no cluster named under an empty one", () => {
    expect(servedSlots([{ relay: "", nodename: "z1" }], now)).toEqual([
      { cluster: "", node: "z1", addr: undefined, updatedAt: undefined, state: "stale" },
    ]);
  });

  test("none held: relaying for no cluster", () => {
    expect(slotCounts(servedSlots([], now))).toEqual({ active: 0, stale: 0 });
  });

  test("aged on the clock of the relay: the browser ahead, a slot written lately still active", () => {
    // The browser 8s ahead: the relay answered at 10:00:22, by its Date, to the second.
    const relayNow = relayClock("Fri, 30 Oct 2026 10:00:22 GMT", now);
    expect(relayNow).toBe(Date.parse("2026-10-30T10:00:22.500Z"));
    const slot = [{ relay: "", cluster_name: "prod", nodename: "p1", updated_at: "2026-10-30T10:00:13Z" }];
    expect(servedSlots(slot, now)[0].state).toBe("stale");
    expect(servedSlots(slot, relayNow)[0].state).toBe("active");
  });

  test("no Date said, or not one: the clock of the browser", () => {
    expect(relayClock(null, now)).toBe(now);
    expect(relayClock(undefined, now)).toBe(now);
    expect(relayClock("soon", now)).toBe(now);
  });
});
