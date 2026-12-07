import { afterEach, describe, expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import "../../i18n";
import { ActionTray } from "../ActionTray";
import { type Tracked, useActionTracker } from "../action-tracker";

// The logs of an orchestration read the daemon: what the tray asks of them is all that matters here.
vi.mock("../../components/DaemonIdLogs", () => ({
  DaemonIdLogs: ({ target, onClose }: { target: { id: string; subject: string }; onClose: () => void }) => (
    <div role="region" aria-label={`logs ${target.subject}`}>
      {target.id}
      <button type="button" onClick={onClose}>
        Close the logs
      </button>
    </div>
  ),
}));

const ORCH = "11111111-1111-1111-1111-111111111111";
const ended: Tracked = {
  id: "a1",
  action: "start",
  subject: "prod/svc/web",
  kind: "orchestration",
  followedId: ORCH,
  node: "dev5n1",
  state: "succeeded",
  startedAt: 0,
  endedAt: 1000,
  steps: [],
};

afterEach(() => {
  useActionTracker.setState({ tracked: [] });
});

function openTray(tracked: Tracked[]) {
  useActionTracker.setState({ tracked });
  render(
    <MemoryRouter>
      <ActionTray />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: /^Actions/ }));
}

describe("an action of the tray", () => {
  test("dismissed, it leaves the tray", () => {
    openTray([ended, { ...ended, id: "a2", subject: "prod/svc/db" }]);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss Start on prod/svc/web" }));
    expect(useActionTracker.getState().tracked.map((entry) => entry.id)).toEqual(["a2"]);
    expect(screen.queryByRole("button", { name: "Dismiss Start on prod/svc/web" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Dismiss Start on prod/svc/db" })).toBeInTheDocument();
  });

  test("its logs opened on the orchestration it followed, and closed again", () => {
    openTray([ended]);
    fireEvent.click(screen.getByRole("button", { name: "Logs of Start prod/svc/web" }));
    const logs = screen.getByRole("region", { name: "logs Start prod/svc/web" });
    expect(logs).toHaveTextContent(ORCH);
    fireEvent.click(screen.getByRole("button", { name: "Close the logs" }));
    expect(screen.queryByRole("region", { name: "logs Start prod/svc/web" })).not.toBeInTheDocument();
  });

  test("an action followed by no id offers no logs", () => {
    openTray([{ ...ended, followedId: undefined }]);
    expect(screen.queryByRole("button", { name: "Logs of Start prod/svc/web" })).not.toBeInTheDocument();
  });
});

describe("the tray", () => {
  test("closed by its cross", () => {
    openTray([ended]);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Actions/ })).toHaveAttribute("aria-expanded", "false");
  });
});

describe("what an action of the tray says of its end", () => {
  test("its end no longer known to the daemon, or never taken on by the monitor: said so", () => {
    openTray([
      { ...ended, state: "failed", error: "gone" },
      { ...ended, id: "a2", subject: "prod/svc/db", state: "failed", error: "queued" },
    ]);
    expect(screen.getByText(/the daemon no longer knows how it ended/)).toBeInTheDocument();
    expect(screen.getByText(/its monitor on dev5n1 never took it on/)).toBeInTheDocument();
  });

  test("a step still running: the time it has taken so far", () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-01T10:00:05Z"), shouldAdvanceTime: true });
    try {
      openTray([{
        ...ended,
        state: "running",
        endedAt: undefined,
        steps: [{ execId: "e1", node: "dev5n1", title: "fs#1 mount", state: "running", startedAt: "2026-12-01T10:00:00Z" }],
      }]);
      expect(screen.getByText("fs#1 mount").parentElement).toHaveTextContent(/5\.\d s$/);
    } finally {
      vi.useRealTimers();
    }
  });
});
