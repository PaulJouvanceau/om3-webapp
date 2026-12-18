import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import {
  forgetEndedOrchestrations,
  END_CHECK_MS,
  END_EVENT_GRACE_MS,
  QUEUED_TIMEOUT_MS,
  byStart,
  expectAction,
  followRunningOrchestrations,
  observeMonitors,
  observeOrchestration,
  trackAccepted,
  trackPending,
  trackRefused,
  useActionTracker,
} from "../action-tracker";
import { resetClusterStatus } from "../../hooks/clusterStatusOnce";

/*
 * What the tray makes of answers and events saying less than usual: a run of no
 * title, a list of no items, an event of no reason, an action asked of no node.
 */

const json = (status: number, body: unknown) =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) } as Response);

const ORCH = "44444444-4444-4444-4444-444444444444";
const EXEC = "55555555-5555-5555-5555-555555555555";

const tracked = () => useActionTracker.getState().tracked;
const urls = () => vi.mocked(globalThis.fetch).mock.calls.map(([url]) => decodeURIComponent(String(url)));

/** A daemon answering `route` for what it matches, the cluster of `nodes`, 404 otherwise. */
function serve(route: (url: string) => Promise<Response> | undefined, nodes: string[] = ["dev3n1"]) {
  globalThis.fetch = vi.fn((url: string) => {
    if (url === "/api/cluster/status?selector=cluster") return json(200, { cluster: { config: { nodes } } });
    return route(url) ?? json(404, {});
  }) as unknown as typeof fetch;
}

beforeEach(() => {
  forgetEndedOrchestrations();
  resetClusterStatus();
  useActionTracker.setState({ tracked: [] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  useActionTracker.setState({ tracked: [] });
});

describe("the runs of an orchestration", () => {
  test("a run of no title said by its command, one of neither by nothing", async () => {
    serve((url) => {
      if (url.includes(`/daemon/orchestration/id/${ORCH}`)) return json(200, { orchestration_id: ORCH, state: "succeeded" });
      if (url.includes(`exec?orchestration_id=${ORCH}`)) {
        return json(200, { items: [
          { exec_id: "e1", node: "dev3n1", command: "om ns/svc/a instance start", state: "succeeded", started_at: "2026-10-19T12:00:00Z" },
          { exec_id: "e2", node: "dev3n1", state: "succeeded", started_at: "2026-10-19T12:00:01Z" },
        ] });
      }
      return undefined;
    });
    trackAccepted({ orchestration_id: ORCH, node: "dev3n1" }, { action: "start", subject: "a" });
    await waitFor(() => {
      expect(tracked()[0]?.state).toBe("succeeded");
    });
    expect(tracked()[0]?.steps.map((s) => s.title)).toEqual(["om ns/svc/a instance start", ""]);
  });

  test("the cluster configuring no node: the runs read on the node answering alone; a list of no items, no run", async () => {
    serve((url) => {
      if (url.includes(`/daemon/orchestration/id/${ORCH}`)) return json(200, { orchestration_id: ORCH, state: "succeeded" });
      if (url.includes(`exec?orchestration_id=${ORCH}`)) return json(200, {});
      return undefined;
    }, []);
    trackAccepted({ orchestration_id: ORCH, node: "dev3n2" }, { action: "start", subject: "a" });
    await waitFor(() => {
      expect(tracked()[0]?.state).toBe("succeeded");
    });
    expect(tracked()[0]?.steps).toEqual([]);
    expect([...new Set(urls().filter((u) => u.includes("/daemon/exec?")))]).toEqual([`/api/node/name/dev3n2/daemon/exec?orchestration_id=${ORCH}`]);
  });

  test("of a selection, lists answered with no items: each read on its own, no run said", async () => {
    const ids = ["dddddddd-0000-0000-0000-000000000001", "dddddddd-0000-0000-0000-000000000002"];
    serve((url) => {
      if (url.includes("/daemon/orchestration?selector=") || url.includes("/daemon/exec?selector=")) return json(200, {});
      const id = ids.find((i) => url.includes(`/daemon/orchestration/id/${i}`));
      return id ? json(200, { orchestration_id: id, state: "succeeded" }) : undefined;
    });
    ids.forEach((id, i) => {
      trackAccepted({ orchestration_id: id, node: "dev3n1" }, { action: "stop", subject: `s${String(i)}`, path: `ns/svc/s${String(i)}` });
    });
    await waitFor(
      () => {
        expect(tracked().map((t) => t.state)).toEqual(["succeeded", "succeeded"]);
      },
      { timeout: 4000 },
    );
    expect(urls().some((u) => u.includes(`/daemon/orchestration/id/${ids[0]}`))).toBe(true);
    expect(tracked().every((t) => t.steps.length === 0)).toBe(true);
  });
});

describe("the steps in the order they started", () => {
  const step = (execId: string, startedAt?: string) => ({ execId, node: "n", title: "", state: "succeeded" as const, startedAt });
  const order = (...steps: ReturnType<typeof step>[]) => byStart(steps).map((s) => s.execId);

  test("by their time, not their text: offsets of their nodes and fractions as Go writes them", () => {
    // 10:00:01+01:00 is 09:00:01Z: before 09:30:00Z, after it as text.
    expect(order(step("stop", "2026-10-19T09:30:00Z"), step("start", "2026-10-19T10:00:01+01:00"))).toEqual(["start", "stop"]);
    // No trailing zero of a fraction: …:00Z before …:00.5Z, after it as text.
    expect(order(step("later", "2026-10-19T12:00:00.5Z"), step("first", "2026-10-19T12:00:00Z"))).toEqual(["first", "later"]);
  });

  test("none or unread first; the same millisecond in the order read", () => {
    expect(order(step("a", "2026-10-19T12:00:00Z"), step("none"), step("bad", "soon"))).toEqual(["none", "bad", "a"]);
    expect(order(step("n1", "2026-10-19T12:00:00.000100Z"), step("n2", "2026-10-19T12:00:00.000200Z"))).toEqual(["n1", "n2"]);
  });
});

describe("an end never read", () => {
  test("queued, never seen by its monitor: unknown past the time a queued action is waited for", async () => {
    vi.useFakeTimers();
    serve((url) => (url.includes(`/daemon/orchestration/id/${ORCH}`) ? json(410, {}) : undefined));
    trackAccepted({ orchestration_id: ORCH, node: "dev3n1", queued: true }, { action: "start", subject: "a" });
    await vi.advanceTimersByTimeAsync(QUEUED_TIMEOUT_MS / 2);
    expect(tracked()[0]).toMatchObject({ state: "running", queued: true });
    // Told at the next read, END_CHECK_MS apart.
    await vi.advanceTimersByTimeAsync(QUEUED_TIMEOUT_MS / 2 + END_CHECK_MS + 1000);
    expect(tracked()[0]).toMatchObject({ state: "unknown", error: "queued" });
  });

  test("its reads failing every time: unknown, what they failed with said", async () => {
    vi.useFakeTimers();
    serve((url) => (url.includes(`/daemon/exec/id/${EXEC}`) ? Promise.reject("connection reset") : undefined));
    trackAccepted({ exec_id: EXEC, node: "dev3n1" }, { action: "start", subject: "a" });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(tracked()[0]).toMatchObject({ state: "unknown", error: "connection reset" });
  });
});

describe("the action asked, in its words", () => {
  test("its event first, then its answer naming no object: its words taken, the object the event named kept", () => {
    serve((url) => (url.includes("/daemon/orchestration/id/") ? json(200, { orchestration_id: ORCH, state: "running" }) : undefined));
    observeOrchestration("ObjectOrchestrationAccepted", { id: ORCH, node: "dev3n1", path: "ns/svc/s1", global_expect: "started" });
    trackAccepted({ orchestration_id: ORCH }, { action: "start", subject: "s1" });
    expect(tracked()).toHaveLength(1);
    expect(tracked()[0]).toMatchObject({ action: "start", subject: "s1", path: "ns/svc/s1" });
  });

  test("an instance action answered by no node, asked of none: followed on this one", async () => {
    serve((url) => (url.includes(`/daemon/exec/id/${EXEC}`) ? json(200, { exec_id: EXEC, node: "localhost", state: "succeeded" }) : undefined));
    trackAccepted({ exec_id: EXEC }, { action: "start", subject: "a" });
    expect(tracked()[0]).toMatchObject({ node: "localhost" });
    await waitFor(() => {
      expect(tracked()[0]?.state).toBe("succeeded");
    });
    expect(urls()).toContain(`/api/node/name/localhost/daemon/exec/id/${EXEC}`);
  });

  test("refused under an orchestration of no node, for no reason given: no node, no reason said", () => {
    trackRefused({ action: "stop", subject: "s1", reason: "", orchestrationId: ORCH });
    expect(tracked()[0]).toMatchObject({ kind: "orchestration", followedId: ORCH, node: "", state: "refused" });
    expect(tracked()[0]?.error).toBeUndefined();
  });

  test("refused while followed, for no reason given: refused, no reason said", () => {
    serve((url) => (url.includes("/daemon/orchestration/id/") ? json(200, { orchestration_id: ORCH, state: "running" }) : undefined));
    const id = "ffffffff-0000-0000-0000-000000000001";
    observeOrchestration("ObjectOrchestrationAccepted", { id, node: "dev3n1", path: "ns/svc/s1", global_expect: "stopped" });
    trackRefused({ action: "stop", subject: "s1", reason: "", orchestrationId: id });
    expect(tracked()).toHaveLength(1);
    expect(tracked()[0]).toMatchObject({ action: "stop", subject: "s1", state: "refused" });
    expect(tracked()[0]?.error).toBeUndefined();
  });

  test("refused after its end was said: its words taken, its end kept", () => {
    serve(() => undefined);
    observeOrchestration("ObjectOrchestrationAccepted", { id: ORCH, node: "dev3n1", path: "ns/svc/s1", global_expect: "stopped" });
    observeOrchestration("ObjectOrchestrationEnd", { id: ORCH, node: "dev3n1", path: "ns/svc/s1", failed: true, error: "boom" });
    trackRefused({ action: "stop", label: "Stop s1", subject: "s1", reason: "busy", orchestrationId: ORCH });
    expect(tracked()).toHaveLength(1);
    expect(tracked()[0]).toMatchObject({ action: "stop", label: "Stop s1", subject: "s1", state: "failed", error: "boom" });
  });

  test("pending, of a label and no node: said so", () => {
    trackPending({ action: "network setup", label: "Set up br-prd", subject: "br-prd" });
    expect(tracked()[0]).toMatchObject({ label: "Set up br-prd", node: "", state: "running" });
  });
});

describe("the orchestration events saying little", () => {
  test("an expect the tray has no action for: said as is", () => {
    expect(expectAction("rebalanced")).toBe("rebalanced");
  });

  test("an event of no id: nothing followed", () => {
    observeOrchestration("ObjectOrchestrationAccepted", { node: "dev3n1", path: "ns/svc/s1", global_expect: "started" });
    expect(tracked()).toEqual([]);
  });

  test("a refusal of no object, no node, no reason: in the tray all the same, of no subject", () => {
    observeOrchestration("ObjectOrchestrationRefused", { id: ORCH, global_expect: "started" });
    expect(tracked()[0]).toMatchObject({ action: "start", subject: "", state: "refused" });
    expect(tracked()[0]?.error).toBeUndefined();
  });

  test("a refusal of one followed, of no reason: refused, no reason said; of one ended, nothing changed", () => {
    serve((url) => (url.includes("/daemon/orchestration/id/") ? json(200, { orchestration_id: ORCH, state: "running" }) : undefined));
    observeOrchestration("ObjectOrchestrationAccepted", { id: ORCH, node: "dev3n1", path: "ns/svc/s1", global_expect: "started" });
    observeOrchestration("ObjectOrchestrationRefused", { id: ORCH, node: "dev3n1", path: "ns/svc/s1" });
    expect(tracked()[0]).toMatchObject({ state: "refused" });
    expect(tracked()[0]?.error).toBeUndefined();
    const endedAt = tracked()[0]?.endedAt;
    observeOrchestration("ObjectOrchestrationRefused", { id: ORCH, node: "dev3n1", path: "ns/svc/s1", reason: "late" });
    expect(tracked()[0]).toMatchObject({ state: "refused", endedAt });
    expect(tracked()[0]?.error).toBeUndefined();
  });
});

describe("the orchestrations running when the events start", () => {
  test("the list refused, or of no items: none followed", async () => {
    serve((url) => (url.includes("orchestration?state=running") ? json(403, {}) : undefined));
    await followRunningOrchestrations();
    serve((url) => (url.includes("orchestration?state=running") ? json(200, {}) : undefined));
    await followRunningOrchestrations();
    expect(tracked()).toEqual([]);
  });

  test("one saying no object, no node, no start: of no subject, on this node, since now", async () => {
    serve((url) => {
      if (url.includes("orchestration?state=running")) return json(200, { items: [{ orchestration_id: ORCH, state: "running" }] });
      if (url.includes("/daemon/orchestration/id/")) return json(200, { orchestration_id: ORCH, state: "running" });
      return undefined;
    });
    const before = Date.now();
    await followRunningOrchestrations();
    expect(tracked()[0]).toMatchObject({ followedId: ORCH, subject: "", node: "localhost", action: "" });
    expect(tracked()[0]?.startedAt).toBeGreaterThanOrEqual(before);
  });
});

describe("an orchestration whose reads are refused", () => {
  test("its end event come while waiting for it: how it went kept, not said unknown", async () => {
    globalThis.fetch = vi.fn((url: string) =>
      url === "/api/cluster/status?selector=cluster" ? json(200, { cluster: { config: { nodes: ["dev3n1"] } } }) : json(403, {}),
    ) as unknown as typeof fetch;
    // An id of its own: one ended before is followed no more.
    const id = "eeeeeeee-0000-0000-0000-000000000001";
    const monitor = { path: "ns/svc/s1", node: "dev3n1", globalExpect: "started", orchestrationId: id, since: "2026-11-24T10:00:00Z" };
    observeMonitors([monitor]);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    vi.useFakeTimers();
    observeMonitors([{ ...monitor, globalExpect: "none", orchestrationId: null }]);
    observeOrchestration("ObjectOrchestrationEnd", { id, node: "dev3n1", path: "ns/svc/s1", failed: true, error: "boom" });
    vi.advanceTimersByTime(END_EVENT_GRACE_MS);
    expect(tracked()[0]).toMatchObject({ state: "failed", error: "boom" });
  });
});
