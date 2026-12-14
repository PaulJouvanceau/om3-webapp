import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "../cn";
import { usePlaceCard } from "./card-place";

/** How long the pointer stays on what it wraps before the card shows: a pointer passing by shows none. */
export const HOVER_CARD_DELAY_MS = 800;

/** How long a finger presses what it wraps before the card shows: a tap is the row's, or the button's. */
export const LONG_PRESS_MS = 500;

/**
 * The details of what it wraps, in a card under it: once the pointer has stayed on
 * it a moment, gone with the pointer; at once by a click, Enter or Space, kept then
 * until the same again, Escape, the focus leaving or a scroll. The click stays there,
 * not reaching a row it sits in. With `inert`, in a button whose click is its own,
 * the hover alone, and the click left to the button.
 *
 * On a touch screen, no pointer to stay: a long press shows it, kept until a touch
 * elsewhere, the tap that would follow it, and the menu of the browser, held back.
 * With `pressOnly`, around a button a finger touches whole (a touch on what a button
 * holds is the button's): the long press alone, the hover, the click and the keys
 * left to the button and to what it holds.
 *
 * The card is in a portal, placed against the window: a side panel sliding in or a
 * table scrolling sideways would otherwise clip it. `className`, the room the pointer
 * shows it from, wider than what it wraps.
 */
export function HoverCard({
  card,
  inert = false,
  pressOnly = false,
  className,
  children,
}: {
  card: ReactNode;
  inert?: boolean;
  pressOnly?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const quiet = inert || pressOnly;
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const [place, setPlace] = useState<{ top: number; left: number; right: number } | null>(null);
  const shown = useRef<HTMLDivElement>(null);
  usePlaceCard(shown, place);
  const timer = useRef<number | undefined>(undefined);
  // Opened by a click or a key: the pointer leaving keeps it.
  const kept = useRef(false);
  // A finger pressing, and whether it pressed long enough: the tap after it held back.
  const press = useRef<number | undefined>(undefined);
  const pressedLong = useRef(false);

  const open = place !== null;
  const show = () => {
    const rect = anchor.current?.getBoundingClientRect();
    if (rect === undefined) return;
    // Under it, its left edge on the element's until drawn: placed by its width then (usePlaceCard).
    setPlace({ top: rect.bottom + 4, left: rect.left, right: rect.right });
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    kept.current = false;
    setPlace(null);
  };
  const toggle = (event: MouseEvent | KeyboardEvent) => {
    event.stopPropagation();
    window.clearTimeout(timer.current);
    if (kept.current) {
      hide();
    } else {
      kept.current = true;
      show();
    }
  };

  useEffect(() => () => {
    window.clearTimeout(timer.current);
    window.clearTimeout(press.current);
  }, []);
  // Shown by a long press: a touch elsewhere hides it, as a scroll does.
  useEffect(() => {
    if (!open) return undefined;
    const away = (event: TouchEvent) => {
      if (!anchor.current?.contains(event.target as Node)) hide();
    };
    document.addEventListener("touchstart", away, true);
    return () => {
      document.removeEventListener("touchstart", away, true);
    };
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [open]);

  return (
    <span
      ref={anchor}
      tabIndex={quiet ? undefined : 0}
      role={quiet ? undefined : "button"}
      aria-expanded={quiet ? undefined : open}
      aria-describedby={open ? id : undefined}
      onMouseEnter={() => {
        if (!pressOnly) timer.current = window.setTimeout(show, HOVER_CARD_DELAY_MS);
      }}
      onMouseLeave={() => {
        window.clearTimeout(timer.current);
        if (!kept.current) setPlace(null);
      }}
      onTouchStart={() => {
        pressedLong.current = false;
        window.clearTimeout(press.current);
        press.current = window.setTimeout(() => {
          pressedLong.current = true;
          kept.current = true;
          show();
        }, LONG_PRESS_MS);
      }}
      onTouchMove={() => {
        window.clearTimeout(press.current);
      }}
      onTouchEnd={(event) => {
        window.clearTimeout(press.current);
        // Pressed long: no tap after it, the row or the button left alone.
        if (pressedLong.current) event.preventDefault();
      }}
      onContextMenu={(event) => {
        if (pressedLong.current) event.preventDefault();
      }}
      // Pressed long: the tap after it stops here, before a button it holds.
      onClickCapture={(event) => {
        if (!pressedLong.current) return;
        pressedLong.current = false;
        event.stopPropagation();
        event.preventDefault();
      }}
      onClick={(event) => {
        if (pressOnly) return;
        if (inert) hide();
        else toggle(event);
      }}
      onBlur={hide}
      onKeyDown={(event) => {
        if (event.key === "Escape") hide();
        if (!quiet && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          toggle(event);
        }
      }}
      // No selection nor callout of the browser under a long press; a mouse still selects.
      className={cn("inline-flex rounded-(--radius-control) pointer-coarse:select-none [-webkit-touch-callout:none] focus-visible:outline-2 focus-visible:outline-accent", className)}
    >
      {children}
      {open &&
        createPortal(
          <div
            id={id}
            role="tooltip"
            ref={shown}
            style={{ top: place.top, left: place.left }}
            className="pointer-events-none fixed z-[1250] w-max max-w-sm rounded-(--radius-panel) border border-line bg-surface-raised p-2 text-data text-ink shadow-lg"
          >
            {card}
          </div>,
          document.body,
        )}
    </span>
  );
}
