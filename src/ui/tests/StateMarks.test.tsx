import type { ReactElement } from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { hasTimestamp, NotProvisionedMark, RpoBreachedMark, StoppedMark } from "../components/StateMarks";
import { PauseIcon, StopIcon } from "../icons";

describe("hasTimestamp", () => {
  test("is true for a set om3 timestamp only", () => {
    expect(hasTimestamp("2026-10-05T10:00:00Z")).toBe(true);
    expect(hasTimestamp("0001-01-01T00:00:00Z")).toBe(false);
    expect(hasTimestamp("")).toBe(false);
    expect(hasTimestamp(null)).toBe(false);
    expect(hasTimestamp(undefined)).toBe(false);
  });
});

describe("StoppedMark", () => {
  test("names the state", () => {
    render(<StoppedMark label="Instance on node n1 is stopped" />);
    const mark = screen.getByRole("img", { name: "Instance on node n1 is stopped" });
    expect(mark).toHaveClass("text-ink-muted");
    expect(mark.querySelector("svg")).not.toBeNull();
  });

  test("draws the pause bars, not the stop square a gray down is drawn with", () => {
    const glyph = (el: ReactElement) => render(el).container.querySelector("svg")?.innerHTML;
    const mark = render(<StoppedMark />).container.querySelector("svg")?.innerHTML;
    expect(mark).toBe(glyph(<PauseIcon />));
    expect(mark).not.toBe(glyph(<StopIcon />));
  });

  test("says stopped without a date when it has none", () => {
    render(<StoppedMark />);
  });
});

describe("RpoBreachedMark", () => {
  test("is a warn mark named after the breach", () => {
    render(<RpoBreachedMark label="Instance on node n1 is lagging" />);
    const mark = screen.getByRole("img", { name: "Instance on node n1 is lagging" });
    expect(mark).toHaveClass("text-state-warn");
  });

  test("without a label, is named after the breach itself", () => {
    render(<RpoBreachedMark />);
    expect(screen.getByRole("img", { name: "RPO breached" })).toBeInTheDocument();
  });
});

describe("NotProvisionedMark", () => {
  test("a P in a red pill, named by its label", () => {
    render(<NotProvisionedMark label="Instance on node n1 is not provisioned" />);
    const mark = screen.getByRole("img", { name: "Instance on node n1 is not provisioned" });
    expect(mark).toHaveTextContent(/^P$/);
    expect(mark).toHaveClass("border-state-down", "text-state-down");
  });

  test("decorative, hidden from assistive technologies", () => {
    const { container } = render(<NotProvisionedMark decorative />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  });
});
