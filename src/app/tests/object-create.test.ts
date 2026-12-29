import { afterEach, describe, expect, test, vi } from "vitest";
import { knownPath, newId, storeKey, objectPath, pathErrors, registryConfig, registryServerError, withId } from "../object-create";

describe("a new registry, as om checks and writes it", () => {
  test.each([
    ["registry.example.com", null],
    ["registry.example.com:5000", null],
    ["10.0.0.1:5000", null],
    ["[fd00::1]:5000", null],
    ["", "serverEmpty"],
    ["  ", "serverEmpty"],
    ["https://registry.example.com", "serverForm"],
    ["registry.example.com/v2", "serverForm"],
    ["registry example", "serverForm"],
    ["fd00::1", "serverForm"],
  ])("the server %j: %s", (server, error) => {
    expect(registryServerError(server)).toBe(error);
  });

  test("its server, then its username and share when given, the share space separated", () => {
    expect(registryConfig({ server: " reg:5000 " })).toBe("[DEFAULT]\nserver = reg:5000\n");
    expect(registryConfig({ server: "reg", username: "puller", share: "dev,  prod" }))
      .toBe("[DEFAULT]\nserver = reg\nusername = puller\nshare = dev prod\n");
    expect(registryConfig({ server: "reg", share: "*" })).toBe("[DEFAULT]\nserver = reg\nshare = *\n");
  });
});

describe("the path of a new object, as om checks it", () => {
  test("a valid path has no error, the root namespace by default", () => {
    expect(pathErrors("ns1", "svc", "web-1")).toEqual({});
    expect(pathErrors("", "cfg", "settings")).toEqual({});
    expect(pathErrors("root", "svc", "2.web")).toEqual({});
  });

  test.each([
    ["Web", "uppercase"],
    ["", "empty"],
    ["-web", "firstChar"],
    ["web_1", "chars"],
    ["a".repeat(64), "tooLong"],
    ["node", "reserved"],
    ["sec", "reserved"],
  ])("the name %s is refused: %s", (name, error) => {
    expect(pathErrors("ns1", "svc", name).name).toBe(error);
  });

  test("a scaler slice number with no name after it is an empty name", () => {
    expect(pathErrors("ns1", "svc", "2.").name).toBe("empty");
  });

  test("namespace is a svc name the root namespace keeps; elsewhere it is free", () => {
    expect(pathErrors("root", "svc", "namespace").name).toBe("reservedRoot");
    expect(pathErrors("ns1", "svc", "namespace")).toEqual({});
  });

  test("the namespace follows the same rules", () => {
    expect(pathErrors("NS", "svc", "web").namespace).toBe("uppercase");
    expect(pathErrors("ns.1_", "svc", "web").namespace).toBe("chars");
  });

  test("a namespace configuration has its name from om: none is checked", () => {
    expect(pathErrors("ns1", "nscfg", "")).toEqual({});
  });
});

describe("objectPath", () => {
  test.each([
    ["ns1", "svc", "web", "ns1/svc/web"],
    ["root", "svc", "web", "web"],
    ["", "svc", "web", "web"],
    ["root", "cfg", "settings", "cfg/settings"],
    ["ns1", "nscfg", "", "ns1/nscfg/namespace"],
  ])("%s %s %s is %s", (namespace, kind, name, path) => {
    expect(objectPath(namespace, kind, name)).toBe(path);
  });
});

describe("knownPath", () => {
  test.each([
    ["ns1/", "ns1/nscfg/namespace"],
    ["/", "nscfg/namespace"],
    ["ns1/svc/web", "ns1/svc/web"],
    ["web", "web"],
  ])("%s is %s", (key, path) => {
    expect(knownPath(key)).toBe(path);
  });
});

describe("storeKey", () => {
  test.each([
    ["ns1/nscfg/namespace", "ns1/"],
    ["nscfg/namespace", "/"],
    ["ns1/svc/web", "ns1/svc/web"],
    ["web", "web"],
    ["ns1/cfg/nscfg", "ns1/cfg/nscfg"],
  ])("%s is reported as %s", (path, key) => {
    expect(storeKey(path)).toBe(key);
  });
});

describe("withId", () => {
  test("an empty configuration gets its DEFAULT section and the id", () => {
    expect(withId("", "abc")).toBe("[DEFAULT]\nid = abc\n");
  });

  test("the id of a copied object is replaced, the rest kept", () => {
    const config = "[DEFAULT]\nid = old\nnodes = *\n\n[fs#1]\nid = not-the-object-id\n";
    expect(withId(config, "new")).toBe("[DEFAULT]\nid = new\nnodes = *\n\n[fs#1]\nid = not-the-object-id\n");
  });

  test("a DEFAULT section without an id gets one", () => {
    expect(withId("[fs#1]\ntype = flag\n\n[DEFAULT]\nnodes = *\n", "abc")).toBe(
      "[fs#1]\ntype = flag\n\n[DEFAULT]\nid = abc\nnodes = *\n",
    );
  });

  test("a configuration without a DEFAULT section gets one first", () => {
    expect(withId("[fs#1]\ntype = flag\n", "abc")).toBe("[DEFAULT]\nid = abc\n\n[fs#1]\ntype = flag\n");
  });

  test("an indented id = … continuing the value of another key is that value's: kept, the id replaced", () => {
    const config = "[DEFAULT]\nid = old\ncomment = the first line\n    id = 42, a line of it\nnodes = *\n";
    expect(withId(config, "new")).toBe("[DEFAULT]\nid = new\ncomment = the first line\n    id = 42, a line of it\nnodes = *\n");
  });

  test("an id = … in a value quoted over several lines, or continued by a backslash: kept", () => {
    const quoted = '[DEFAULT]\nid = old\nscript = """\nid = 42\n"""\n';
    expect(withId(quoted, "new")).toBe('[DEFAULT]\nid = new\nscript = """\nid = 42\n"""\n');
    const backslash = "[DEFAULT]\nid = old\ncmd = run \\\nid = 42\n";
    expect(withId(backslash, "new")).toBe("[DEFAULT]\nid = new\ncmd = run \\\nid = 42\n");
  });

  test("an indented id = … under no key, a blank line or the header above it: its key line, replaced", () => {
    expect(withId("[DEFAULT]\n  id = old\nnodes = *\n", "new")).toBe("[DEFAULT]\nid = new\nnodes = *\n");
    expect(withId("[DEFAULT]\nnodes = *\n\n  id = old\n", "new")).toBe("[DEFAULT]\nid = new\nnodes = *\n\n");
  });

  // Each as om3 (util/ini of main) reads it: the DEFAULT id the new one, the old one in none of its DEFAULT keys.
  test("the keys above the first header, no DEFAULT header: om3's DEFAULT, their id replaced, the header written over them", () => {
    expect(withId("id = old\nnodes = a\n\n[fs#1]\ntype = flag\n", "new")).toBe("[DEFAULT]\nid = new\nnodes = a\n\n[fs#1]\ntype = flag\n");
    expect(withId("# copied\nid = old\n", "new")).toBe("[DEFAULT]\nid = new\n\n# copied\n");
    expect(withId("nodes = a\n[fs#1]\nid = not-the-object-id\n", "new")).toBe("[DEFAULT]\nid = new\nnodes = a\n[fs#1]\nid = not-the-object-id\n");
  });

  test("the keys above the first header and a DEFAULT section below: both om3's DEFAULT, the id of either replaced", () => {
    expect(withId("id = old\n[fs#1]\ntype = flag\n[DEFAULT]\nnodes = a\n", "new")).toBe("[fs#1]\ntype = flag\n[DEFAULT]\nid = new\nnodes = a\n");
  });

  test("a DEFAULT section met again: om3's DEFAULT continued, its id replaced too", () => {
    expect(withId("[DEFAULT]\nid = a\n[fs#1]\ntype = flag\n[DEFAULT]\nid = b\nnodes = a\n", "new")).toBe(
      "[DEFAULT]\nid = new\n[fs#1]\ntype = flag\n[DEFAULT]\nnodes = a\n",
    );
  });
});

describe("newId", () => {
  const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("a random UUID, as the browser makes it", () => {
    expect(newId()).toMatch(UUID_V4);
  });

  test("no randomUUID, outside a secure context: a version 4 UUID made of random bytes", () => {
    const getRandomValues = vi.fn((bytes: Uint8Array) => bytes.fill(0xff));
    vi.stubGlobal("crypto", { getRandomValues });
    expect(newId()).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
    expect(getRandomValues).toHaveBeenCalledTimes(1);
    getRandomValues.mockImplementation((bytes: Uint8Array) => bytes.fill(0));
    expect(newId()).toBe("00000000-0000-4000-8000-000000000000");
    expect(newId()).toMatch(UUID_V4);
  });
});
