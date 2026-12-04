import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, test, vi } from "vitest";
import { CrossLink } from "../CrossLink";

describe("CrossLink", () => {
  test("for a finger, 24px high at least, as WCAG 2.2 asks; a name of text as tall as its line for a mouse", () => {
    render(
      <MemoryRouter>
        <CrossLink kind="node" id="n1">
          n1
        </CrossLink>
      </MemoryRouter>,
    );
    const link = screen.getByRole("button", { name: "n1" });
    expect(link).toHaveClass("pointer-coarse:min-h-6");
    expect(link.className).not.toMatch(/(^|\s)min-h-/);
  });

  test("no id: the name as text, nothing to tap", () => {
    render(
      <MemoryRouter>
        <CrossLink kind="node" id={undefined}>
          n1
        </CrossLink>
      </MemoryRouter>,
    );
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("n1")).toBeInTheDocument();
  });

  test("Enter or Space opens the record over the view, the row under it not told; another key does nothing", () => {
    let search = "";
    function LocationSpy() {
      search = useLocation().search;
      return null;
    }
    // What is around the link, the row it sits in: told of the keys the link does not take.
    const onRowKey = vi.fn();
    document.addEventListener("keydown", onRowKey);
    render(
      <MemoryRouter initialEntries={["/nodes"]}>
        <CrossLink kind="node" id="n1">
          n1
        </CrossLink>
        <LocationSpy />
      </MemoryRouter>,
    );
    // What is around it, the row under it: told of the keys the link leaves.
    document.addEventListener("keydown", onRowKey);
    const link = screen.getByRole("button", { name: "n1" });
    fireEvent.keyDown(link, { key: "a" });
    expect(new URLSearchParams(search).get("peek")).toBeNull();
    expect(onRowKey).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(link, { key: "Enter" });
    expect(new URLSearchParams(search).get("peek")).toBe("node:n1");
    expect(onRowKey).toHaveBeenCalledTimes(1);

    const space = fireEvent.keyDown(link, { key: " " });
    expect(space).toBe(false);
    expect(onRowKey).toHaveBeenCalledTimes(1);
    document.removeEventListener("keydown", onRowKey);
    document.removeEventListener("keydown", onRowKey);
  });
});
