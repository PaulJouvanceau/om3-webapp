import {useRef, useState} from "react";
import {act, fireEvent, render, screen} from "@testing-library/react";
import {afterAll, beforeAll, describe, expect, test} from "vitest";
import {useFollowScroll} from "../useFollowScroll.js";

/** Each line 100px tall, one under the other, as a browser lays them out (jsdom lays nothing out). */
const LINE = 100;
const descriptors = {};
beforeAll(() => {
    for (const key of ["offsetTop", "offsetHeight"]) {
        descriptors[key] = Object.getOwnPropertyDescriptor(HTMLElement.prototype, key);
    }
    Object.defineProperty(HTMLElement.prototype, "offsetTop", {
        configurable: true,
        get() {
            return this.classList.contains("line") ? [...this.parentNode.children].indexOf(this) * LINE : 0;
        },
    });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
        configurable: true,
        get() {
            return this.classList.contains("line") ? LINE : 0;
        },
    });
});
afterAll(() => {
    for (const [key, descriptor] of Object.entries(descriptors)) Object.defineProperty(HTMLElement.prototype, key, descriptor);
});

/** A stream of lines by time in a box 300px high, its content as tall as its lines. */
function Stream() {
    const containerRef = useRef(null);
    const [items, setItems] = useState([10, 20, 30, 40, 50, 60, 70, 80]);
    const {following, handleScroll, scrollAge} = useFollowScroll({containerRef, items, lineSelector: ".line", locale: "en"});
    const box = (element) => {
        containerRef.current = element;
        if (!element || element.sized) return;
        element.sized = true;
        let top = 0;
        const height = () => element.querySelectorAll(".line").length * LINE;
        Object.defineProperty(element, "scrollHeight", {get: height});
        Object.defineProperty(element, "clientHeight", {get: () => 300});
        Object.defineProperty(element, "scrollTop", {
            get: () => top,
            set: (value) => {
                top = Math.max(0, Math.min(value, height() - 300));
            },
        });
    };
    const add = (at) => setItems((l) => [...l, at].sort((a, b) => a - b));
    return (
        <>
            <button type="button" onClick={() => add(5)}>late</button>
            <button type="button" onClick={() => setItems((l) => l.filter((at) => at !== 30))}>drop</button>
            <p>{following ? "following" : "not following"}</p>
            <p data-testid="age">{scrollAge ? scrollAge.top : "none"}</p>
            <div ref={box} data-testid="box" onScroll={handleScroll}>
                {items.map((at) => <div key={at} id={`line-${at}`} className="line" data-at={Date.now() - at * 1000}>{at}</div>)}
            </div>
        </>
    );
}

const box = () => screen.getByTestId("box");
const scrollTo = (top) => act(() => {
    box().scrollTop = top;
    fireEvent.scroll(box());
});
const click = (name) => act(() => fireEvent.click(screen.getByRole("button", {name})));

describe("useFollowScroll, scrolled up", () => {
    test("a line come above: the view stays on the line it showed at its top", () => {
        render(<Stream/>);
        expect(box().scrollTop).toBe(500);
        // The view 50px into the third line (line-30).
        scrollTo(250);
        expect(screen.getByText("not following")).toBeInTheDocument();
        // The age of the line in the middle of the view, by the scroll handle.
        expect(screen.getByTestId("age")).toHaveTextContent(String(Math.round((250 / 500) * (300 - 22))));
        click("late");
        // line-30 a line lower: the view moved with it.
        expect(document.getElementById("line-30").offsetTop).toBe(300);
        expect(box().scrollTop).toBe(350);
    });

    test("the line at its top gone: the view left where it is", () => {
        render(<Stream/>);
        scrollTo(250);
        click("drop");
        expect(document.getElementById("line-30")).toBeNull();
        expect(box().scrollTop).toBe(250);
    });
});
