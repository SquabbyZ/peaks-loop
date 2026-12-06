/**
 * The motion contract — `design/motion.json`.
 *
 * A project declares, per route, which catalog patterns it uses. The file is
 * optional: absent means the motion rules are not-applicable, exactly like
 * every other optional contract input. A present-but-unreadable file blocks the
 * check, because auditing a project against a motion budget it never declared
 * is the silent substitution this reader exists to avoid.
 */
import { join } from 'node:path';

import { DEFAULT_MOTION_RULES, type MotionRuleCode } from './design-rules.js';
import { MAX_SOURCE_BYTES, readCappedText } from './file-cap.js';
import { isKnownMotionPattern, isRedLineMotionPattern } from './motion-patterns.js';
import type { DesignFinding } from './source-scan/scan-file.js';

/** The contract-relative path every motion finding cites. */
export const MOTION_CONTRACT_PATH = 'design/motion.json';

/** A declared file larger than the design byte cap is refused by name. */
export const MOTION_CONTRACT_TOO_LARGE = 'DESIGN_MOTION_TOO_LARGE';
/** A declared file that is not a readable motion contract blocks the check. */
export const MOTION_CONTRACT_INVALID = 'DESIGN_MOTION_INVALID';

export type MotionEntry = {
  name: string;
  heavy: boolean;
  fallback: string;
  reducedMotion: string;
  acceptedRisk?: string;
};

export type MotionRoute = { route: string; entries: readonly MotionEntry[] };

export type MotionContractRead =
  | { status: 'not-applicable' }
  | { status: 'too-large'; bytes: number }
  | { status: 'invalid'; reason: string }
  | { status: 'ok'; routes: readonly MotionRoute[]; warnings: string[] };

const ROOT_FIELDS = new Set(['schemaVersion', 'routes']);
const ENTRY_FIELDS = new Set(['name', 'heavy', 'fallback', 'reducedMotion', 'acceptedRisk']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function unknownFields(
  record: Record<string, unknown>,
  allowed: Set<string>,
  where: string
): string[] {
  return Object.keys(record)
    .filter((key) => !allowed.has(key))
    .map((key) => `${where} has an unknown field '${key}'; it is ignored`);
}

/** One entry, or the reason it cannot be read. */
function readEntry(raw: unknown, route: string, warnings: string[]): MotionEntry | string {
  if (!isRecord(raw)) return `route '${route}' has an entry that is not an object`;
  const name = textOf(raw.name);
  if (name === null || name.trim() === '') return `route '${route}' has an entry without a name`;
  if (typeof raw.heavy !== 'boolean')
    return `pattern '${name}' on route '${route}' must declare heavy as a boolean`;
  const fallback = textOf(raw.fallback);
  const reducedMotion = textOf(raw.reducedMotion);
  const acceptedRisk = textOf(raw.acceptedRisk);
  if (fallback === null)
    return `pattern '${name}' on route '${route}' must declare fallback as a string`;
  if (reducedMotion === null)
    return `pattern '${name}' on route '${route}' must declare reducedMotion as a string`;
  if (raw.acceptedRisk !== undefined && acceptedRisk === null) {
    return `pattern '${name}' on route '${route}' must declare acceptedRisk as a string`;
  }
  warnings.push(...unknownFields(raw, ENTRY_FIELDS, `pattern '${name}' on route '${route}'`));
  return { name, heavy: raw.heavy, fallback, reducedMotion, acceptedRisk: acceptedRisk ?? '' };
}

/** One route's entries, or the reason the route cannot be read. */
function readEntries(value: unknown, route: string, warnings: string[]): MotionEntry[] | string {
  if (!Array.isArray(value)) return `route '${route}' is not a list of patterns`;
  const entries: MotionEntry[] = [];
  for (const raw of value) {
    const entry = readEntry(raw, route, warnings);
    if (typeof entry === 'string') return entry;
    entries.push(entry);
  }
  return entries;
}

function readRoutes(value: unknown, warnings: string[]): MotionRoute[] | string {
  if (value === undefined) return [];
  if (!isRecord(value)) return 'routes is not an object of route -> patterns';
  const routes: MotionRoute[] = [];
  for (const [route, raw] of Object.entries(value)) {
    const entries = readEntries(raw, route, warnings);
    if (typeof entries === 'string') return entries;
    routes.push({ route, entries });
  }
  return routes;
}

function parseMotionContract(text: string): MotionContractRead {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { status: 'invalid', reason: 'the file is not valid JSON' };
  }
  if (!isRecord(parsed)) return { status: 'invalid', reason: 'the document is not a JSON object' };
  if (parsed.schemaVersion !== undefined && parsed.schemaVersion !== 1) {
    return { status: 'invalid', reason: 'schemaVersion must be 1' };
  }
  const warnings = unknownFields(parsed, ROOT_FIELDS, MOTION_CONTRACT_PATH);
  const routes = readRoutes(parsed.routes, warnings);
  if (typeof routes === 'string') return { status: 'invalid', reason: routes };
  return { status: 'ok', routes, warnings };
}

/**
 * Read the optional motion contract through the shared byte cap. Absent is
 * `not-applicable`; every other failure is a value the caller reports.
 */
export function readMotionContract(designRoot: string): MotionContractRead {
  const read = readCappedText(join(designRoot, 'motion.json'));
  if (read.kind === 'missing') return { status: 'not-applicable' };
  if (read.kind === 'oversize') return { status: 'too-large', bytes: read.bytes };
  return parseMotionContract(read.text);
}

/** The refusal text a caller returns as a blocked verdict. */
export function motionRefusalMessage(read: MotionContractRead): string {
  if (read.status === 'too-large') {
    return `${MOTION_CONTRACT_PATH} is ${read.bytes} bytes, larger than the ${MAX_SOURCE_BYTES}-byte cap; the motion contract was refused, not read.`;
  }
  if (read.status === 'invalid') {
    return `${MOTION_CONTRACT_PATH} is not a readable motion contract: ${read.reason}.`;
  }
  return `${MOTION_CONTRACT_PATH} declares no motion rules.`;
}

/** What the G1 check merges: a refusal that blocks, or findings and warnings. */
export type MotionGate = {
  refusal: { errorCode: string; message: string } | null;
  findings: DesignFinding[];
  warnings: string[];
};

/** Read and judge the optional contract in one step for the G1 source check. */
export function runMotionGate(designRoot: string): MotionGate {
  const read = readMotionContract(designRoot);
  if (read.status === 'too-large' || read.status === 'invalid') {
    const errorCode =
      read.status === 'too-large' ? MOTION_CONTRACT_TOO_LARGE : MOTION_CONTRACT_INVALID;
    return {
      refusal: { errorCode, message: motionRefusalMessage(read) },
      findings: [],
      warnings: []
    };
  }
  if (read.status === 'not-applicable') return { refusal: null, findings: [], warnings: [] };
  return {
    refusal: null,
    findings: checkMotionContract(read.routes),
    warnings: [...read.warnings]
  };
}

function motionFinding(code: MotionRuleCode, message: string): DesignFinding {
  return {
    code,
    file: MOTION_CONTRACT_PATH,
    line: 0,
    severity: DEFAULT_MOTION_RULES[code],
    message
  };
}

/**
 * The deterministic motion rules over a parsed contract.
 *
 * Stacking is one finding per route (the route stacks N heavy patterns).
 * Fallback, reduced-motion and red-line findings are per pattern, so a route
 * that fixes one entry does not hide another.
 */
function stackingFinding(route: string, heavy: readonly MotionEntry[]): DesignFinding | null {
  if (heavy.length <= 1) return null;
  return motionFinding(
    'DESIGN_MOTION_STACKING',
    `route '${route}' stacks ${heavy.length} heavy patterns (${heavy.map((entry) => entry.name).join(', ')}); keep at most one`
  );
}

function entryFindings(route: string, entry: MotionEntry): DesignFinding[] {
  const where = `route '${route}' pattern '${entry.name}'`;
  const findings: DesignFinding[] = [];
  if (!isKnownMotionPattern(entry.name)) {
    findings.push(
      motionFinding(
        'DESIGN_MOTION_UNKNOWN_PATTERN',
        `${where} is not in the motion-pattern catalog; it is recorded but not judged`
      )
    );
  }
  if (entry.heavy && entry.fallback.trim() === '') {
    findings.push(
      motionFinding('DESIGN_MOTION_FALLBACK_MISSING', `${where} is heavy but declares no fallback`)
    );
  }
  if (entry.heavy && entry.reducedMotion.trim() === '') {
    findings.push(
      motionFinding(
        'DESIGN_MOTION_REDUCED_MOTION_MISSING',
        `${where} is heavy but declares no reducedMotion`
      )
    );
  }
  if (
    isRedLineMotionPattern(entry.name) &&
    ((entry.acceptedRisk ?? '').trim() === '' || entry.fallback.trim() === '')
  ) {
    findings.push(
      motionFinding(
        'DESIGN_MOTION_RED_LINE',
        `${where} is a catalog red line; declare both acceptedRisk and a fallback`
      )
    );
  }
  return findings;
}

export function checkMotionContract(routes: readonly MotionRoute[]): DesignFinding[] {
  const findings: DesignFinding[] = [];
  for (const { route, entries } of routes) {
    const stacking = stackingFinding(
      route,
      entries.filter((entry) => entry.heavy)
    );
    if (stacking !== null) findings.push(stacking);
    for (const entry of entries) findings.push(...entryFindings(route, entry));
  }
  return findings;
}
