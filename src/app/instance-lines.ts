/*
 * The instances as the Instances page lists them: a line per object on each node it
 * has an instance on, from what the event store holds of each (its status, its
 * monitor, its configuration), and what makes one a problem (the Problems filter).
 */

import { isMonitorFailure, statusGroups } from "./statusboard";
import { isQuietDown } from "../ui/components/status";
import { parseObjectPath } from "../utils/objectUtils.jsx";

/** The status of an instance, as the store keeps it (InstanceStatusUpdated). */
interface Status {
  avail?: string;
  overall?: string;
  provisioned?: string;
  frozen_at?: string;
  stopped_at?: string;
  last_started_at?: string;
  updated_at?: string;
  status_group?: Record<string, string>;
}

/** The monitor of an instance, as the store keeps it, keyed `node:path` (InstanceMonitorUpdated). */
interface Monitor {
  state?: string;
  global_expect?: string;
  local_expect?: string;
  is_ha_leader?: boolean;
}

/** The configuration of an instance, as the store keeps it (InstanceConfigUpdated). */
interface Config {
  topology?: string;
  orchestrate?: string;
}

/** A line of the list. */
export interface InstanceLine {
  key: string;
  object: string;
  node: string;
  kind: string;
  namespace: string;
  avail: string;
  overall: string;
  provisioned: string;
  frozen: boolean;
  stopped: boolean;
  leader: boolean;
  monitorState: string;
  globalExpect: string;
  localExpect: string;
  topology: string;
  orchestrate: string;
  startedAt: string;
  /** The status of each of its resource groups, as its agent aggregates it (statusGroups): in the order the actions run them. */
  groups: [string, string][];
  /** The availability of its object, up, down or warn, else n/a, as the objects list says it. */
  objectAvail: string;
  /** Why it is down without it being an issue (quietReason), null when it is one, or not down. */
  quiet: QuietReason | null;
  /** Its marks, as the flags filter offers them. */
  marks: Mark[];
}

/** Why an instance down is no issue: stopped on purpose, or passive, its object up on another node. */
export type QuietReason = "stopped" | "passive";

/** The marks of an instance, as om mon draws them after its state. */
export const MARKS = ["frozen", "stopped", "notProvisioned", "leader", "failed"] as const;
export type Mark = (typeof MARKS)[number];

/** A time not set, as the daemon writes one: its zero. */
const isSet = (t: string | undefined) => t !== undefined && t !== "" && !t.startsWith("0001-01-01");

/** The availability of an object as the objects list says it (useObjectData): up, down or warn, else n/a. */
const objectAvailOf = (avail: string | undefined) => (avail === "up" || avail === "down" || avail === "warn" ? avail : "n/a");

/** An expect that is none, as the daemon says it: nothing expected. */
const expect = (value: string | undefined) => (value === undefined || value === "none" ? "" : value);

/**
 * An instance down: "down", or "stdby down", its standby resources down (with others
 * down or none), red in om mon.
 */
const isDown = (avail: string) => avail === "down" || avail === "stdby down";

/**
 * Why an instance down is no issue, null when it is one or is not down: stopped on
 * purpose, the daemon not starting it back; or passive, its object up on another
 * node (isQuietDown), as the node columns of the objects draw it. Not "stdby down":
 * its standby resources are to be up on a passive node too.
 */
export function quietReason(avail: string, stopped: boolean, objectAvail: string | undefined): QuietReason | null {
  if (!isDown(avail)) return null;
  if (stopped) return "stopped";
  if (isQuietDown(avail, objectAvail)) return "passive";
  return null;
}

/** An instance worth a look: down for no reason that is none, in warn, or its monitor failed. */
export const isProblem = (line: InstanceLine) =>
  (isDown(line.avail) && line.quiet === null) || line.avail === "warn" || line.overall === "warn" || line.marks.includes("failed");

/**
 * The lines of the instances the store holds, by object then node: `statuses` by
 * path then node, `monitors` by `node:path`, `configs` by path then node, `objects`
 * the object statuses by path, for whether a down is quiet.
 */
export function instanceLines(
  statuses: Record<string, Record<string, Status | undefined> | undefined>,
  monitors: Record<string, Monitor | undefined>,
  configs: Record<string, Record<string, Config | undefined> | undefined>,
  objects: Record<string, { avail?: string } | undefined>,
): InstanceLine[] {
  const lines: InstanceLine[] = [];
  for (const [object, byNode] of Object.entries(statuses ?? {})) {
    const { kind, namespace } = parseObjectPath(object);
    for (const [node, status] of Object.entries(byNode ?? {})) {
      if (!status) continue;
      const monitor = monitors?.[`${node}:${object}`] ?? {};
      const config = configs?.[object]?.[node] ?? {};
      const avail = status.avail ?? "";
      const frozen = isSet(status.frozen_at);
      const stopped = isSet(status.stopped_at);
      const provisioned = status.provisioned ?? "";
      const monitorState = monitor.state ?? "";
      const marks: Mark[] = [];
      if (frozen) marks.push("frozen");
      if (stopped) marks.push("stopped");
      if (provisioned === "false" || provisioned === "mixed") marks.push("notProvisioned");
      if (monitor.is_ha_leader) marks.push("leader");
      // Given up until cleared, as the status board says it: a "… failed" state, or evicted.
      if (isMonitorFailure(monitorState)) marks.push("failed");
      lines.push({
        key: `${object}@${node}`,
        object,
        node,
        kind,
        namespace,
        avail,
        overall: status.overall ?? "",
        provisioned,
        frozen,
        stopped,
        leader: Boolean(monitor.is_ha_leader),
        monitorState,
        globalExpect: expect(monitor.global_expect),
        localExpect: expect(monitor.local_expect),
        topology: config.topology ?? "",
        orchestrate: config.orchestrate ?? "",
        startedAt: isSet(status.last_started_at) ? (status.last_started_at as string) : "",
        groups: statusGroups(status),
        objectAvail: objectAvailOf(objects?.[object]?.avail),
        quiet: quietReason(avail, stopped, objects?.[object]?.avail),
        marks,
      });
    }
  }
  return lines;
}

/**
 * The lines of each object together, in the order the lines come: each object where
 * its first line is, its lines after it in their own order. Sorted by a column, the
 * objects are by their first line, their instances by the column among themselves.
 */
export function groupedByObject<T extends { object: string }>(lines: readonly T[]): T[] {
  const groups = new Map<string, T[]>();
  for (const line of lines) {
    const group = groups.get(line.object);
    if (group) group.push(line);
    else groups.set(line.object, [line]);
  }
  return [...groups.values()].flat();
}

/**
 * The lines of each object, those of an object next to each other (groupedByObject)
 * taken together: a group each, the rows its object cell spans.
 */
export function objectGroups<T extends { object: string }>(lines: readonly T[]): T[][] {
  const groups: T[][] = [];
  lines.forEach((line, i) => {
    if (i === 0 || lines[i - 1]?.object !== line.object) groups.push([line]);
    else groups[groups.length - 1]?.push(line);
  });
  return groups;
}
