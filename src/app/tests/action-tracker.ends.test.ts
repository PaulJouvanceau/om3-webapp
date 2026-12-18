import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import {
  forgetEndedOrchestrations,
  SUCCESS_LINGER_MS,
  followRunningOrchestrations,
  observeOrchestration,
  trackAccepted,
  trackRefused,
  trackUntil,
  trackWrite,
  useActionTracker,
} from "../action-tracker";
import { resetClusterStatus } from "../../hooks/clusterStatusOnce";

/*
 * How the tray ends what it follows when the daemon answers out of the ordinary:
 * a state it does not know, a read refused or dropped, the lists of a selection too
 * long for one read, an event saying a refusal.
 */

const json = (status: number, body: unknown) =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) } as Response);

const EXEC = "22222222-2222-2222-2222-222222222222";
const ORCH = "11111111-1111-1111-1111-111111111111";
const CLUSTER = { cluster: { config: { nodes: ["dev3n1"] }, node: { dev3n1: {} } } };

const tracked = () => useActionTracker.getState().tracked;
const urls = () => vi.mocked(globalThis.fetch).mock.calls.map(([url]) => decodeURIComponent(String(url)));

/** A daemon answering `route` for what it matches, the cluster of one node, 404 otherwise. */
function serve(route: (url: string) => Promise<Response> | undefined) {
  globalThis.fetch = vi.fn((url: string) => {
    if (url === "/api/cluster/status?selector=cluster") return json(200, CLUSTER);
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

describe("an instance action, its run read by its id", () => {
  test("ended in a state the tray does not know: said unknown", async () => {
    serve((url) =>
      url.includes(`/daemon/exec/id/${EXEC}`)
        ? json(200, { exec_id: EXEC, node: "dev3n1", title: "start", state: "paused" })
        : undefined,
    );
    trackAccepted({ exec_id: EXEC }, { action: "start", subject: "foo", node: "dev3n1" });
    await waitFor(() => {
      expect(tracked()[0]?.endedAt).toBeDefined();
    });
    expect(tracked()[0]).toMatchObject({ state: "unknown" });
    expect(tracked()[0]?.steps[0]).toMatchObject({ execId: EXEC, state: "unknown" });
  });

  test("its run the user may not read: unknown, the refusal said", async () => {
    serve((url) => (url.includes(`/daemon/exec/id/${EXEC}`) ? json(403, {}) : undefined));
    trackAccepted({ exec_id: EXEC }, { action: "start", subject: "foo", node: "dev3n1" });
    await waitFor(() => {
      expect(tracked()[0]).toMatchObject({ state: "unknown", error: "HTTP 403" });
    });
  });

  test("its run dropped by the daemon: unknown, how it ended no longer known", async () => {
    serve((url) => (url.includes(`/daemon/exec/id/${EXEC}`) ? json(410, {}) : undefined));
    trackAccepted({ exec_id: EXEC }, { action: "start", subject: "foo", node: "dev3n1" });
    await waitFor(() => {
      expect(tracked()[0]).toMatchObject({ state: "unknown", error: "gone" });
    });
  });
});

describe("an orchestration followed", () => {
  test("its runs unreadable: followed to its end all the same, no run said", async () => {
    serve((url) => {
      if (url.includes(`/daemon/orchestration/id/${ORCH}`)) return json(200, { orchestration_id: ORCH, state: "succeeded" });
      if (url.includes(`exec?orchestration_id=${ORCH}`)) return Promise.reject(new Error("network down"));
      return undefined;
    });
    trackAccepted({ orchestration_id: ORCH, node: "dev3n1" }, { action: "start", subject: "foo" });
    await waitFor(() => {
      expect(tracked()[0]?.state).toBe("succeeded");
    });
    expect(tracked()[0]?.steps).toEqual([]);
    expect(urls()).toContain(`/api/node/name/dev3n1/daemon/exec?orchestration_id=${ORCH}`);
  });
});

describe("the orchestrations of a selection, read together", () => {
  const ids = ["cccccccc-0000-0000-0000-000000000001", "cccccccc-0000-0000-0000-000000000002"];

  test("a selector too long for one read: read in parts, each orchestration found in its own", async () => {
    // Two paths of 1200 characters: more than one selector holds.
    const paths = ["a", "b"].map((c) => `ns/svc/${c.repeat(1200)}`);
    serve((url) => {
      const decoded = decodeURIComponent(url);
      if (decoded.includes("/daemon/orchestration?selector=")) {
        const items = ids.flatMap((id, i) => (decoded.includes(paths[i]) ? [{ orchestration_id: id, path: paths[i], state: "succeeded" }] : []));
        return json(200, { items });
      }
      if (decoded.includes("/daemon/exec?selector=")) return json(200, { items: [] });
      return undefined;
    });
    ids.forEach((id, i) => {
      trackAccepted({ orchestration_id: id, node: "dev3n1" }, { action: "stop", subject: paths[i], path: paths[i] });
    });
    await waitFor(
      () => {
        expect(tracked().map((t) => t.state)).toEqual(["succeeded", "succeeded"]);
      },
      { timeout: 3000 },
    );
    const listings = urls().filter((url) => url.includes("/daemon/orchestration?selector="));
    expect(listings).toContain(`/api/node/name/dev3n1/daemon/orchestration?selector=${paths[0]}`);
    expect(listings).toContain(`/api/node/name/dev3n1/daemon/orchestration?selector=${paths[1]}`);
    expect(urls().some((url) => url.includes("/orchestration/id/"))).toBe(false);
  });

  test("their list refused: none read by its id, each running until its event says how it ended", async () => {
    const paths = ["ns/svc/r1", "ns/svc/r2"];
    serve((url) => {
      if (url.includes("/daemon/orchestration?selector=")) return json(403, {});
      if (url.includes("/daemon/exec?selector=")) return json(403, {});
      return undefined;
    });
    ids.forEach((id, i) => {
      trackAccepted({ orchestration_id: id, node: "dev3n1" }, { action: "stop", subject: paths[i], path: paths[i] });
    });
    await waitFor(() => {
      expect(urls().some((url) => url.includes("/daemon/orchestration?selector="))).toBe(true);
    });
    // Time for the answer to be read: still running, nothing read by its id.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(tracked().map((t) => t.state)).toEqual(["running", "running"]);
    expect(urls().some((url) => url.includes("/orchestration/id/"))).toBe(false);
    ids.forEach((id, i) => {
      observeOrchestration("ObjectOrchestrationEnd", { id, node: "dev3n1", path: paths[i] });
    });
    expect(tracked().map((t) => t.state)).toEqual(["succeeded", "succeeded"]);
  });
});

describe("a refusal of an orchestration already in the tray", () => {
  const ID = "dddddddd-0000-0000-0000-000000000001";
  const running = () =>
    serve((url) => (url.includes("/daemon/orchestration/id/") ? json(200, { orchestration_id: ID, state: "running" }) : undefined));

  test("said by the answer, its event seen first: once, refused, in the words of the action asked", () => {
    running();
    observeOrchestration("ObjectOrchestrationAccepted", { id: ID, node: "dev3n1", path: "ns/svc/s1", global_expect: "placed@dev3n2" });
    trackRefused({ action: "switch", label: "Switch to dev3n2", subject: "s1", reason: "no candidate", orchestrationId: ID });
    expect(tracked()).toHaveLength(1);
    expect(tracked()[0]).toMatchObject({ action: "switch", label: "Switch to dev3n2", subject: "s1", state: "refused", error: "no candidate" });
    expect(tracked()[0]?.endedAt).toBeDefined();
  });

  test("said by the answer once it ended: its words alone change, not how it ended", () => {
    running();
    observeOrchestration("ObjectOrchestrationAccepted", { id: ID, node: "dev3n1", path: "ns/svc/s1", global_expect: "stopped" });
    observeOrchestration("ObjectOrchestrationEnd", { id: ID, node: "dev3n1", path: "ns/svc/s1" });
    trackRefused({ action: "stop", subject: "s1", reason: "", orchestrationId: ID });
    expect(tracked()).toHaveLength(1);
    expect(tracked()[0]).toMatchObject({ action: "stop", subject: "s1", state: "succeeded" });
    expect(tracked()[0]?.error).toBeUndefined();
  });

  test("said by its event while it runs: refused, with the reason", () => {
    running();
    observeOrchestration("ObjectOrchestrationAccepted", { id: ID, node: "dev3n1", path: "ns/svc/s1", global_expect: "started" });
    observeOrchestration("ObjectOrchestrationRefused", { id: ID, node: "dev3n1", path: "ns/svc/s1", global_expect: "started", reason: "frozen" });
    expect(tracked()).toHaveLength(1);
    expect(tracked()[0]).toMatchObject({ state: "refused", error: "frozen" });
  });
});

describe("the orchestrations running when the events start", () => {
  test("the daemon unreachable: none followed, the events saying the next ones", async () => {
    globalThis.fetch = vi.fn(() => Promise.reject(new Error("network down"))) as unknown as typeof fetch;
    await expect(followRunningOrchestrations()).resolves.toBeUndefined();
    expect(tracked()).toEqual([]);
  });
});

describe("an action followed by the events", () => {
  test("never reached: unknown past its timeout", () => {
    vi.useFakeTimers();
    trackUntil({ action: "restart", subject: "hb#1" }, () => false, { lost: "no news", timeoutMs: 1000 });
    expect(tracked()[0]?.state).toBe("running");
    vi.advanceTimersByTime(1000);
    expect(tracked()[0]).toMatchObject({ state: "unknown", error: "no news" });
  });

  test("succeeded, it leaves the tray after a while", () => {
    vi.useFakeTimers();
    trackUntil({ action: "restart", subject: "hb#1" }, () => true, { lost: "no news" });
    expect(tracked()[0]?.state).toBe("succeeded");
    vi.advanceTimersByTime(SUCCESS_LINGER_MS - 1);
    expect(tracked()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(tracked()).toEqual([]);
  });
});

describe("a configuration written, the wait for its nodes expired", () => {
  test("its answer no problem document: the write said done, its status beside it", async () => {
    const info = { action: "config", subject: "ns1/svc/web", label: "Update the configuration" };
    const unreadable = {
      ok: false,
      status: 408,
      headers: new Headers(),
      json: () => Promise.reject(new Error("not json")),
    } as unknown as Response;
    expect(await trackWrite(unreadable, info, () => Promise.resolve("refused"))).toBe(true);
    expect(tracked()[0]).toMatchObject({ state: "succeeded", error: "HTTP 408" });

    useActionTracker.setState({ tracked: [] });
    const empty = { ...unreadable, json: () => Promise.resolve(null) } as unknown as Response;
    expect(await trackWrite(empty, info, () => Promise.resolve("refused"))).toBe(true);
    expect(tracked()[0]).toMatchObject({ state: "succeeded", error: "HTTP 408" });
  });
});
