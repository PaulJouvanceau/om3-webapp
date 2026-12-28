import { describe, expect, test } from "vitest";
import { evalQuery, evaluatedText, keywordPatterns, maskedKeywords } from "../config-eval";

describe("an evaluation asked", () => {
  test("as the node answering, of the keywords set: evaluate alone", () => {
    expect(evalQuery("", [])).toBe("evaluate=true");
  });

  test("as a node, of patterns: impersonate, kw repeated", () => {
    expect(evalQuery("n2", keywordPatterns(" fs#1.* ,DEFAULT.nodes  cont*.stop_*"))).toBe(
      "evaluate=true&impersonate=n2&kw=fs%231.*&kw=DEFAULT.nodes&kw=cont*.stop_*",
    );
  });
});

describe("the keywords a redacted file masks", () => {
  test("named as the daemon names them: DEFAULT bare, the others by their section", () => {
    const redacted = "[DEFAULT]\nid = 1\ntoken = ********\n\n[cluster]\nname = dev3\nsecret = ********\n\n[data]\npw = ********\n# x = ********\n";
    expect([...maskedKeywords(redacted)]).toEqual(["token", "cluster.secret", "data.pw"]);
  });

  test("a line continuing a value, as om3 reads one, no keyword masked, an \"=\" in it or not", () => {
    const redacted = "[DEFAULT]\nnodes = n1\n  pw = ********\n\n[data]\nscript = a\n\tb = ********\nkey = ********\n";
    expect([...maskedKeywords(redacted)]).toEqual(["data.key"]);
  });

  test("masked as om3 redacts in place: its quotes, its \":\", its spacing kept", () => {
    const redacted = [
      "[cluster]",
      'secret = "********"',
      "[hb#1]",
      "password: ********",
      "[hb#2]",
      "secret=`********`",
      "[data]",
      "a = '********'",
      'b = """********"""',
      "  c   =   ********   ",
      "d:********",
    ].join("\n");
    expect([...maskedKeywords(redacted)]).toEqual(["cluster.secret", "hb#1.password", "hb#2.secret", "data.a", "data.b", "data.c", "data.d"]);
  });

  test("a value only holding the mask, or quoting more than it: not masked", () => {
    const redacted = '[data]\na = "********" x\nb = ********x\nc = "********\nd = \'********"\n';
    expect(maskedKeywords(redacted).size).toBe(0);
  });

  test("a section header or a key line inside a quoted value: the value's, none read", () => {
    const redacted = '[app#1]\nscript = """\n[data]\npw = ********\n"""\n[data]\nkey = ********\n';
    expect([...maskedKeywords(redacted)]).toEqual(["data.key"]);
  });

  test("none in a file masking nothing", () => {
    expect(maskedKeywords("[DEFAULT]\nnodes = *\n").size).toBe(0);
  });
});

describe("what a keyword evaluates to, in words", () => {
  test("the text the daemon gives, else the value converted", () => {
    expect(evaluatedText({ keyword: "nodes", value: "*", evaluated: ["n1", "n2"], evaluated_text: "n1 n2" })).toBe("n1 n2");
    expect(evaluatedText({ keyword: "nodes", value: "*", evaluated: ["n1", "n2"] })).toBe('["n1","n2"]');
    expect(evaluatedText({ keyword: "x", value: "" })).toBe("");
    expect(evaluatedText({ keyword: "name", value: "{svcname}", evaluated: "web" })).toBe("web");
  });
});
