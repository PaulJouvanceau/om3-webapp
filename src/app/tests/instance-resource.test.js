import {describe, expect, test} from "vitest";
import {instanceResource, instanceResources} from "../instance-resource";

const status = {
    resource: {"container#1": {status: "up", type: "container.docker"}, "container#2": {status: "up", type: "container.docker"}},
    encap: {
        "container#2": {resource: {"fs#1": {status: "down", type: "fs.flag"}}},
        "container#1": {resource: {"fs#1": {status: "up", type: "fs.flag"}, "app#1": {status: "up", type: "app.simple"}}},
        "container#3": {avail: "down"},
    },
};

describe("instanceResources", () => {
    test("one of the instance: its own alone", () => {
        expect(instanceResources(status, "container#1")).toEqual([{container: undefined, r: status.resource["container#1"]}]);
    });

    test("one its containers run: as each container running it reports it, by container", () => {
        expect(instanceResources(status, "fs#1")).toEqual([
            {container: "container#1", r: {status: "up", type: "fs.flag"}},
            {container: "container#2", r: {status: "down", type: "fs.flag"}},
        ]);
    });

    test("reported nowhere, or no status: none", () => {
        expect(instanceResources(status, "ip#1")).toEqual([]);
        expect(instanceResources(undefined, "fs#1")).toEqual([]);
    });
});

describe("instanceResource", () => {
    test("its own, else the first a container runs, else none", () => {
        expect(instanceResource(status, "container#2")).toBe(status.resource["container#2"]);
        expect(instanceResource(status, "app#1")).toEqual({status: "up", type: "app.simple"});
        expect(instanceResource(status, "ip#1")).toBeUndefined();
    });
});
