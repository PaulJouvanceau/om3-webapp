/*
 * What the configuration files read as om3 reads them (util/ini, with
 * AllowPythonMultilineValues), for the parsers of their sections here.
 */

/**
 * Whether a line continues the value of the key above it: one starting with a
 * space, a tab or a form feed, kept whole in the value, its indent too. A blank
 * line, or one at the margin, a comment there included, ends the value.
 */
export const isContinuationLine = (line: string): boolean => /^[ \t\f]/.test(line);

/** A value with a line continuing it: the lines joined as om3 joins them. */
export const continued = (value: string, line: string): string => `${value}\n${line}`;

/** What `unicode.IsSpace` strips, as om3 trims a value: the Unicode spaces, U+0085 and U+00A0 too. */
const trimStart = (s: string): string => s.replace(/^[\s\u0085]+/, "");
const trimEnd = (s: string): string => s.replace(/[\s\u0085]+$/, "");

/** Whether a value is a pair of `quote` around what holds no other. */
export const surrounded = (s: string, quote: string): boolean =>
  s.length >= 2 && s.startsWith(quote) && s.endsWith(quote) && s.indexOf(quote, 1) === s.length - 1;

/**
 * The value of a key line, what follows its `=`, as om3 reads it (readValue, with
 * IgnoreInlineComment): quoted by "\"\"\"" or a backquote, what they enclose; else
 * the line trimmed, a pair of single or double quotes around it stripped. A "#" or
 * a ";" in it is the value's: om3 reads no inline comment since 3.0.0-rc78, a
 * comment is a line of its own. A value continued by a backslash, or a quote not
 * closed on its line, as written: none read here.
 */
export function lineValue(raw: string): string {
  const line = trimStart(raw);
  for (const quote of ['"""', "`"]) {
    if (line.startsWith(quote)) {
      const end = line.lastIndexOf(quote);
      return end >= quote.length ? line.slice(quote.length, end) : trimEnd(line);
    }
  }
  const value = trimEnd(line);
  if (value.endsWith("\\")) return value;
  return surrounded(value, "'") || surrounded(value, '"') ? value.slice(1, -1) : value;
}

/**
 * The lines a value read from the key line `rest` follows on, its delimiter cut, as
 * om3 reads them (readValue): "indented", those indented under it, a blank one or
 * one at the margin ending it; a quote, those up to the one holding it, the value
 * opened by it and not closed on its line; "backslash", those up to one not ending
 * with a backslash, or a blank one; "none", the value on its line alone, quoted by a
 * pair of quotes.
 */
function valueSpan(rest: string): "indented" | "backslash" | "none" | { quote: string } {
  const line = trimStart(rest);
  if (line === "") return "indented";
  // om reads the line with its newline: a bare """ opens a value too.
  for (const quote of ['"""', "`"]) {
    if (line.startsWith(quote)) {
      return line.lastIndexOf(quote) >= quote.length ? "none" : { quote };
    }
  }
  const value = trimEnd(line);
  if (value.endsWith("\\")) return "backslash";
  // Between a pair of quotes: the value on its line alone.
  return surrounded(value, "'") || surrounded(value, '"') ? "none" : "indented";
}

/** What a line of a file is, as om3 reads it: a section header, its name; a key line, its key; or neither. */
type LineRole = { header: string } | { key: string } | null;

/** A key of a file and its value, as om3 reads them; `line` its key line, `end` the line after its value. */
export interface KeyEntry {
  key: string;
  value: string;
  line: number;
  end: number;
}

/**
 * The value of the key line `i`, `rest` what follows its delimiter, as om3 reads it
 * (readValue, with AllowPythonMultilineValues and IgnoreInlineComment), and the line
 * after it: quoted by "\"\"\"" or a backquote and not closed on its line, the lines up
 * to the one closing it, their newlines kept; ended by a backslash, the lines under it
 * trimmed and joined, up to one not ending with a backslash or a blank one; else
 * the lines indented under it, their indent kept, the blank ones only between two
 * of text (readContinuedValue).
 */
function readValue(lines: string[], i: number, rest: string): { value: string; end: number } {
  const span = valueSpan(rest);
  let next = i + 1;
  if (span === "none") return { value: lineValue(rest), end: next };
  if (span === "backslash") {
    let value = trimEnd(trimStart(rest)).slice(0, -1);
    while (next < lines.length) {
      const line = lines[next].trim();
      next++;
      if (line === "") break;
      value += line;
      if (!value.endsWith("\\")) break;
      value = value.slice(0, -1);
    }
    return { value, end: next };
  }
  if (span === "indented") {
    let value = lineValue(rest);
    let end = next;
    let blanks = "";
    while (next < lines.length && isContinuationLine(lines[next])) {
      const line = lines[next];
      next++;
      if (trimEnd(line) === "") {
        blanks += `\n${line}`;
        continue;
      }
      value += `${blanks}\n${line}`;
      blanks = "";
      end = next;
    }
    return { value, end };
  }
  const { quote } = span;
  let value = `${trimStart(rest).slice(quote.length)}\n`;
  while (next < lines.length) {
    const line = lines[next];
    next++;
    const close = line.lastIndexOf(quote);
    if (close >= 0) return { value: value + line.slice(0, close), end: next };
    value += `${line}\n`;
  }
  // Not closed: om3 refuses the file; what follows the quote taken all the same.
  return { value: value.slice(0, -1), end: next };
}

/**
 * The lines of a file as om3 reads them (util/ini parse): what each is (`roles`), the
 * keys and their values (`entries`), and the lines it would refuse (`stray`). A line
 * the value of a key above does not take, starting with "[", the header of a section,
 * its name up to the last "]" on it, trimmed; one holding a "=" or a ":", a key line,
 * its key trimmed, up to the first of them; the lines of its value none. An indented
 * "[1, 2]" or "id = x" under a key, or a "[ -d /srv ]" or "a: b" in a quoted value, is
 * the value's.
 */
export function scanLines(lines: string[]): { roles: LineRole[]; entries: KeyEntry[]; stray: number[] } {
  const roles: LineRole[] = lines.map(() => null);
  const entries: KeyEntry[] = [];
  const stray: number[] = [];
  let i = 0;
  while (i < lines.length) {
    const trimmed = trimStart(lines[i]);
    if (trimmed === "" || trimmed.startsWith("#") || trimmed.startsWith(";")) {
      i++;
      continue;
    }
    if (trimmed.startsWith("[")) {
      const close = trimmed.lastIndexOf("]");
      if (close > 0) roles[i] = { header: trimmed.slice(1, close).trim() };
      else stray.push(i);
      i++;
      continue;
    }
    const delimiter = trimmed.search(/[=:]/);
    if (delimiter <= 0) {
      stray.push(i);
      i++;
      continue;
    }
    const key = trimEnd(trimmed.slice(0, delimiter));
    roles[i] = { key };
    const { value, end } = readValue(lines, i, trimmed.slice(delimiter + 1));
    entries.push({ key, value, line: i, end });
    i = end;
  }
  return { roles, entries, stray };
}

const lineRoles = (lines: string[]): LineRole[] => scanLines(lines).roles;

/**
 * The keys of a text, a section of a file or the body of one, and their values, as om3
 * reads them (scanLines), the last of a key defined twice winning; its header, blank
 * lines and comments aside. `stray`, the lines om3 would refuse, trimmed: neither a
 * header nor a key line, nor a line of a value.
 */
export function keyValues(text: string | null): { values: Record<string, string>; stray: string[] } {
  const lines = (text ?? "").split("\n");
  const { entries, stray } = scanLines(lines);
  const values: Record<string, string> = {};
  for (const { key, value } of entries) values[key] = value;
  return { values, stray: stray.map((i) => lines[i].trim()) };
}

/**
 * The section each line of a file opens, as om3 reads it (lineRoles): its name, null
 * for the others. An indented "[1, 2]" under a key, or a "[ -d /srv ]" in a quoted
 * value, is the value's: no section.
 */
export function sectionHeaders(lines: string[]): (string | null)[] {
  return lineRoles(lines).map((role) => (role !== null && "header" in role ? role.header : null));
}

/** The key of each key line of a file, as om3 reads it (lineRoles); null for the other lines, those of a value among them. */
export function lineKeys(lines: string[]): (string | null)[] {
  return lineRoles(lines).map((role) => (role !== null && "key" in role ? role.key : null));
}
