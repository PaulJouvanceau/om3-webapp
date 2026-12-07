import { render } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { SegmentedBar } from "../components/SegmentedBar";

describe("SegmentedBar", () => {
  test("each segment in the series tint of its place, unless it brings its own", () => {
    const { container } = render(
      <SegmentedBar
        label="Pools"
        total={10}
        segments={[
          { name: "a", value: 2 },
          { name: "b", value: 3 },
          { name: "hot", value: 1, tint: "bg-state-down" },
        ]}
      />,
    );
    expect(container.querySelector('[data-segment="a"]')).toHaveClass("bg-series-1");
    expect(container.querySelector('[data-segment="b"]')).toHaveClass("bg-series-2");
    const hot = container.querySelector('[data-segment="hot"]');
    expect(hot).toHaveClass("bg-state-down");
    expect(hot).not.toHaveClass("bg-series-3");
  });
});
