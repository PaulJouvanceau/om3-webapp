import { describe, expect, test } from "vitest";
import { bodyOps, boolOn, boolWrite, parseBody } from "../section-config";

describe("a boolean keyword in a wizard", () => {
  test("on as written, else as its default; the words om reads as true", () => {
    expect(boolOn("true")).toBe(true);
    expect(boolOn("Yes")).toBe(true);
    expect(boolOn("false", "true")).toBe(false);
    expect(boolOn("", "true")).toBe(true);
    expect(boolOn(undefined, "false")).toBe(false);
    expect(boolOn("")).toBe(false);
  });

  test("written only where it departs from its default: a false kept where the default is true", () => {
    expect(boolWrite(false, "true")).toBe("false");
    expect(boolWrite(true, "true")).toBe("");
    expect(boolWrite(true, "false")).toBe("true");
    expect(boolWrite(false, "false")).toBe("");
    expect(boolWrite(true)).toBe("true");
    expect(boolWrite(false)).toBe("");
  });
});

describe("the body of a section edited as text", () => {
  const BODY = 'type = bridge\nnetwork: 10.0.0.0/24\nscript = """first\nsecond\n"""\nmask_per_node = 26';

  test("read as om3 reads it: a key line with a \":\", a value quoted on several lines whole", () => {
    expect(parseBody(BODY)).toEqual({
      values: {type: "bridge", network: "10.0.0.0/24", script: "first\nsecond\n", mask_per_node: "26"},
      invalid: [],
    });
  });

  test("the second line of a quoted value edited: the value set, no key made of the line", () => {
    const after = BODY.replace("second", "addr = 10.0.0.9");
    expect(bodyOps("network", "n1", BODY, after)).toEqual({
      set: ['network#n1.script=first\naddr = 10.0.0.9\n'],
      unset: [],
      invalid: [],
    });
  });

  test("the lines no key nor value: invalid, as written; a key no section takes too", () => {
    expect(parseBody("type = bridge\nstray words\na b = 1").invalid).toEqual(["stray words", "a b = 1"]);
  });
});
