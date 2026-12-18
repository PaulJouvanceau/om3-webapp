import { describe, expect, test } from "vitest";
import { lineValue, sectionHeaders } from "../ini";

describe("a value as om3 reads it", () => {
  // Each as om3 (util/ini, the options of xconfig) reads it, checked against it.
  test("a '#' or a ';' the value's, after a space too: no inline comment since om3 3.0.0-rc78", () => {
    expect(lineValue(" rw # tuned")).toBe("rw # tuned");
    expect(lineValue("rw,noatime ; tuned")).toBe("rw,noatime ; tuned");
    expect(lineValue("a#b;c")).toBe("a#b;c");
    expect(lineValue("http://h/p#frag")).toBe("http://h/p#frag");
    expect(lineValue("a\t# b")).toBe("a\t# b");
    expect(lineValue("a ;b #c")).toBe("a ;b #c");
    expect(lineValue("  # not a comment")).toBe("# not a comment");
    // A command, a password: not cut.
    expect(lineValue(" sh -c 'a ; b'")).toBe("sh -c 'a ; b'");
    expect(lineValue(" ab ;cd")).toBe("ab ;cd");
  });

  test("quoted: a backquote or triple quotes enclosing it, up to the last; a pair of quotes around it all stripped", () => {
    expect(lineValue("`a # b` # c")).toBe("a # b");
    expect(lineValue('"""a ; b"""')).toBe("a ; b");
    expect(lineValue('"a ; b"')).toBe("a ; b");
    // Text after the closing quote: no pair around it all, as written.
    expect(lineValue("\"a b\" # c")).toBe("\"a b\" # c");
    expect(lineValue("'a'")).toBe("a");
    // A quote inside: no pair stripped.
    expect(lineValue("\"a\"b\"")).toBe("\"a\"b\"");
    // Not closed on its line, continued by a backslash: as written, none read here.
    expect(lineValue("`a # b")).toBe("`a # b");
    expect(lineValue("a # b \\")).toBe("a # b \\");
  });

  test("the spaces around it trimmed", () => {
    expect(lineValue("  10.0.0.1  ")).toBe("10.0.0.1");
    expect(lineValue("")).toBe("");
  });
});

describe("the sections of a file as om3 reads them", () => {
  const headers = (text: string) => sectionHeaders(text.split("\n")).filter((name) => name !== null);

  test("a line opening one: at the margin or indented, a key line above not continued", () => {
    expect(headers("[DEFAULT]\nnodes = *\n[app#1]\n  [fs#1]\ntype = flag")).toEqual(["DEFAULT", "app#1", "fs#1"]);
    // After a blank line, a comment, or a value on its line alone between quotes: no value to continue.
    expect(headers("[a]\nk = v\n\n    [b]")).toEqual(["a", "b"]);
    expect(headers("[a]\nk = \"v\"\n    [b]")).toEqual(["a", "b"]);
  });

  test("a line of a value none: indented under its key, in a quoted value, after a backslash", () => {
    expect(headers("[a]\nstart = sh -c \"\n    [ -d /srv ]\n    \"\nk =\n    [1, 2]\n[b]")).toEqual(["a", "b"]);
    expect(headers("[a]\nk = `x\n[not]\ny`\n[b]")).toEqual(["a", "b"]);
    expect(headers('[a]\nk = """x\n[not]\n"""\n[b]')).toEqual(["a", "b"]);
    // A bare """: om reads the line with its newline, the value opened.
    expect(headers('[a]\nk = """\n[ -d /srv ]\n"""\n[b]')).toEqual(["a", "b"]);
    expect(headers("[a]\nk = x \\\n[not]\n[b]")).toEqual(["a", "b"]);
    // A '#' in it, no quote: the value continued.
    expect(headers("[a]\nk = v # c\n    [1]\n[b]")).toEqual(["a", "b"]);
  });

  test("a quoted value closed on its line continues nothing; a line neither key nor section skipped", () => {
    expect(headers('[a]\nk = """x"""\n    [b]')).toEqual(["a", "b"]);
    expect(headers("[a]\nk = `x`\n    [b]")).toEqual(["a", "b"]);
    expect(headers("[a]\nstray words\n    [b]")).toEqual(["a", "b"]);
  });
});
