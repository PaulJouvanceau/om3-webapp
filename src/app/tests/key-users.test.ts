import { describe, expect, test } from "vitest";
import {
  datastoreReaders,
  installLines,
  keyUseQuery,
  keyUses,
  namesDatastore,
  readsKey,
  unmatchedUses,
  usersOfKey,
} from "../key-users";

const kw = (keyword: string, evaluated: unknown) => ({ keyword, value: "", evaluated });

describe("namesDatastore", () => {
  test("a datastore by its path, or by a pattern of its name, a * of one character or more", () => {
    expect(namesDatastore("ns1/sec/tls", "ns1/sec/tls")).toBe(true);
    expect(namesDatastore("ns1/sec/web-*", "ns1/sec/web-a")).toBe(true);
    expect(namesDatastore("ns1/sec/web-*", "ns1/sec/web-")).toBe(false);
    expect(namesDatastore("ns1/sec/web-*", "ns2/sec/web-a")).toBe(false);
    expect(namesDatastore("ns1/cfg/web-*", "ns1/sec/web-a")).toBe(false);
    expect(namesDatastore("cfg/*-conf", "cfg/app-conf")).toBe(true);
    expect(namesDatastore("ns1/sec/tls", "ns1/sec/tls2")).toBe(false);
  });
});

describe("datastoreReaders", () => {
  const configs = {
    "system/svc/fluent-bit": {
      dev3n2: { resources: { "container#1": { uses: ["system/sec/fluent-bit"] }, "volume#cfg": { uses: ["system/cfg/fluent-bit", "system/vol/fluent-bit-cfg"] } } },
      dev3n1: { resources: { "container#1": { uses: ["system/sec/fluent-bit"] } } },
    },
    "ns1/svc/web": { n1: { resources: { "volume#1": { uses: ["ns1/sec/web-*"] }, "app#1": {} } } },
    "ns1/svc/other": { n1: { resources: { "volume#1": { uses: ["ns1/cfg/x"] } } } },
    "system/sec/fluent-bit": { n1: { resources: {} } },
  };

  test("the objects whose resources use it, on their first node saying so, those resources", () => {
    expect(datastoreReaders(configs, "system/sec/fluent-bit")).toEqual([
      { object: "system/svc/fluent-bit", node: "dev3n1", rids: ["container#1"] },
    ]);
    expect(datastoreReaders(configs, "ns1/sec/web-a")).toEqual([{ object: "ns1/svc/web", node: "n1", rids: ["volume#1"] }]);
  });

  test("none reading it, none; nothing published, none", () => {
    expect(datastoreReaders(configs, "ns1/sec/none")).toEqual([]);
    expect(datastoreReaders({}, "ns1/sec/none")).toEqual([]);
    expect(datastoreReaders({ "ns1/svc/a": undefined, "ns1/svc/b": { n1: undefined } }, "ns1/sec/none")).toEqual([]);
  });
});

test("keyUseQuery: the keywords naming keys of each resource, by patterns, evaluated on the node", () => {
  const params = new URLSearchParams(keyUseQuery("n1", ["volume#1", "container#1"]));
  expect(params.get("evaluate")).toBe("true");
  expect(params.get("impersonate")).toBe("n1");
  expect(params.getAll("kw")).toEqual([
    "volume#1.instal*", "volume#1.configs*", "volume#1.secrets*", "volume#1.*environment",
    "container#1.instal*", "container#1.configs*", "container#1.secrets*", "container#1.*environment",
  ]);
});

test("installLines: split at each word starting with /, but after key or source", () => {
  expect(installLines(["junk", "/etc/", "mode", "0750", "/a", "from", "./cfg/c", "key", "/x", "/b", "source", "/etc/b"]))
    .toEqual([["/etc/", "mode", "0750"], ["/a", "from", "./cfg/c", "key", "/x"], ["/b", "source", "/etc/b"]]);
  expect(installLines([])).toEqual([]);
});

describe("keyUses", () => {
  test("install: the key of each line from the datastore, the dest its key when none", () => {
    const items = [kw("volume#1.install", [
      "/etc/", "mode", "0750",
      "/etc/haproxy.cfg", "from", "./cfg/haproxy", "key", "haproxy.cfg", "mode", "0644",
      "/etc/app.conf", "from", "./cfg/haproxy",
      "/etc/ssl/*.pem", "from", "./sec/web-*", "key", "fullpem",
      "/etc/ca.pem", "from", "other/cfg/haproxy", "key", "ca.pem",
      "/web/index.html", "required", "source", "https://example.com/index.html",
    ])];
    expect(keyUses(items, "ns1/svc/gw", "ns1/cfg/haproxy")).toEqual([
      { object: "ns1/svc/gw", rid: "volume#1", keyword: "install", key: "haproxy.cfg" },
      { object: "ns1/svc/gw", rid: "volume#1", keyword: "install", key: "etc/app.conf" },
    ]);
    expect(keyUses(items, "ns1/svc/gw", "ns1/sec/web-a")).toEqual([
      { object: "ns1/svc/gw", rid: "volume#1", keyword: "install", key: "fullpem" },
    ]);
    expect(keyUses(items, "ns1/svc/gw", "other/cfg/haproxy").map((u) => u.key)).toEqual(["ca.pem"]);
  });

  test("install: a datastore of the root namespace, or a usr, by name", () => {
    const items = [kw("volume#1.install", ["/a", "from", "cfg/shared", "key", "a", "/certs/", "from", "system/usr/sa1", "key", "*"])];
    expect(keyUses(items, "ns1/svc/gw", "cfg/shared").map((u) => u.key)).toEqual(["a"]);
    expect(keyUses(items, "ns1/svc/gw", "system/usr/sa1").map((u) => u.key)).toEqual(["*"]);
  });

  test("install: what names no datastore, nothing", () => {
    const items = [kw("volume#1.install", ["/a", "from", "./svc/x", "key", "a", "/b", "from", "a/b/c/d", "/c", "from", "./cfg/x-**", "/d", "from"])];
    expect(keyUses(items, "ns1/svc/gw", "ns1/cfg/x")).toEqual([]);
  });

  test("environment: the key of each reference, literals skipped, a source after it skipped too", () => {
    const items = [kw("container#1.environment", [
      "A=1", "PASS", "from", "./sec/db", "key", "password", "source", "random",
      "USER", "from", "./sec/db", "key", "user", "B", "TLS_*", "from", "./sec/db", "key", "tls.*",
      "OTHER", "from", "./cfg/db", "key", "x",
    ])];
    expect(keyUses(items, "ns1/svc/app", "ns1/sec/db").map((u) => u.key)).toEqual(["password", "user", "tls.*"]);
    expect(keyUses(items, "ns1/svc/app", "ns1/cfg/db").map((u) => u.key)).toEqual(["x"]);
  });

  test("environment: a reference cut short ends the value", () => {
    expect(keyUses([kw("app#1.environment", ["X", "from", "./sec/db", "nokey", "y"])], "ns1/svc/app", "ns1/sec/db")).toEqual([]);
  });

  test("configs and secrets, deprecated: name/key:dest, a kind or a usr said first", () => {
    const items = [
      kw("volume#1.configs", ["conf/mycnf:/etc/my.cnf:ro", "sec/x/y:/z", "cfg/conf/other:/o"]),
      kw("volume#1.secrets", ["cert/pem:server.pem", "usr/sa2/k:/sa2", "sec/cert/key:k", "cfg/cert/no:/n", "bare"]),
    ];
    expect(keyUses(items, "ns1/svc/db", "ns1/cfg/conf").map((u) => u.key)).toEqual(["mycnf", "other"]);
    expect(keyUses(items, "ns1/svc/db", "ns1/sec/cert").map((u) => u.key)).toEqual(["pem", "key"]);
    expect(keyUses(items, "ns1/svc/db", "system/usr/sa2").map((u) => u.key)).toEqual(["k"]);
  });

  test("configs and secrets environment, deprecated: [VAR=]name/key, a name alone all of its keys", () => {
    const items = [
      kw("container#1.secrets_environment", ["PUSH_BEARER=fluent-bit/PUSH_BEARER", "fluent-bit/tls*", "=x"]),
      kw("container#1.create_configs_environment", ["PORT=http/port", "http"]),
      kw("container#1.configs", []),
      kw("container#1.environment", "not a list"),
      kw("nodot", ["a"]),
      kw("container#1.other", ["PORT=http/port"]),
    ];
    expect(keyUses(items, "system/svc/fluent-bit", "system/sec/fluent-bit")).toEqual([
      { object: "system/svc/fluent-bit", rid: "container#1", keyword: "secrets_environment", key: "PUSH_BEARER" },
      { object: "system/svc/fluent-bit", rid: "container#1", keyword: "secrets_environment", key: "tls*" },
    ]);
    expect(keyUses(items, "system/svc/fluent-bit", "system/cfg/http").map((u) => u.key)).toEqual(["port", "*"]);
  });

  test("a line said twice, once", () => {
    const items = [kw("volume#1.install", ["/a", "from", "./cfg/c", "key", "a", "/b", "from", "./cfg/c", "key", "a"])];
    expect(keyUses(items, "ns1/svc/s", "ns1/cfg/c")).toHaveLength(1);
  });
});

describe("readsKey", () => {
  test("the key, or a pattern matching it, a * or a ? never across a /", () => {
    expect(readsKey("a", "a")).toBe(true);
    expect(readsKey("*", "a")).toBe(true);
    expect(readsKey("tls.*", "tls.crt")).toBe(true);
    expect(readsKey("k?", "k1")).toBe(true);
    expect(readsKey("k[12]", "k2")).toBe(true);
    expect(readsKey("k[!12]", "k2")).toBe(false);
    expect(readsKey("k[^12]", "k3")).toBe(true);
    expect(readsKey("k[", "k[")).toBe(true);
    expect(readsKey("a.b", "axb")).toBe(false);
    expect(readsKey("x", "y")).toBe(false);
  });

  test("a directory above the key, all of the keys under it", () => {
    expect(readsKey("conf", "conf/a/b")).toBe(true);
    expect(readsKey("*", "conf/a/b")).toBe(true);
    expect(readsKey("conf/*", "conf/a/b")).toBe(true);
    expect(readsKey("conf/a", "conf/b")).toBe(false);
    expect(readsKey("c*", "d/conf")).toBe(false);
  });
});

test("usersOfKey: the objects reading a key, with their resources, by name", () => {
  const uses = [
    { object: "ns1/svc/b", rid: "volume#2", keyword: "install", key: "*" },
    { object: "ns1/svc/b", rid: "volume#1", keyword: "install", key: "k" },
    { object: "ns1/svc/a", rid: "app#1", keyword: "environment", key: "k" },
    { object: "ns1/svc/c", rid: "app#1", keyword: "environment", key: "other" },
  ];
  expect(usersOfKey(uses, "k")).toEqual([
    { object: "ns1/svc/a", rids: ["app#1"] },
    { object: "ns1/svc/b", rids: ["volume#1", "volume#2"] },
  ]);
  expect(usersOfKey(uses, "x")).toEqual([{ object: "ns1/svc/b", rids: ["volume#2"] }]);
  expect(unmatchedUses(uses, ["k"])).toEqual([uses[3]]);
});
