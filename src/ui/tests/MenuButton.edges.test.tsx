import { afterEach, describe, expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MenuButton, type MenuItem } from "../components/MenuButton";

const ITEMS: MenuItem[] = [
  { key: "start", label: "Start" },
  { key: "stop", label: "Stop", description: "Bring down the instance." },
  {
    key: "more",
    label: "More",
    items: [
      { key: "freeze", label: "Freeze" },
      { key: "thaw", label: "Thaw" },
    ],
  },
  { key: "delete", label: "Delete" },
];

describe("MenuButton, open", () => {
  test("the arrows on the button of an open menu: Up to its last entry, Down to its first", async () => {
    const user = userEvent.setup();
    render(<MenuButton label="Actions" items={ITEMS} />);
    const button = screen.getByRole("button", { name: "Actions" });
    await user.click(button);
    expect(button).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(screen.getByRole("menuitem", { name: "Delete" })).toHaveFocus();
    button.focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "Start" })).toHaveFocus();
  });
});

describe("MenuButton filter, entries of no description", () => {
  test("what is typed matched against what an entry says, an entry saying no more than its label kept by its label alone", async () => {
    const user = userEvent.setup();
    render(<MenuButton label="Actions" items={ITEMS} filterable />);
    await user.click(screen.getByRole("button", { name: "Actions" }));
    await user.keyboard("down");
    expect(screen.getAllByRole("menuitem")).toEqual([screen.getByRole("menuitem", { name: "Stop" })]);
  });

  test("Up in the field goes to the last entry kept", async () => {
    const user = userEvent.setup();
    render(<MenuButton label="Actions" items={ITEMS} filterable />);
    await user.click(screen.getByRole("button", { name: "Actions" }));
    await user.keyboard("{ArrowUp}");
    expect(screen.getByRole("menuitem", { name: "Delete" })).toHaveFocus();
  });
});

describe("MenuButton trigger", () => {
  test("in a toolbar, as high as its buttons; else as a cell of a table", () => {
    const { rerender } = render(<MenuButton label="Columns" trigger={<span>3 columns</span>} toolbar items={ITEMS} />);
    expect(screen.getByRole("button", { name: "Columns" })).toHaveClass("h-7");
    rerender(<MenuButton label="Columns" trigger={<span>3 columns</span>} items={ITEMS} />);
    expect(screen.getByRole("button", { name: "Columns" })).toHaveClass("h-6");
  });
});

describe("MenuButton submenu near the right edge", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("opened on the other side of its entry, kept in the window", async () => {
    // jsdom lays nothing out: every box given past the right edge of the window.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      top: 100,
      bottom: 200,
      left: window.innerWidth - 50,
      right: window.innerWidth + 150,
      width: 200,
      height: 100,
    } as DOMRect);
    const user = userEvent.setup();
    render(<MenuButton label="Actions" items={ITEMS} />);
    await user.click(screen.getByRole("button", { name: "Actions" }));
    await user.hover(screen.getByRole("menuitem", { name: "More" }));
    expect(screen.getByRole("menu", { name: "More" })).toHaveClass("right-full");
  });
});
