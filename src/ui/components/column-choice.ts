import { useSyncExternalStore } from "react";

/**
 * The columns the user hid of each list, by the name of the list: its other columns
 * shown. Kept as those hidden, not those shown: a column a later version adds is
 * shown at first, as are those of a list never chosen of.
 *
 * Kept in the browser, as the widths of the panels (`slide-over-width`): the columns
 * worth their room depend on the screen.
 */

const STORAGE_KEY = "om3.columns";

type Hidden = Record<string, string[]>;

const NONE: string[] = [];

function read(): Hidden {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
    const hidden: Hidden = {};
    for (const [list, keys] of Object.entries(raw as Record<string, unknown>)) {
      if (!Array.isArray(keys)) continue;
      const kept = keys.filter((key): key is string => typeof key === "string");
      if (kept.length > 0) hidden[list] = kept;
    }
    return hidden;
  } catch {
    // Storage refused or unreadable: every column shown.
    return {};
  }
}

let hidden = read();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The keys of the columns hidden of `list`, none by default. */
export function useHiddenColumns(list: string): string[] {
  return useSyncExternalStore(subscribe, () => hidden[list] ?? NONE);
}

/** Hides the columns `keys` of `list`, the others shown; none, every one shown. */
export function setHiddenColumns(list: string, keys: string[]) {
  const next = { ...hidden };
  if (keys.length === 0) delete next[list];
  else next[list] = [...new Set(keys)];
  hidden = next;
  for (const listener of listeners) listener();
  try {
    if (Object.keys(hidden).length === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(hidden));
  } catch {
    // Not kept: the choice still holds until the page is reloaded.
  }
}

/** Reads the choices kept again: for the tests, the storage changed under them. */
export function reloadHiddenColumns() {
  hidden = read();
  for (const listener of listeners) listener();
}
