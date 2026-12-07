import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { PanelReopenKey } from "../PanelReopenKey";
import { reloadRecordHistory } from "../record-history";

function token(claims: Record<string, unknown>): string {
  return `h.${btoa(JSON.stringify(claims)).replace(/=+$/, "")}.s`;
}

beforeEach(() => {
  localStorage.setItem("authToken", token({ sub: "alice" }));
  sessionStorage.clear();
});

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  reloadRecordHistory();
});

/** The URL query, to read the record the key asked for. */
function Search() {
  return <output data-testid="search">{decodeURIComponent(useLocation().search)}</output>;
}

describe("the p key", () => {
  test("the last record shown no longer in the history: the first of the history comes back", () => {
    const at = Date.now();
    sessionStorage.setItem(
      "om3.history",
      JSON.stringify({ user: "alice", records: [{ kind: "network", id: "lo", at }, { kind: "object", id: "ns1/svc/web", at: at - 1 }] }),
    );
    sessionStorage.setItem("om3.last-record", JSON.stringify({ kind: "object", id: "ns1/svc/gone" }));
    reloadRecordHistory();
    render(
      <MemoryRouter initialEntries={["/objects"]}>
        <PanelReopenKey />
        <Search />
      </MemoryRouter>,
    );
    fireEvent.keyDown(document.body, { key: "p" });
    expect(screen.getByTestId("search")).toHaveTextContent("peek=network:lo");
  });
});
