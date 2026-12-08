import { describe, expect, test } from "vitest";
import {
  catalogDrivers,
  designChanges,
  designLookup,
  designStart,
  followedStrategies,
  groupKeywords,
  impliedStrategy,
  parseCondition,
  parseDesign,
  popularKeywords,
  prominentStrategyGroup,
  readValue,
  referencePicks,
  strategiesClash,
  strategyBySelector,
  strategyLeftovers,
  strategyOptions,
  strategyReason,
  strategyRequirements,
  strategySelectorWrites,
  unmetDepends,
  type DesignEntry,
  type DesignKeyword,
  type DesignSection,
  type KeywordGroup,
  type KeywordStrategy,
} from "../object-design";

/*
 * The groups and strategies as a daemon may tell them, their empty lists left out
 * rather than given empty; and the forms of a file or a condition the designer meets
 * less often.
 */

const ip = (entries: DesignEntry[] = []): DesignSection => ({ name: "ip#1", group: "ip", type: "netns", entries });
const lookupOf = (section: DesignSection, sections: DesignSection[] = [section]) => designLookup(section, sections);

describe("strategies telling only what they have", () => {
  // Static: by the keyword it uses. Ipam: by its selector; it uses, excludes and requires nothing told.
  const STATIC: KeywordStrategy = { id: "static", uses: ["name"] };
  const IPAM: KeywordStrategy = { id: "ipam", when: ["mode=ipam"] };
  const ADDRESSING: KeywordGroup = { id: "addressing", required: true, strategies: [STATIC, IPAM] };

  test("a group of no strategies told: none followed, nothing asked, nothing held back", () => {
    const bare: KeywordGroup = { id: "bare", required: true };
    expect(impliedStrategy(bare, ip(), lookupOf(ip()))).toBeUndefined();
    expect(followedStrategies(bare, ip(), lookupOf(ip()))).toEqual([]);
    expect(strategyRequirements([bare], ip(), lookupOf(ip()))).toEqual([]);
    expect(strategyLeftovers(bare, "x", ip([{ key: "name", value: "" }]))).toEqual([]);
    expect(strategyBySelector(bare)).toBe(false);
    expect(strategyOptions(bare)).toEqual(new Set());
    expect(prominentStrategyGroup({ id: "bare" }, ip([{ key: "name", value: "a" }]), [], new Set())).toBe(false);
  });

  test("the strategy of the keywords set, or of its selector; the one a selector leaves by default", () => {
    const named = ip([{ key: "name", value: "10.0.0.1" }]);
    expect(impliedStrategy(ADDRESSING, named, lookupOf(named))?.id).toBe("static");
    const selected = ip([{ key: "mode", value: "ipam" }]);
    expect(impliedStrategy(ADDRESSING, selected, lookupOf(selected))?.id).toBe("ipam");
    expect(impliedStrategy(ADDRESSING, ip(), lookupOf(ip()))?.id).toBe("static");
    // A strategy of no keyword told is told by none set.
    const silent: KeywordGroup = { id: "g", strategies: [{ id: "a" }, { id: "b" }] };
    expect(impliedStrategy(silent, ip([{ key: "x", value: "1" }]), lookupOf(ip()))).toBeUndefined();
  });

  test("followed: by its selector, by its keywords; a pick of none of them added", () => {
    const selected = ip([{ key: "mode", value: "ipam" }]);
    expect(followedStrategies(ADDRESSING, selected, lookupOf(selected)).map((s) => s.id)).toEqual(["ipam"]);
    const silent: KeywordGroup = { id: "g", strategies: [{ id: "a" }, { id: "b" }] };
    expect(followedStrategies(silent, ip(), lookupOf(ip()), "b").map((s) => s.id)).toEqual(["b"]);
  });

  test("two strategies clash when one leaves what the other sets; one never with itself, none telling nothing", () => {
    expect(strategiesClash(STATIC, STATIC)).toBe(false);
    expect(strategiesClash(STATIC, IPAM)).toBe(false);
    expect(strategiesClash({ id: "a", excludes: ["name"] }, STATIC)).toBe(true);
    expect(strategiesClash({ id: "a", excludes: ["name"] }, { id: "b" })).toBe(false);
  });

  test("how a strategy is told: its selector; else the keywords it uses set, or by default", () => {
    expect(strategyReason(IPAM, ip())).toBe("selector");
    expect(strategyReason(STATIC, ip([{ key: "name", value: "a" }]))).toBe("keywords");
    expect(strategyReason({ id: "silent" }, ip([{ key: "name", value: "a" }]))).toBe("default");
  });

  test("required: the keyword its strategy uses; one that uses and requires nothing asks nothing", () => {
    const needs = (section: DesignSection, chosen?: Record<string, string>) =>
      strategyRequirements([ADDRESSING], section, lookupOf(section), chosen).map((n) => [n.strategy?.id, n.option]);
    expect(needs(ip(), { addressing: "static" })).toEqual([["static", "name"]]);
    expect(needs(ip([{ key: "mode", value: "ipam" }]))).toEqual([]);
  });

  test("the entries another strategy left empty: dropped; of strategies telling none of their keywords, none", () => {
    const section = ip([{ key: "name", value: "" }, { key: "network", value: "" }]);
    const group: KeywordGroup = { id: "g", strategies: [{ id: "static", uses: ["name"] }, { id: "ipam", requires: ["network"] }, { id: "silent" }] };
    expect(strategyLeftovers(group, "silent", section)).toEqual(["name", "network"]);
    expect(strategyLeftovers(group, "ipam", section)).toEqual(["name"]);
  });

  test("by a selector when one of them has a condition; the options of those that tell keywords", () => {
    expect(strategyBySelector(ADDRESSING)).toBe(true);
    expect(strategyBySelector({ id: "g", strategies: [{ id: "a" }] })).toBe(false);
    expect(strategyOptions(ADDRESSING)).toEqual(new Set(["name"]));
  });

  test("on its section when its selector or a keyword it excludes or requires is set", () => {
    const group: KeywordGroup = { id: "g", strategies: [{ id: "a", excludes: ["x"] }, { id: "b", requires: ["y"], when: ["mode=b", "nonsense"] }, { id: "c" }] };
    expect(prominentStrategyGroup(group, ip([{ key: "x", value: "1" }]), [], new Set())).toBe(true);
    expect(prominentStrategyGroup(group, ip([{ key: "y", value: "1" }]), [], new Set())).toBe(true);
    expect(prominentStrategyGroup(group, ip([{ key: "mode", value: "b" }]), [], new Set())).toBe(true);
    expect(prominentStrategyGroup(group, ip([{ key: "z", value: "1" }]), [], new Set())).toBe(false);
  });

  test("a strategy of no selector condition: nothing to write to choose it", () => {
    expect(strategySelectorWrites(STATIC, () => undefined, () => false, () => undefined)).toEqual([]);
  });
});

describe("selector conditions in forms om never writes", () => {
  const group = (when: unknown[]): KeywordGroup => ({ id: "g", strategies: [{ id: "picked", uses: ["a"], when }, { id: "plain", uses: ["b"] }] });
  const chosen = (when: unknown[], entries: DesignEntry[] = []) => impliedStrategy(group(when), ip(entries), lookupOf(ip(entries)))?.id;

  test("a text of no test, an object of no key: never holds", () => {
    expect(chosen(["mode"])).toBe("plain");
    expect(chosen([{ Op: "=", Value: "x" }])).toBe("plain");
  });

  test("an object whose key names the option in lower case, of no test nor value: equal to empty", () => {
    expect(chosen([{ Key: { option: "mode" } }])).toBe("picked");
    expect(chosen([{ Key: { option: "mode" } }], [{ key: "mode", value: "x" }])).toBe("plain");
  });

  test("a value not a text: compared as empty", () => {
    expect(chosen([{ Key: "mode", Op: "=", Value: 3 }])).toBe("picked");
  });

  test("a condition om cannot read: no condition, as parseCondition gives none", () => {
    expect(parseCondition("nonsense")).toBeUndefined();
    const keyword: DesignKeyword = { section: "ip", option: "gateway", depends: ["nonsense", "mode=lan"] };
    expect(unmetDepends(keyword, () => "ovs")).toBe("mode=lan");
    expect(unmetDepends({ section: "ip", option: "gateway", depends: ["nonsense"] }, () => "ovs")).toBeUndefined();
  });
});

describe("the groups of keywords, telling no order", () => {
  const kw = (option: string, group?: string): DesignKeyword => ({ section: "ip", option, ...(group ? { group } : {}) });

  test("no keyword, no group: none", () => {
    expect(groupKeywords([], [])).toEqual([]);
  });

  test("a group of no order after those of one; a driver's first among those of the same order", () => {
    const groups: KeywordGroup[] = [{ id: "unordered" }, { id: "also" }, { id: "common", order: 10 }, { id: "driver", driver: "ip.netns", order: 10 }, { id: "late", order: 2000 }];
    const grouped = groupKeywords([kw("a", "unordered"), kw("e", "also"), kw("b", "common"), kw("c", "driver"), kw("d", "late")], groups);
    expect(grouped.map((g) => g.group?.id)).toEqual(["driver", "common", "unordered", "also", "late"]);
  });
});

describe("files in forms rarely written", () => {
  test("a key with nothing after it ending the file: empty; a quote opened on the last line: as written", () => {
    expect(readValue("", [])).toEqual({ value: "", taken: 0 });
    expect(readValue(" `open", [])).toEqual({ value: "open", taken: 0 });
  });

  test("DEFAULT and labels, sections of no driver, though the design started without them", () => {
    const sections = parseDesign("[DEFAULT]\nnodes = n1\n[labels]\ntier = web\n", []);
    expect(sections).toEqual([
      { name: "DEFAULT", entries: [{ key: "nodes", value: "n1" }] },
      { name: "labels", entries: [{ key: "tier", value: "web" }] },
    ]);
  });

  test("a header of no name, a line of no key: nothing of the design; a key above any section, of DEFAULT", () => {
    const sections = parseDesign("orchestrate = ha\n[\n[ ]\n= orphan\nnot a key\n[fs#1]\ntype = flag\n", designStart(false));
    expect(sections).toEqual([
      { name: "DEFAULT", entries: [{ key: "orchestrate", value: "ha" }] },
      { name: "fs#1", group: "fs", type: "flag", entries: [] },
    ]);
  });

  test("an entry of no key in a design: nothing written of it", () => {
    const before: DesignSection[] = [{ name: "DEFAULT", entries: [] }];
    const after: DesignSection[] = [{ name: "DEFAULT", entries: [{ key: " ", value: "x" }, { key: "nodes", value: "n1" }] }];
    expect(designChanges(before, after)).toEqual({ set: [{ keyword: "DEFAULT.nodes", value: "n1" }], unset: [], delete: [] });
  });
});

describe("the drivers and keywords of what the designer knows little of", () => {
  test("a kind of no resource group: no driver; a namespace configuration: its claims", () => {
    expect(catalogDrivers("nope", [{ name: "fs.flag", group: "fs", type: "flag" }])).toEqual([]);
    expect(catalogDrivers("nscfg", []).map((d) => d.name)).toEqual(["claim.network", "claim.pool"]);
  });

  test("a section of a few keywords none known to be set most: all of them; of many: none picked", () => {
    const few: DesignKeyword[] = [{ section: "zz", option: "b" }, { section: "zz", option: "a" }];
    const section: DesignSection = { name: "zz", entries: [] };
    expect(popularKeywords(few, section).map((k) => k.option)).toEqual(["a", "b"]);
    const many = Array.from({ length: 8 }, (_, i): DesignKeyword => ({ section: "zz", option: `k${i}` }));
    expect(popularKeywords(many, section)).toEqual([]);
  });

  test("a keyword naming resources of any group, telling none; a resource of no type told by its group", () => {
    const sections: DesignSection[] = [{ name: "DEFAULT", entries: [] }, { name: "app#1", group: "app", entries: [] }, { name: "fs#1", group: "fs", type: "flag", entries: [] }];
    const keyword: DesignKeyword = { section: "fs", option: "start_requires", references: {} };
    expect(referencePicks(keyword, sections, sections[2] as DesignSection, "svc")).toEqual([{ value: "app#1", info: ["app"] }]);
  });
});
