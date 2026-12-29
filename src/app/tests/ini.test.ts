import { describe, expect, test } from "vitest";
import { keyValues, lineValue, sectionHeaders } from "../ini";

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

describe("the keys of a section and their values as om3 reads them", () => {
  // Each as om3 (util/ini of main, the options of xconfig) reads it, checked against it.
  const values = (text: string) => keyValues(text).values;

  test("a key line with a \":\" as with a \"=\", the first of them its delimiter", () => {
    expect(values("[s]\ntype: unicast\nport : 10011\naddr@n1:10.0.0.1\n")).toEqual({
      type: "unicast",
      port: "10011",
      "addr@n1": "10.0.0.1",
    });
  });

  test("a value quoted by triple quotes on several lines: up to the closing ones, its lines no keys nor sections", () => {
    expect(values('[s]\nscript = """line one\nline: two = 2\n[not a section]\n  indented\n"""\nafter = 1\n')).toEqual({
      script: "line one\nline: two = 2\n[not a section]\n  indented\n",
      after: "1",
    });
    expect(values('[s]\nscript = """\nfirst\nsecond"""\nafter = 1\n')).toEqual({script: "\nfirst\nsecond", after: "1"});
    expect(values('[s]\nk = """   pad   \n  mid  \nend   """   \nz = 1\n')).toEqual({k: "   pad   \n  mid  \nend   ", z: "1"});
    expect(values("[s]\nv = `x\ny: 1`\nafter: 2\n")).toEqual({v: "x\ny: 1", after: "2"});
  });

  test("a value ended by a backslash: the lines under it trimmed and joined", () => {
    expect(values("[s]\ncmd = a \\\n   b\\\n  c\nafter = 1\n")).toEqual({cmd: "a bc", after: "1"});
  });

  test("a value continued on indented lines: the blank ones kept between two of text only", () => {
    expect(values("[s]\nnodes = n1\n  \n  n2\n  \nafter = 1\n")).toEqual({nodes: "n1\n  \n  n2", after: "1"});
  });

  test("the lines om3 would refuse: neither a header, a key line nor a line of a value", () => {
    expect(keyValues("[s]\na = 1\nstray words\n# comment\n= x\n").stray).toEqual(["stray words", "= x"]);
    expect(keyValues('[s]\na = """\nstray words\n"""\n').stray).toEqual([]);
  });
});
