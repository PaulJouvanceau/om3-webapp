import React, {useRef, useState} from "react";
import {act, fireEvent, render, screen} from "@testing-library/react";
import {describe, expect, test} from "vitest";
import {useFollowScroll} from "../useFollowScroll.js";

/** A stream of lines in the order of their time: a late one lands above those shown. */
function Stream() {
    const containerRef = useRef(null);
    const [items, setItems] = useState([10, 20]);
    useFollowScroll({containerRef, items, lineSelector: ".line", locale: "en"});
    const add = (...times) => setItems((l) => [...l, ...times].sort((a, b) => a - b));
    return (
        <>
            <button type="button" onClick={() => add(30, 40)}>later</button>
            <button type="button" onClick={() => add(15)}>late</button>
            <div ref={containerRef}>
                {items.map((at) => <div key={at} id={`line-${at}`} className="line" data-at={at}>{at}</div>)}
            </div>
        </>
    );
}

const fresh = () => [...document.querySelectorAll("[data-fresh]")].map((e) => e.id);
const click = (name) => act(() => fireEvent.click(screen.getByRole("button", {name})));

describe("useFollowScroll, the lines that came", () => {
    test("the first lines shown not marked; those that came after tinted, wherever their time places them", () => {
        render(<Stream/>);
        expect(fresh()).toEqual([]);
        click("later");
        expect(fresh()).toEqual(["line-30", "line-40"]);
        // A line come late, of an earlier time: above lines shown before it, tinted too.
        click("late");
        expect(fresh()).toEqual(["line-15", "line-30", "line-40"]);
        expect(document.getElementById("line-20")).not.toHaveAttribute("data-fresh");
        // No rule of a previous end.
        expect(document.querySelectorAll("[data-end-mark]")).toHaveLength(0);
    });
});

/**
 * A stream in a box of a size, as a browser lays it out (jsdom lays nothing out): its
 * content 1000px, the box `height` (300px), its scrollTop held between 0 and the end.
 */
function Followed() {
    const containerRef = useRef(null);
    const [items, setItems] = useState([1, 2]);
    const {following, handleScroll, handleTouchStart} = useFollowScroll({containerRef, items, lineSelector: ".line", locale: "en"});
    const box = (element) => {
        containerRef.current = element;
        if (!element || element.sized) return;
        element.sized = true;
        element.height = 300;
        let top = 0;
        Object.defineProperty(element, "scrollHeight", {get: () => 1000});
        Object.defineProperty(element, "clientHeight", {get: () => element.height});
        Object.defineProperty(element, "scrollTop", {
            get: () => top,
            set: (value) => {
                top = Math.max(0, Math.min(value, 1000 - element.height));
            },
        });
    };
    return (
        <>
            <button type="button" onClick={() => setItems((l) => [...l, l.length + 1])}>line</button>
            <p>{following ? "following" : "not following"}</p>
            <input aria-label="filter"/>
            <div ref={box} data-testid="box" tabIndex={0} onScroll={handleScroll} onTouchStart={handleTouchStart}>
                {items.map((at) => <div key={at} id={`line-${at}`} className="line" data-at={at} tabIndex={0}>{at}</div>)}
            </div>
        </>
    );
}

describe("useFollowScroll, followed or not", () => {
    const box = () => screen.getByTestId("box");
    /** The reader, or the page, moving the view to `top`. */
    const scrollTo = (top) => act(() => {
        box().scrollTop = top;
        fireEvent.scroll(box());
    });

    test("followed, a scroll up of a few pixels, a finger's, stops following: the next line leaves the view where it is", () => {
        render(<Followed/>);
        expect(box().scrollTop).toBe(700);
        expect(screen.getByText("following")).toBeInTheDocument();
        // 5px up, within the slack of the end: not following any more.
        scrollTo(695);
        expect(screen.getByText("not following")).toBeInTheDocument();
        // A line come: the view not put back at the end, the reader free to read up.
        click("line");
        expect(box().scrollTop).toBe(695);
        scrollTo(500);
        expect(screen.getByText("not following")).toBeInTheDocument();
    });

    test("back down near the end, followed again; still going up within the slack, not", () => {
        render(<Followed/>);
        scrollTo(600);
        expect(screen.getByText("not following")).toBeInTheDocument();
        // Down into the slack of the end: followed.
        scrollTo(690);
        expect(screen.getByText("following")).toBeInTheDocument();
        click("line");
        expect(box().scrollTop).toBe(700);
        // Up again, a little: not.
        scrollTo(698);
        expect(screen.getByText("not following")).toBeInTheDocument();
        scrollTo(696);
        expect(screen.getByText("not following")).toBeInTheDocument();
    });

    test("the view taller, pulled back to the end by the browser: still at the end, still following", () => {
        render(<Followed/>);
        // The box grown 100px (its panel resized, the phone turned): its scrollTop held at the new end, 600.
        act(() => {
            box().height = 400;
            box().scrollTop = box().scrollTop;
            fireEvent.scroll(box());
        });
        expect(box().scrollTop).toBe(600);
        expect(screen.getByText("following")).toBeInTheDocument();
        click("line");
        expect(box().scrollTop).toBe(600);
    });

    test("a finger put on the lines, the focus on a filter above them: the focus brought to the lines, the view not moved; on a line, kept there", () => {
        render(<Followed/>);
        scrollTo(400);
        const filter = screen.getByRole("textbox", {name: "filter"});
        act(() => filter.focus());
        // Safari keeps the focused element in sight as the lines come: off the view, the swipe held. Not focused any more.
        act(() => fireEvent.touchStart(box()));
        expect(document.activeElement).toBe(box());
        expect(box().scrollTop).toBe(400);
        // A line focused, tapped: left focused.
        const line = document.getElementById("line-2");
        act(() => line.focus());
        act(() => fireEvent.touchStart(line));
        expect(document.activeElement).toBe(line);
    });
});
