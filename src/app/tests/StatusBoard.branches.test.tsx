import { afterEach, describe, expect, test, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { StatusBoard, selectionEdges, type BoardSelection } from "../StatusBoard";
import { buildBoard, type ObjectData } from "../statusboard";

/*
 * The board in states its other tests leave aside: a node frozen, an instance and a
 * cell picked in the blocks, the names as links, a summary of odd statuses.
 */

const at = "2026-10-12T10:00:00Z";
const instance = {
  config: { resources: {} },
  monitor: { state: "idle", updated_at: at },
  status: { avail: "up", resources: { "fs#1": { type: "fs.ext4", label: "ext4 /srv", status: "up" } } },
};
const object: ObjectData = {
  avail: "up",
  overall: "up",
  topology: "flex",
  flex: { target: 2 },
  up_instances_count: 2,
  scope: ["n1", "n2"],
  instances: { n1: instance, n2: instance },
};
const board = () => buildBoard({ path: "ns1/svc/web", object, frozenNodes: new Set(["n1"]) });

/** The board overflowing its frame at every step: a block per node. */
const narrow = () => vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(1000);

const picked = (): BoardSelection => ({
  isNode: (node) => node === "n1",
  toggleNode: vi.fn(),
  isCell: (rid, node) => rid === "fs#1" && node === "n2",
  toggleCell: vi.fn(),
  toggleRow: vi.fn(),
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("StatusBoard, a block per node, its less common states", () => {
  test("the instance picked: its block edged, its box checked; a cell picked: its line tinted, its box checked", () => {
    narrow();
    render(<StatusBoard board={board()} selection={picked()} />);
    const n1 = screen.getByRole("listitem", { name: "Instance on n1" });
    const n2 = screen.getByRole("listitem", { name: "Instance on n2" });
    expect(n1).toHaveClass("border-accent");
    expect(n2).toHaveClass("border-line");
    expect(screen.getByRole("checkbox", { name: "Select the instance on n1" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Select fs#1 on n2" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Select fs#1 on n2" }).closest("li")).toHaveClass("bg-accent-soft");
    expect(screen.getByRole("checkbox", { name: "Select fs#1 on n1" }).closest("li")).not.toHaveClass("bg-accent-soft");
  });

  test("the node frozen marked in its block, the names the caller's links", () => {
    narrow();
    render(
      <StatusBoard
        board={board()}
        linkNode={(node) => <a href={`#${node}`}>node {node}</a>}
        linkResource={(rid) => <a href={`#${rid}`}>resource {rid}</a>}
      />,
    );
    const n1 = screen.getByRole("listitem", { name: "Instance on n1" });
    const n2 = screen.getByRole("listitem", { name: "Instance on n2" });
    expect(within(n1).getByRole("link", { name: "node n1" })).toBeInTheDocument();
    expect(within(n1).getByRole("link", { name: "resource fs#1" })).toBeInTheDocument();
    // Frozen, n1 alone: its snowflake, said.
    const head = (block: HTMLElement) => within(block).getByRole("link", { name: /^node / }).parentElement?.parentElement as HTMLElement;
    expect(head(n1).querySelector(".text-icon-network")).not.toBeNull();
    expect(head(n2).querySelector(".text-icon-network")).toBeNull();
  });
});

describe("StatusBoard, its summary", () => {
  test("an overall unknown said n/a, an availability of no colour of its own in the unknown ink", () => {
    const b = buildBoard({ path: "ns1/svc/web", object: { avail: "undef", instances: {} } });
    const { container } = render(<StatusBoard board={b} />);
    const avail = container.querySelector('[data-state="undef"]');
    expect(avail).toHaveTextContent("undef");
    expect(avail).toHaveClass("text-state-unknown");
    expect(container.querySelector('[data-state="n/a"]')).toHaveTextContent("n/a");
  });

  test("more instances up than the topology allows: their count in red", () => {
    const b = buildBoard({ path: "ns1/svc/web", object: { ...object, topology: "failover", flex: undefined } });
    render(<StatusBoard board={b} />);
    expect(screen.getByText("2/1")).toHaveClass("text-state-down");
  });
});

describe("selectionEdges", () => {
  test("a cell selected among selected neighbours all round: no edge", () => {
    expect(selectionEdges(() => true, 1, 1)).toEqual({ boxShadow: "none" });
  });
});
