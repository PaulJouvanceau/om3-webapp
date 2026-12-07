import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { GlobalSearch, Highlight } from "../GlobalSearch";
import { setHistoryGrouping } from "../panel-history";
import { reloadRecordHistory, useRecordHistory } from "../record-history";
import { LIMIT_ALL, hitIcon, search, type SearchIndex } from "../search";

const index: SearchIndex = {
  entries: [
    { kind: "object", id: "system/svc/dns", label: "system/svc/dns", context: ["svc"], status: "down" },
    { kind: "object", id: "foo001", label: "foo001", context: ["svc"], status: "n/a" },
    { kind: "object", id: "ns1/sec/dns-key", label: "ns1/sec/dns-key", context: ["sec"] },
    { kind: "namespace", id: "system", label: "system", context: [] },
    { kind: "node", id: "dev3n1", label: "dev3n1", context: ["v3.0.0"] },
    { kind: "network", id: "default", label: "default", context: ["bridge", "10.22.0.0/24"] },
  ],
  failed: [],
};

describe("search", () => {
  test("finds the text in the labels and the contexts, the ones starting with it first, by kind", () => {
    const groups = search(index, "dns", "all");
    expect(groups.map((g) => g.kind)).toEqual(["object"]);
    expect(groups[0]?.hits.map((h) => h.id)).toEqual(["ns1/sec/dns-key", "system/svc/dns"]);
    expect(search(index, "10.22", "all")[0]?.hits[0]?.id).toBe("default");
    expect(search(index, "SYSTEM", "all").map((g) => g.kind)).toEqual(["object", "namespace"]);
  });

  test("an empty query finds nothing, a scope narrows to one kind and shows more of it", () => {
    expect(search(index, "  ", "all")).toEqual([]);
    const many: SearchIndex = {
      entries: Array.from({ length: 12 }, (_, i) => ({ kind: "node" as const, id: `n${i}`, label: `n${i}`, context: [] })),
      failed: [],
    };
    expect(search(many, "n", "all")[0]).toMatchObject({ more: true });
    expect(search(many, "n", "all")[0]?.hits).toHaveLength(LIMIT_ALL);
    expect(search(many, "n", "node")[0]).toMatchObject({ more: false });
    expect(search(many, "n", "network")).toEqual([]);
  });

  test("a kind that could not be read says so", () => {
    expect(search({ entries: [], failed: ["network"] }, "x", "all")).toEqual([
      { kind: "network", hits: [], more: false, error: true },
    ]);
  });

  test("an object shows the icon of its kind", () => {
    expect(hitIcon(index.entries[2]!)).toBe("secret");
    expect(hitIcon(index.entries[1]!)).toBe("service");
    expect(hitIcon({ kind: "namespace", id: "system", label: "system", context: [] })).toBe("namespace");
    expect(hitIcon({ kind: "node", id: "dev3n1", label: "dev3n1", context: [] })).toBe("node");
    expect(hitIcon({ kind: "network", id: "default", label: "default", context: [] })).toBe("network");
  });
});

describe("Highlight", () => {
  const marked = (text: string, query: string) => {
    const { container } = render(<Highlight text={text} query={query} />);
    return { text: container.textContent, marks: [...container.querySelectorAll("mark")].map((m) => m.textContent) };
  };

  test("the matches marked, case-insensitive, the text whole", () => {
    expect(marked("system/svc/DNS", "dns")).toEqual({ text: "system/svc/DNS", marks: ["DNS"] });
    expect(marked("a-a-a", "a")).toEqual({ text: "a-a-a", marks: ["a", "a", "a"] });
  });

  test("a character longer lowered, the marks where the matches are", () => {
    // "İ" lowered is "i̇", two units: the places after it no longer shift.
    expect(marked("İstanbul-web", "web")).toEqual({ text: "İstanbul-web", marks: ["web"] });
    expect(marked("İİ-dns", "dns")).toEqual({ text: "İİ-dns", marks: ["dns"] });
    // The character itself matched whole.
    expect(marked("x-İ-y", "i̇")).toEqual({ text: "x-İ-y", marks: ["İ"] });
  });

  test("a match begun inside a character an earlier match marked: not marked again", () => {
    // "İİİ" lowered "i̇i̇i̇": the dot then an i, twice, the second from inside the second İ.
    expect(marked("İİİ", "\u0307i")).toEqual({ text: "İİİ", marks: ["İİ"] });
  });
});

function Search() {
  return <output data-testid="location">{decodeURIComponent(useLocation().pathname + useLocation().search)}</output>;
}

function renderSearch(load = vi.fn(() => Promise.resolve(index)), at = "/objects?kind=svc") {
  render(
      <MemoryRouter initialEntries={[at]}>
        <GlobalSearch loadIndex={load} />
        <Search />
      </MemoryRouter>,
  );
  return load;
}

describe("GlobalSearch", () => {
  test("/ and Ctrl K open the palette, which reads the lists then", async () => {
    const load = renderSearch();
    expect(load).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "/" });
    expect(screen.getByRole("dialog", { name: "Search the cluster" })).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("combobox", { name: "Search the cluster" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
    expect(screen.getByRole("dialog", { name: "Search the cluster" })).toBeInTheDocument();
  });

  test("over another modal dialog, / left to it; Ctrl K opens the palette still", () => {
    renderSearch();
    const modal = document.body.appendChild(document.createElement("div"));
    modal.setAttribute("aria-modal", "true");
    try {
      expect(fireEvent.keyDown(document.body, { key: "/" })).toBe(true);
      expect(screen.queryByRole("dialog", { name: "Search the cluster" })).not.toBeInTheDocument();
      fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
      expect(screen.getByRole("dialog", { name: "Search the cluster" })).toBeInTheDocument();
    } finally {
      modal.remove();
    }
  });

  test("on a Mac, the shortcut said with its command key", () => {
    const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    try {
      renderSearch();
      expect(screen.getByRole("button", { name: /Search the cluster/ }).querySelector("kbd")).toHaveTextContent("⌘K");
    } finally {
      platform.mockRestore();
    }
  });

  test("in a field, Ctrl K and / its own: no palette, the key not taken", () => {
    renderSearch();
    const field = document.body.appendChild(document.createElement("input"));
    try {
      for (const key of [{ key: "k", ctrlKey: true }, { key: "k", metaKey: true }, { key: "/" }]) {
        expect(fireEvent.keyDown(field, key)).toBe(true);
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      }
    } finally {
      field.remove();
    }
  });

  test("the shortcut said on the button, but in a narrow window, the button its icon only", () => {
    renderSearch();
    const trigger = screen.getByRole("button", { name: /Search the cluster/ });
    expect(trigger.querySelector("kbd")).toHaveClass("max-md:hidden");
  });

  test("hides keyboard shortcut help on touch devices", () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn((query) => ({
      matches: query === "(pointer: coarse)",
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => true,
    }));
    try {
      renderSearch();
      const trigger = screen.getByRole("button", { name: /Search the cluster/ });
      expect(trigger.querySelector("kbd")).toBeNull();
      fireEvent.click(trigger);
      expect(screen.queryByText("to move")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Close the search" })).toBeInTheDocument();
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  test("held in the part of the page in sight: the keyboard rising, the results above it", () => {
    const original = window.visualViewport;
    const viewport = Object.assign(new EventTarget(), { offsetTop: 0, height: 664 });
    Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
    try {
      renderSearch();
      fireEvent.click(screen.getByRole("button", { name: /Search the cluster/ }));
      const backdrop = screen.getByTestId("search-backdrop");
      expect(backdrop.style.height).toBe("664px");
      act(() => {
        viewport.height = 364;
        viewport.offsetTop = 120;
        viewport.dispatchEvent(new Event("resize"));
      });
      expect(backdrop.style.top).toBe("120px");
      expect(backdrop.style.height).toBe("364px");
      expect(screen.getByRole("dialog", { name: "Search the cluster" })).toHaveClass("max-md:max-h-full");
    } finally {
      Object.defineProperty(window, "visualViewport", { value: original, configurable: true });
    }
  });

  test("a result opens its record over the view, the arrows choosing it", async () => {
    renderSearch();
    fireEvent.click(screen.getByRole("button", { name: /Search the cluster/ }));
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "dns" } });
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));
    expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("/objects?kind=svc&peek=object:system/svc/dns");
  });

  test("a node opens its panel, as the other records; n/a is written /", async () => {
    renderSearch();
    fireEvent.keyDown(document.body, { key: "/" });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "foo" } });
    const option = await screen.findByRole("option");
    expect(within(option).getByText("n/a").parentElement?.querySelector("svg")).toHaveAttribute("data-glyph", "na");
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "dev3" } });
    await waitFor(() => expect(screen.getByRole("option")).toHaveTextContent("dev3n1"));
    expect(screen.getByRole("option")).not.toHaveTextContent("opens the list");
    fireEvent.click(screen.getByRole("option"));
    expect(screen.getByTestId("location")).toHaveTextContent("peek=node:dev3n1");
  });

  test("a scope narrows the search to one kind", async () => {
    renderSearch();
    fireEvent.keyDown(document.body, { key: "/" });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "system" } });
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));
    fireEvent.click(screen.getByRole("button", { name: "Namespaces" }));
    expect(screen.getByRole("button", { name: "Namespaces" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByRole("option")).toHaveLength(1);
  });

  test("says when the lists could not be read", async () => {
    renderSearch(vi.fn(() => Promise.reject(new Error("HTTP 500"))));
    fireEvent.keyDown(document.body, { key: "/" });
    expect(await screen.findByRole("alert")).toHaveTextContent("HTTP 500");
  });

  test("/ typed in a field stays a character", () => {
    renderSearch();
    const field = document.createElement("input");
    document.body.appendChild(field);
    act(() => field.focus());
    fireEvent.keyDown(field, { key: "/" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    field.remove();
  });
});

describe("GlobalSearch, the records shown recently", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    reloadRecordHistory();
    setHistoryGrouping("time");
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  /** Records shown, the last one the most recent. */
  function show(...steps: [string, string][]) {
    const { result } = renderHook(() => useRecordHistory());
    steps.forEach(([kind, id]) => {
      act(() => {
        result.current.record(kind, id);
      });
    });
  }

  const open = () => {
    fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
    return screen.getByRole("combobox", { name: "Search the cluster" });
  };
  /** The options as listed: their names. */
  const names = () => screen.queryAllByRole("option").map((option) => option.querySelector(".font-medium")?.textContent);
  const active = () => screen.getAllByRole("option").find((option) => option.getAttribute("aria-selected") === "true");

  test("each control says what it does in words, no tooltip", () => {
    show(["object", "ns1/svc/web"], ["network", "lo"]);
    renderSearch();
    open();
    // The chips narrow the search, said before them.
    const scopes = screen.getByRole("group", { name: "Search in" });
    expect(scopes).toHaveTextContent(/^Search inAll/);
    // The grouping of the history in words beside its icons; its clear, what it clears.
    expect(screen.getByRole("button", { name: "By time" })).toHaveTextContent("By time");
    expect(screen.getByRole("button", { name: "By kind" })).toHaveTextContent("By kind");
    expect(screen.getByRole("button", { name: "Clear history" })).toBeInTheDocument();
    for (const button of screen.getAllByRole("button")) expect(button).not.toHaveAttribute("title");
  });

  test("nothing typed, proposed the most recent first, each with its kind and when; the arrows and Enter open one", () => {
    show(["object", "ns1/sec/tls"], ["network", "lo"], ["object", "ns1/svc/web"]);
    renderSearch();
    const input = open();
    expect(screen.getByText("Recently opened")).toBeInTheDocument();
    expect(names()).toEqual(["ns1/svc/web", "lo", "ns1/sec/tls"]);
    const first = screen.getAllByRole("option")[0]!;
    expect(first).toHaveTextContent("Service");
    expect(first).toHaveTextContent(/now|ago|second/);
    expect(active()).toBe(first);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input).toHaveAttribute("aria-activedescendant", active()!.id);
    expect(active()).toHaveTextContent("lo");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("peek=network:lo");
  });

  test("the active option alone highlighted, following the arrows, in the records as in the results", async () => {
    show(["object", "ns1/sec/tls"], ["network", "lo"]);
    renderSearch();
    const input = open();
    const highlighted = () => screen.getAllByRole("option").filter((option) => option.classList.contains("bg-accent-soft"));
    expect(highlighted().map((o) => o.textContent)).toEqual([expect.stringContaining("lo")]);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(highlighted()).toEqual([active()]);
    expect(active()).toHaveTextContent("ns1/sec/tls");
    fireEvent.change(input, { target: { value: "dns" } });
    await waitFor(() => expect(names()).toEqual(["ns1/sec/dns-key", "system/svc/dns"]));
    expect(highlighted()).toEqual([active()]);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(highlighted()).toEqual([active()]);
    expect(active()).toHaveTextContent("system/svc/dns");
  });

  test("typed, the search; emptied, the records again", async () => {
    show(["object", "ns1/svc/web"]);
    renderSearch();
    const input = open();
    fireEvent.change(input, { target: { value: "dns" } });
    expect(screen.queryByText("Recently opened")).not.toBeInTheDocument();
    await waitFor(() => expect(names()).toEqual(["ns1/sec/dns-key", "system/svc/dns"]));
    fireEvent.change(input, { target: { value: "" } });
    expect(names()).toEqual(["ns1/svc/web"]);
  });

  test("Delete, or the cross, removes one; the bin clears them all, the hint back", () => {
    show(["object", "ns1/sec/tls"], ["network", "lo"], ["object", "ns1/svc/web"]);
    renderSearch();
    const input = open();
    fireEvent.keyDown(input, { key: "Delete" });
    expect(names()).toEqual(["lo", "ns1/sec/tls"]);
    const cross = screen.getByRole("button", { name: "Remove ns1/sec/tls from the history" });
    // Shown on hover, and always on a touch screen: no hover there.
    expect(cross).toHaveClass("opacity-0", "group-hover:opacity-100", "pointer-coarse:opacity-100");
    // Beside its option, not in it: an option holds no control.
    for (const option of screen.getAllByRole("option")) expect(option.querySelector("button")).toBeNull();
    fireEvent.click(cross);
    expect(names()).toEqual(["lo"]);
    // Still open, the focus back in the field.
    expect(input).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Clear history" }));
    expect(names()).toEqual([]);
    expect(screen.getByText(/Type a name/)).toBeInTheDocument();
  });

  test("grouped by kind, the om3 kinds in order; the choice remembered in this browser", () => {
    show(["object", "ns1/sec/tls"], ["object", "ns1/svc/web"], ["network", "lo"], ["object", "ns1/svc/db"]);
    renderSearch();
    open();
    fireEvent.click(screen.getByRole("button", { name: "By kind" }));
    const groups = screen.getAllByRole("group").filter((group) => group.querySelector("[role=option]"));
    expect(groups.map((group) => group.getAttribute("aria-labelledby") && document.getElementById(group.getAttribute("aria-labelledby")!)?.textContent)).toEqual([
      "Services",
      "Secrets",
      "Networks",
    ]);
    expect(names()).toEqual(["ns1/svc/db", "ns1/svc/web", "ns1/sec/tls", "lo"]);
    expect(localStorage.getItem("om3.panelHistory.grouping")).toBe("kind");
  });

  test("a scope keeps the records of its kind; the one on display is said open", () => {
    show(["object", "ns1/svc/web"], ["network", "lo"]);
    renderSearch(undefined, "/objects?peek=object:ns1/svc/web");
    open();
    expect(screen.getAllByRole("option")[1]).toHaveTextContent("open");
    fireEvent.click(screen.getByRole("button", { name: "Networks" }));
    expect(names()).toEqual(["lo"]);
    fireEvent.click(screen.getByRole("button", { name: "Nodes" }));
    expect(names()).toEqual([]);
    expect(screen.getByText("Nothing of this kind opened recently.")).toBeInTheDocument();
  });
});

describe("GlobalSearch, the palette itself", () => {
  const open = () => {
    fireEvent.keyDown(document.body, { key: "/" });
    return screen.getByRole("dialog", { name: "Search the cluster" });
  };

  test("closed by its cross, or by a click beside it; a click inside keeps it", () => {
    renderSearch();
    const dialog = open();
    fireEvent.pointerDown(dialog);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByTestId("search-backdrop"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    open();
    fireEvent.click(screen.getByRole("button", { name: "Close the search" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test("the pointer over a result makes it the one Enter opens", async () => {
    renderSearch();
    open();
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "dns" } });
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));
    const second = screen.getAllByRole("option")[1]!;
    fireEvent.pointerMove(second);
    expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "false");
    // Moving on the one active already changes nothing.
    fireEvent.pointerMove(screen.getAllByRole("option")[1]!);
    expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByTestId("location")).toHaveTextContent("peek=object:system/svc/dns");
  });

  test("nothing matching: said so, with what was typed", async () => {
    renderSearch();
    open();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "zzz" } });
    expect(await screen.findByText("Nothing matches “zzz”.")).toBeInTheDocument();
  });

  test("modal: Tab from its last control comes back to the field, Shift Tab from the field goes to the last", () => {
    renderSearch();
    const dialog = open();
    const input = screen.getByRole("combobox");
    const focusable = dialog.querySelectorAll<HTMLElement>("input, button:not([disabled]):not([tabindex='-1'])");
    const last = focusable[focusable.length - 1]!;
    expect(input).toHaveFocus();
    fireEvent.keyDown(input, { key: "Tab", shiftKey: true });
    expect(last).toHaveFocus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(input).toHaveFocus();
    // From a control between them, Tab goes its own way.
    const middle = focusable[1]!;
    middle.focus();
    expect(fireEvent.keyDown(middle, { key: "Tab" })).toBe(true);
    expect(middle).toHaveFocus();
  });

  test("the arrows wrap around the results, the active one scrolled into view; none, the arrows and Enter do nothing", async () => {
    const scrolled: Element[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      renderSearch();
      open();
      const input = screen.getByRole("combobox");
      fireEvent.change(input, { target: { value: "dns" } });
      await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));
      fireEvent.keyDown(input, { key: "ArrowUp" });
      const last = screen.getAllByRole("option")[1]!;
      expect(last).toHaveAttribute("aria-selected", "true");
      expect(scrolled.at(-1)).toBe(last);
      // Delete forgets a record shown recently, not a result.
      expect(fireEvent.keyDown(input, { key: "Delete" })).toBe(true);
      expect(screen.getAllByRole("option")).toHaveLength(2);
      fireEvent.change(input, { target: { value: "zzz" } });
      await screen.findByText("Nothing matches “zzz”.");
      expect(fireEvent.keyDown(input, { key: "ArrowDown" })).toBe(true);
      expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(true);
      expect(screen.getByRole("dialog", { name: "Search the cluster" })).toBeInTheDocument();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  test("a kind that could not be read said in its group; more of a kind in scope than shown, said to refine", async () => {
    const many: SearchIndex = {
      entries: Array.from({ length: 25 }, (_, i) => ({ kind: "node" as const, id: `n${String(i)}`, label: `n${String(i)}`, context: [] })),
      failed: ["network"],
    };
    renderSearch(vi.fn(() => Promise.resolve(many)));
    open();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "n" } });
    expect(await screen.findByText(/This kind could not be read\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show more nodes" }));
    expect(screen.getAllByRole("option")).toHaveLength(20);
    expect(screen.getByText("More match: refine the search.")).toBeInTheDocument();
  });

  test("more of a kind than the few shown: a button shows them all, the field keeping the focus", async () => {
    const many: SearchIndex = {
      entries: Array.from({ length: 8 }, (_, i) => ({ kind: "object" as const, id: `ns1/svc/web${String(i)}`, label: `ns1/svc/web${String(i)}`, context: ["svc"] })),
      failed: [],
    };
    renderSearch(vi.fn(() => Promise.resolve(many)));
    open();
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "web" } });
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(LIMIT_ALL));
    const more = screen.getByRole("button", { name: "Show more objects" });
    fireEvent.click(more);
    expect(screen.getAllByRole("option")).toHaveLength(8);
    expect(screen.getByRole("button", { name: "Objects" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", { name: "Show more objects" })).not.toBeInTheDocument();
    expect(input).toHaveFocus();
  });
});
