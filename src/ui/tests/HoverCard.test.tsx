import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { HoverCard, LONG_PRESS_MS } from "../components/HoverCard";

/*
 * On a touch screen no pointer stays on a symbol: a long press shows what it means,
 * the tap that would follow it held back, a row or a button left alone.
 */
describe("HoverCard, a long press", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const card = () => screen.queryByRole("tooltip");

  test("pressed long: the card shown, kept; the tap after it not the row's; a touch elsewhere hides it", () => {
    const onRow = vi.fn();
    render(
      <div onClick={onRow}>
        <HoverCard inert card="Frozen: the cluster will not start it.">
          <span>*</span>
        </HoverCard>
        <span>elsewhere</span>
      </div>,
    );
    const symbol = screen.getByText("*");
    fireEvent.touchStart(symbol);
    act(() => {
      vi.advanceTimersByTime(LONG_PRESS_MS);
    });
    expect(card()).toHaveTextContent("Frozen: the cluster will not start it.");
    fireEvent.touchEnd(symbol);
    fireEvent.click(symbol);
    expect(onRow).not.toHaveBeenCalled();
    expect(card()).not.toBeNull();
    fireEvent.touchStart(screen.getByText("elsewhere"));
    expect(card()).toBeNull();
  });

  test("a tap, short: no card, the row's click", () => {
    const onRow = vi.fn();
    render(
      <div onClick={onRow}>
        <HoverCard inert card="Frozen">
          <span>*</span>
        </HoverCard>
      </div>,
    );
    const symbol = screen.getByText("*");
    fireEvent.touchStart(symbol);
    act(() => {
      vi.advanceTimersByTime(LONG_PRESS_MS / 2);
    });
    fireEvent.touchEnd(symbol);
    fireEvent.click(symbol);
    expect(card()).toBeNull();
    expect(onRow).toHaveBeenCalledTimes(1);
  });

  test("a finger moving, a scroll: no card", () => {
    render(
      <HoverCard card="Frozen">
        <span>*</span>
      </HoverCard>,
    );
    const symbol = screen.getByText("*");
    fireEvent.touchStart(symbol);
    fireEvent.touchMove(symbol);
    act(() => {
      vi.advanceTimersByTime(LONG_PRESS_MS * 2);
    });
    expect(card()).toBeNull();
  });

  test("around a button a finger touches whole (pressOnly): a long press on the button shows the card, its click held back; a tap its click; no card on hover", () => {
    const onOpen = vi.fn();
    render(
      <HoverCard pressOnly card="D, disabled: every action skips it.">
        <button type="button" onClick={onOpen}>
          / D
        </button>
      </HoverCard>,
    );
    const button = screen.getByRole("button", { name: "/ D" });
    fireEvent.mouseEnter(button.parentElement as HTMLElement);
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(card()).toBeNull();
    fireEvent.touchStart(button);
    act(() => {
      vi.advanceTimersByTime(LONG_PRESS_MS);
    });
    expect(card()).toHaveTextContent("D, disabled: every action skips it.");
    fireEvent.touchEnd(button);
    fireEvent.click(button);
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.touchStart(document.body);
    expect(card()).toBeNull();
    // A tap: the button's.
    fireEvent.touchStart(button);
    fireEvent.touchEnd(button);
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
