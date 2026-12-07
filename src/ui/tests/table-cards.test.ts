import { describe, expect, test } from "vitest";
import { labelCells } from "../components/table-cards";

function table(head: string, body: string): HTMLTableElement {
  const element = document.createElement("table");
  element.innerHTML = `<thead>${head}</thead><tbody>${body}</tbody>`;
  return element;
}

describe("labelCells", () => {
  test("names each body cell after its column, the sort arrows left out", () => {
    const t = table("<tr><th>Name ▲</th><th>State</th></tr>", "<tr><td>web</td><td>up</td></tr>");
    labelCells(t);
    const [name, state] = Array.from(t.tBodies[0].rows[0].cells);
    expect(name.dataset.label).toBe("Name");
    expect(state.dataset.label).toBe("State");
  });

  test("a cell across columns, or of a column with no title, loses the label it had", () => {
    const t = table(
      "<tr><th>Name</th><th></th></tr>",
      '<tr><td data-label="Old">web</td><td data-label="Old">x</td></tr><tr><td colspan="2" data-label="Old">group</td></tr>',
    );
    labelCells(t);
    const [name, untitled] = Array.from(t.tBodies[0].rows[0].cells);
    expect(name.dataset.label).toBe("Name");
    expect(untitled.dataset.label).toBeUndefined();
    expect(t.tBodies[0].rows[1].cells[0].dataset.label).toBeUndefined();
  });

  test("a table with no header row labels none of its cells", () => {
    const element = document.createElement("table");
    element.innerHTML = '<tbody><tr><td data-label="Old">web</td></tr></tbody>';
    labelCells(element);
    expect(element.tBodies[0].rows[0].cells[0].dataset.label).toBeUndefined();
  });
});
