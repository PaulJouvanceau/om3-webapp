import {afterEach, describe, expect, test, vi} from "vitest";
import {rememberReturn, takeReturn} from "../after-login";

const refuse = () => {
    throw new Error("storage refused");
};

describe("the page a sign-in returns to", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        sessionStorage.clear();
    });

    test("a storage that refuses to keep it: the sign-in ends on the objects", () => {
        vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
        expect(() => rememberReturn("/nodes")).not.toThrow();
        vi.restoreAllMocks();
        expect(takeReturn()).toBe("/");
    });

    test("a storage that refuses to be read returns to the objects", () => {
        sessionStorage.setItem("om3.afterLogin", "/nodes");
        vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
        expect(takeReturn()).toBe("/");
    });

    test("a page not of the webapp is never one to return to", () => {
        rememberReturn("https://elsewhere.example/");
        rememberReturn(undefined);
        expect(takeReturn()).toBe("/");
        sessionStorage.setItem("om3.afterLogin", "nodes");
        expect(takeReturn()).toBe("/");
    });
});
