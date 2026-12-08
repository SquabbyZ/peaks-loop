/**
 * The local lane-usage log: one append per real lane change, best-effort.
 *
 * The log is `.peaks/_runtime/usage.jsonl`, a file directly under the runtime
 * tree rather than a session directory, so the session cleaner cannot enumerate
 * it away. One event is `{ v, at, lane, kind }` and nothing else: no request
 * text, no session id, no plan path.
 *
 * The presence write is the only writer. A planner handoff of a confirmed plan
 * passes the plan's path, and its distinct node lanes become `plan-confirmed`
 * events; a handoff with no confirmed plan (a single-lane handoff) records
 * nothing; any other change into a lane is an `explicit` event. A draft,
 * cancelled, stuck or returned plan contributes nothing. A failure here is
 * swallowed on purpose: a missing usage line must never fail a presence write.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

import { defaultStateRoot } from 'peaks-loop-workspace-runtime';

export const USAGE_LOG_SCHEMA_VERSION = 1;

/** The one file name the log lives under, at the runtime root. */
export const USAGE_LOG_FILE_NAME = 'usage.jsonl';

export type UsageKind = 'explicit' | 'plan-confirmed';

export interface UsageEvent {
  readonly v: typeof USAGE_LOG_SCHEMA_VERSION;
  readonly at: string;
  readonly lane: string;
  readonly kind: UsageKind;
}

export interface PresenceUsageInput {
  readonly projectRoot: string;
  readonly skill: string;
  readonly previousSkill: string | null;
  readonly now: string;
  readonly viaPlanPath?: string | undefined;
  readonly viaHandoff?: boolean | undefined;
}

/** The one path the log lives at, under the gitignored runtime tree. */
export function usageLogPath(projectRoot: string): string {
  return join(defaultStateRoot(projectRoot), USAGE_LOG_FILE_NAME);
}

/** True when the value is an object carrying at least one non-empty string. */
function hasPersonWords(value: unknown): boolean {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.values(value as Record<string, unknown>).some(
    (entry) => typeof entry === 'string' && entry.trim().length > 0
  );
}

/** The plan object, or null when the file is absent, unreadable or not an object. */
function readPlan(projectRoot: string, planPath: string): Record<string, unknown> | null {
  const absolute = isAbsolute(planPath) ? planPath : resolve(projectRoot, planPath);
  if (!existsSync(absolute)) return null;
  let raw: string;
  try {
    raw = readFileSync(absolute, 'utf8');
  } catch (error: unknown) {
    void error;
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error: unknown) {
    void error;
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  return parsed as Record<string, unknown>;
}

/** The distinct node lanes of a confirmed plan that carries the person's words. */
function confirmedPlanLaneIds(plan: Record<string, unknown> | null): string[] {
  if (plan === null || plan.status !== 'confirmed' || !hasPersonWords(plan.confirmation)) {
    return [];
  }
  const nodes = Array.isArray(plan.nodes) ? plan.nodes : [];
  const lanes = new Set<string>();
  for (const node of nodes) {
    const laneId = (node as { laneId?: unknown })?.laneId;
    if (typeof laneId === 'string' && laneId.trim().length > 0) lanes.add(laneId);
  }
  return [...lanes];
}

/** Append one event; the caller has already decided it is wanted. */
function appendEvent(projectRoot: string, event: UsageEvent): void {
  const file = usageLogPath(projectRoot);
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(event)}\n`, 'utf8');
}

/**
 * Record the usage a presence write implies, best-effort.
 *
 * A repeated set for the skill already active records nothing, so a planner
 * handoff followed by the leaf's own anchor records once. A missing session,
 * an unreadable plan or an unwritable path leaves the presence write untouched.
 */
export function recordPresenceUsageBestEffort(input: PresenceUsageInput): void {
  try {
    if (input.previousSkill === input.skill) return;
    if (input.viaPlanPath === undefined && input.viaHandoff === true) return;
    const lanes: ReadonlyArray<{ lane: string; kind: UsageKind }> =
      input.viaPlanPath === undefined
        ? [{ lane: input.skill, kind: 'explicit' }]
        : confirmedPlanLaneIds(readPlan(input.projectRoot, input.viaPlanPath)).map((lane) => ({
            lane,
            kind: 'plan-confirmed'
          }));
    for (const { lane, kind } of lanes) {
      appendEvent(input.projectRoot, { v: USAGE_LOG_SCHEMA_VERSION, at: input.now, lane, kind });
    }
  } catch (error: unknown) {
    // Best-effort by contract: an append failure is not a presence failure.
    void error;
  }
}
