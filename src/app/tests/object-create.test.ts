import { afterEach, describe, expect, test, vi } from "vitest";
import { knownPath, newId, objectPath, pathErrors, withId } from "../object-create";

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
