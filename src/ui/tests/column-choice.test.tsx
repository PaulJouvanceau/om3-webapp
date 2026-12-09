import { act, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { reloadHiddenColumns, setHiddenColumns, useHiddenColumns } from "../components/column-choice";
import { useColumnChoice } from "../../components/ColumnPicker";

afterEach(() => {
  localStorage.clear();
  reloadHiddenColumns();
  vi.restoreAllMocks();
});

describe("the columns hidden of each list", () => {
  test("none at first; hidden, kept by list in the browser; none again, the list forgotten", () => {
    const { result } = renderHook(() => [useHiddenColumns("a"), useHiddenColumns("b")]);
    expect(result.current).toEqual([[], []]);
    act(() => {
      setHiddenColumns("a", ["x", "y", "x"]);
    });
    expect(result.current).toEqual([["x", "y"], []]);
    expect(JSON.parse(localStorage.getItem("om3.columns") ?? "")).toEqual({ a: ["x", "y"] });
    act(() => {
      setHiddenColumns("a", []);
    });
    expect(result.current).toEqual([[], []]);
    expect(localStorage.getItem("om3.columns")).toBeNull();
  });

  test("read back from the browser, what is not a list of keys left out; unreadable, none", () => {
    localStorage.setItem("om3.columns", JSON.stringify({ a: ["x", 3], b: "y", c: [] }));
    reloadHiddenColumns();
    const { result } = renderHook(() => [useHiddenColumns("a"), useHiddenColumns("b"), useHiddenColumns("c")]);
    expect(result.current).toEqual([["x"], [], []]);
    localStorage.setItem("om3.columns", "[1]");
    act(() => {
      reloadHiddenColumns();
    });
    expect(result.current).toEqual([[], [], []]);
  });

  test("storage refused: the choice still held until reloaded", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    const { result } = renderHook(() => useHiddenColumns("a"));
    act(() => {
      setHiddenColumns("a", ["x"]);
    });
    expect(result.current).toEqual(["x"]);
  });
});

describe("the column picker", () => {
  const COLUMNS = [
    { key: "name", label: "Name", fixed: true },
    { key: "size", label: "Size" },
    { key: "used", label: "Used" },
  ];

  function List() {
    const { shown, picker } = useColumnChoice("test", COLUMNS);
    return (
      <>
        {picker}
        <output data-testid="shown">{COLUMNS.filter((c) => shown(c.key)).map((c) => c.key).join(",")}</output>
      </>
    );
  }

  const box = (name: string) => within(screen.getByRole("group", { name: "Columns" })).getByRole("checkbox", { name });

  test("the last column shown not to untick, the fixed one never; the summary says how many", () => {
    render(<List />);
    expect(screen.getByTestId("shown")).toHaveTextContent("name,size,used");
    expect(box("Name")).toBeDisabled();
    fireEvent.click(box("Size"));
    expect(screen.getByTestId("shown")).toHaveTextContent("name,used");
    expect(screen.getByText("Columns").closest("summary")).toHaveTextContent("2 of 3");
    fireEvent.click(box("Used"));
    expect(screen.getByTestId("shown")).toHaveTextContent(/^name$/);
    fireEvent.click(box("Size"));
    expect(screen.getByTestId("shown")).toHaveTextContent("name,size");
  });

  test("of a list of no fixed column, the last one shown kept", () => {
    function Loose() {
      const { shown, picker } = useColumnChoice("loose", COLUMNS.map((c) => ({ ...c, fixed: false })));
      return (
        <>
          {picker}
          <output data-testid="shown">{COLUMNS.filter((c) => shown(c.key)).map((c) => c.key).join(",")}</output>
        </>
      );
    }
    render(<Loose />);
    fireEvent.click(box("Name"));
    fireEvent.click(box("Size"));
    expect(screen.getByTestId("shown")).toHaveTextContent(/^used$/);
    expect(box("Used")).toBeDisabled();
    fireEvent.click(box("Used"));
    expect(screen.getByTestId("shown")).toHaveTextContent(/^used$/);
  });
});
