import { afterEach, describe, expect, test, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { StatusBoard, type BoardSelection } from "../StatusBoard";
import { buildBoard, type ObjectData } from "../statusboard";

/*
 * The board of an object with a subset and a resource labelled differently by
 * node, drawn as its table or, short of room, as a block per node.
 */

const res = (type: string, label: string, extra = {}) => ({ type, label, status: "up", ...extra });
const object: ObjectData = {
  avail: "up",
  overall: "up",
  frozen: "frozen",
  topology: "flex",
  flex: { min: 1, max: 2, target: 2 },
  up_instances_count: 2,
  scope: ["n1", "n2"],
  instances: Object.fromEntries(
    ["n1", "n2"].map((n) => [
      n,
      {
        config: { resources: {}, subsets: { "subset#app:g": { parallel: true } } },
        monitor: { state: "idle", updated_at: "2026-10-12T10:00:00Z" },
        status: {
          avail: "up",
          frozen_at: "2026-10-12T10:00:00Z",
          resources: {
            "app#a": res("app.simple", "simple", { subset: "g" }),
            "fs#1": res("fs.ext4", `/dev/sd${n === "n1" ? "a" : "b"}@/srv`),
          },
        },
      },
    ]),
  ),
};
const board = () => buildBoard({ path: "ns1/svc/web", object });

/** The board overflowing its frame at every step: a block per node. */
const narrow = () => vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(1000);

function selection(): BoardSelection & { nodes: Set<string>; cells: Set<string> } {
  const nodes = new Set<string>();
  const cells = new Set<string>();
  return {
    nodes,
    cells,
    isNode: (node) => nodes.has(node),
    toggleNode: vi.fn((node: string) => nodes.add(node)),
    isCell: (rid, node) => cells.has(`${rid}@${node}`),
    toggleCell: vi.fn((rid: string, node: string) => cells.add(`${rid}@${node}`)),
    toggleRow: vi.fn(),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("StatusBoard, a block per node", () => {
  test("each block lists its resources, the subset and the labels differing by node among them", () => {
    narrow();
    render(<StatusBoard board={board()} />);
    expect(screen.queryByRole("table")).toBeNull();
    const n1 = screen.getByRole("listitem", { name: "Instance on n1" });
    const items = within(within(n1).getByRole("list", { name: /resource/i })).getAllByRole("listitem");
    const texts = items.map((item) => item.textContent ?? "");
    expect(texts.some((text) => text.includes("subset#app:g"))).toBe(true);
    expect(texts.some((text) => text.includes("@n1 /dev/sda"))).toBe(true);
  });

  test("a block lists the part of a label said of its node, not of the others", () => {
    narrow();
    render(<StatusBoard board={board()} />);
    const said = (node: string) => {
      const block = screen.getByRole("listitem", { name: `Instance on ${node}` });
      return within(block).getByRole("list", { name: /resource/i }).textContent ?? "";
    };
    expect(said("n1")).toContain("@n1 /dev/sda");
    expect(said("n1")).not.toContain("@n2");
    expect(said("n2")).toContain("@n2 /dev/sdb");
    expect(said("n2")).not.toContain("@n1");
  });

  test("an instance and a resource on it selected from their boxes", () => {
    narrow();
    const picked = selection();
    render(<StatusBoard board={board()} selection={picked} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select the instance on n2" }));
    expect(picked.toggleNode).toHaveBeenCalledWith("n2");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select fs#1 on n1" }));
    expect(picked.toggleCell).toHaveBeenCalledWith("fs#1", "n1");
  });

  test("a resource on a node opened from its state", () => {
    narrow();
    const openCell = vi.fn();
    render(<StatusBoard board={board()} openCell={openCell} />);
    fireEvent.click(screen.getByRole("button", { name: "Open app#a on n2" }));
    expect(openCell).toHaveBeenCalledWith("app#a", "n2");
  });
});

describe("StatusBoard, as a table", () => {
  test("the line of a label differing by node: no name of its own", () => {
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(0);
    render(<StatusBoard board={board()} />);
    const row = screen.getByText("@n1 /dev/sda").closest("tr");
    expect(row).not.toBeNull();
    expect((row as HTMLTableRowElement).cells[0]?.textContent).toBe("");
  });

  test("resized, the whole table tried again", () => {
    let onResize: () => void = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          onResize = callback;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    const scroll = narrow();
    let width = 800;
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
    const { container, unmount } = render(<StatusBoard board={board()} />);
    const root = container.querySelector("[data-board-step]") as HTMLElement;
    expect(root.dataset.boardStep).toBe("2");
    // The same width: nothing tried again.
    act(() => onResize());
    expect(root.dataset.boardStep).toBe("2");
    // Wider, its content fitting now: the table whole.
    width = 1200;
    scroll.mockReturnValue(0);
    act(() => onResize());
    expect(root.dataset.boardStep).toBe("0");
    expect(screen.getByRole("table")).toBeInTheDocument();
    unmount();
    expect(disconnect).toHaveBeenCalled();
  });
});

describe("StatusBoard, its summary and its notes", () => {
  test("a frozen object said so among its states, with its mark", () => {
    render(<StatusBoard board={board()} />);
    const issues = screen.getByRole("list", { name: "Issues" });
    const frozen = within(issues).getByRole("listitem");
    expect(frozen).toHaveTextContent("frozen");
    expect(frozen.querySelector("svg")).not.toBeNull();
  });

  test("the info notes past the few shown counted", () => {
    render(<StatusBoard board={{ ...board(), moreInfos: 3 }} />);
    expect(screen.getByText("3 more info notes")).toBeInTheDocument();
  });
});
