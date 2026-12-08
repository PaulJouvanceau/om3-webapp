import { describe, expect, test } from "vitest";
import { hitIcon } from "../search";

describe("hitIcon", () => {
  test("an object of the root namespace, its path kind/name: the icon of its kind", () => {
    expect(hitIcon({ kind: "object", id: "vol/data", label: "vol/data", context: [] })).toBe("disk");
    expect(hitIcon({ kind: "object", id: "sec/tls", label: "sec/tls", context: [] })).toBe("secret");
  });
});
