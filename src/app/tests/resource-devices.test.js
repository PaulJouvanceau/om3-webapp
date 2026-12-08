import {describe, expect, test} from "vitest";
import {resourceDevices} from "../resource-devices.js";

describe("resourceDevices", () => {
    test("rows sort by node, then role order (unknown roles last), then device", () => {
        const rows = resourceDevices({
            n2: [{rid: "disk#1", role: "exposed", device: "/dev/b"}],
            n1: [
                {rid: "disk#1", role: "weird", device: "/dev/z"},
                {rid: "disk#1", role: "base", device: "/dev/y"},
                {rid: "disk#1", role: "exposed", device: "/dev/x"},
                {rid: "disk#1", role: "exposed", device: "/dev/a"},
            ],
        }, "disk#1");
        expect(rows.map((r) => `${r.node} ${r.role} ${r.device}`)).toEqual([
            "n1 exposed /dev/a",
            "n1 exposed /dev/x",
            "n1 base /dev/y",
            "n1 weird /dev/z",
            "n2 exposed /dev/b",
        ]);
    });

    test("reads items wrapped in data, skips other resources and nodes without items", () => {
        const rows = resourceDevices({
            n1: [{data: {rid: "fs#1", device: "/dev/sda1", driver: {group: "fs", name: "ext4"}}}, {data: {rid: "fs#2"}}, null],
            n2: undefined,
        }, "fs#1");
        expect(rows).toEqual([{node: "n1", role: "", device: "/dev/sda1", driver: "fs.ext4"}]);
    });

    test("an absent device or a partial driver leaves blanks out", () => {
        const rows = resourceDevices({n1: [{rid: "fs#1", role: "sub", driver: {name: "ext4"}}]}, "fs#1");
        expect(rows).toEqual([{node: "n1", role: "sub", device: "", driver: "ext4"}]);
    });
});
