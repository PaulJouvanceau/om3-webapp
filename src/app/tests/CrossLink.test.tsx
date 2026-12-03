import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, test } from "vitest";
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
});
