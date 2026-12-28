/*
 * A configuration evaluated, as om <path> config eval and config get --eval
 * --impersonate <node> show it: each keyword, its value as written, and what it
 * evaluates to on a node, its references dereferenced, its scope applied, its
 * value converted (GET <config>?evaluate=true[&impersonate=<node>][&kw=...]).
 *
 * The daemon answers the keywords asked in clear, the secrets the redacted file
 * masks too: the keywords the redacted file masks are the ones masked here.
 */

import { lineKeys, lineValue, sectionHeaders } from "./ini";

/** A keyword as the daemon answers it evaluated. */
export interface EvaluatedKeyword {
  keyword: string;
  value: string;
  evaluated?: unknown;
  evaluated_text?: string;
  evaluated_as?: string;
  /** Why it could not be evaluated, the whole configuration asked (a reference unresolved). */
  error?: string;
}

/** The mask of a secret in a redacted configuration file. */
export const SECRET_MASK = "********";

/** The patterns typed, split on blanks and commas: a keyword, or a pattern of keywords ("fs#1.*", "cont*.stop_*"). */
export const keywordPatterns = (text: string) =>
  text
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter((s) => s !== "");

/** The query of an evaluation as `node` (the node answering, when none), of the keywords `patterns` (the keywords set, when none). */
export function evalQuery(node: string, patterns: string[]): string {
  const params = new URLSearchParams({ evaluate: "true" });
  if (node !== "") params.append("impersonate", node);
  patterns.forEach((p) => params.append("kw", p));
  return params.toString();
}

/**
 * The keywords a redacted configuration file masks, named as the daemon names
 * them: the options of DEFAULT bare ("nodes"), the others by their section
 * ("data.password", "cluster.secret").
 *
 * A keyword masked is one whose value om3 reads as the mask: om3 redacts in place
 * (SetValueKeepFormat), the delimiter, the spacing and the quotes kept, so a
 * `secret = "s3cret"` reads `secret = "********"`, a `password: x` reads
 * `password: ********`. The lines continuing a value, as om3 reads them, are no keys.
 */
export function maskedKeywords(redacted: string): Set<string> {
  const masked = new Set<string>();
  const lines = redacted.replace(/\r/g, "").split("\n");
  const headers = sectionHeaders(lines);
  const keys = lineKeys(lines);
  let section = "DEFAULT";
  lines.forEach((line, i) => {
    const header = headers[i];
    if (header !== null && header !== undefined) {
      section = header;
      return;
    }
    const key = keys[i];
    if (key === null || key === undefined) return;
    // The value after the key's delimiter, its first "=" or ":", as om3 reads it.
    const rest = line.slice(line.search(/[=:]/) + 1);
    if (lineValue(rest) !== SECRET_MASK) return;
    masked.add(section === "DEFAULT" ? key : `${section}.${key}`);
  });
  return masked;
}

/** What a keyword evaluates to, in words: the text the daemon gives, else the value converted. */
export function evaluatedText(item: EvaluatedKeyword): string {
  if (typeof item.evaluated_text === "string") return item.evaluated_text;
  if (item.evaluated === undefined || item.evaluated === null) return "";
  return typeof item.evaluated === "string" ? item.evaluated : JSON.stringify(item.evaluated);
}
