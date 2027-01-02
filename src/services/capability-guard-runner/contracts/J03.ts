import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { GuardContext, GuardRunResult } from '../types.js';
import {
  combineProbes,
  fail,
  missingSourceFiles,
  pass,
  probe,
  requireBaselineRow,
  type Probe
} from './_shared.js';

const DETECTOR = ['scripts', 'lint', 'silent-warning-detector.mjs'];

/**
 * Violation ceilings measured after the 2027-01-01 silent-catch wave cleared
 * every finding (the detector reports zero over the whole walk). They are a
 * RATCHET, not a target: the invariant is "no silent-catch or fake-green
 * pattern is REINTRODUCED", so a single reintroduced swallow reddens J03.
 * Fixing violations lowers the ceiling in the same slice that fixes them.
 */
const CEILING: Readonly<Record<string, number>> = {
  'catch-return-null': 0,
  'empty-catch': 0
};

interface DetectorEnvelope {
  readonly scannedFiles: unknown;
  readonly byRule: unknown;
}

interface EnvelopeScore {
  readonly scanned: number | null;
  readonly countsKnown: boolean;
  readonly byRuleDetail: string;
  readonly grew: ReadonlyArray<string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A count the envelope can be trusted to mean; anything else is null. */
function asCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

/**
 * The detector's `--json` envelope, or null when stdout is not a JSON object.
 * WHY the JSON shape: the human-text report prints its `summary:` line only
 * when there ARE violations, so a clean tree — the state the zero ceiling now
 * enforces — would read as unparseable. The envelope always carries
 * `scannedFiles` and `byRule`; non-JSON stdout is a refusal, never a zero.
 */
function parseEnvelope(stdout: string): DetectorEnvelope | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    parsed = undefined;
  }
  if (!isRecord(parsed)) return null;
  return { scannedFiles: parsed['scannedFiles'], byRule: parsed['byRule'] };
}

/**
 * Run the detector with `--json`. The detector exits 1 when it finds
 * violations but still prints the envelope on stdout, so stdout is returned
 * regardless of the exit status.
 */
function spawnDetector(detectorPath: string, projectRoot: string): string {
  const run = spawnSync('node', [detectorPath, '--json'], {
    cwd: projectRoot,
    encoding: 'utf8',
    windowsHide: true
  });
  return run.stdout ?? '';
}

/** Per-rule counts as `byRule[rule] ?? 0`, plus any rule whose value is not a count. */
function readCounts(byRule: Record<string, unknown>): {
  readonly counts: Record<string, number>;
  readonly malformed: ReadonlyArray<string>;
} {
  const counts: Record<string, number> = {};
  const malformed: string[] = [];
  for (const rule of Object.keys(CEILING)) {
    const count = asCount(byRule[rule] ?? 0);
    if (count === null) malformed.push(rule);
    else counts[rule] = count;
  }
  return { counts, malformed };
}

/** "rule: count > ceiling" pairs for every rule above its frozen ceiling. */
function driftPairs(counts: Readonly<Record<string, number>>): string[] {
  const grew: string[] = [];
  for (const rule of Object.keys(CEILING)) {
    const ceiling = CEILING[rule] ?? 0;
    const count = counts[rule] ?? 0;
    if (count > ceiling) grew.push(`${rule}: ${String(count)} > ${String(ceiling)}`);
  }
  return grew;
}

/** Everything the probes need from one detector envelope, without throwing. */
function scoreEnvelope(envelope: DetectorEnvelope | null): EnvelopeScore {
  const scanned = asCount(envelope?.scannedFiles);
  const byRule = envelope?.byRule;
  if (!isRecord(byRule)) {
    return { scanned, countsKnown: false, byRuleDetail: 'byRule not an object', grew: [] };
  }
  const { counts, malformed } = readCounts(byRule);
  if (malformed.length > 0) {
    return {
      scanned,
      countsKnown: false,
      byRuleDetail: `malformed: ${malformed.join(',')}`,
      grew: []
    };
  }
  return {
    scanned,
    countsKnown: true,
    byRuleDetail: JSON.stringify(counts),
    grew: driftPairs(counts)
  };
}

function probeParse(envelope: DetectorEnvelope | null): Probe {
  const status = envelope === null ? 'unparseable' : 'ok';
  return probe(envelope !== null, `the AST guard emitted a parseable JSON report (${status})`);
}

function probeScanned(scanned: number | null): Probe {
  const detail = scanned !== null ? String(scanned) : 'none';
  return probe(scanned !== null && scanned > 0, `the AST guard scanned files (${detail})`);
}

function probeDrift(score: EnvelopeScore): Probe {
  if (!score.countsKnown) {
    return probe(
      false,
      `no silent-catch rule count grew past its ceiling (unscored (${score.byRuleDetail}))`
    );
  }
  const grew = score.grew.join('; ') || 'none';
  return probe(
    score.grew.length === 0,
    `no silent-catch rule count grew past its ceiling (${grew})`
  );
}

/**
 * Behavioural probe of the "no silent-catch / fake-green reintroduced"
 * invariant.
 *
 * The previous version read `final-review-types.ts` and asserted it contained
 * four dimension strings — a file whose own name is `final-review`, so the
 * check restated its filename.
 *
 * Here the repository's own AST guard (`scripts/lint/silent-warning-detector.mjs`)
 * is executed with `--json` and its per-rule violation counts are compared
 * against the frozen ceilings. A rule absent from `byRule` means zero, the
 * same `byRule[rule] ?? 0` the push gate's leg reads, so a newly swallowed
 * `catch` in `src/**` raises a count and reddens the journey. An absent
 * detector, non-JSON stdout, a non-integer `scannedFiles` or a non-object
 * `byRule` each fail a probe instead of reading as zero.
 */
export async function runJ03Contract(ctx: GuardContext): Promise<GuardRunResult> {
  const row = requireBaselineRow(ctx);
  const missing = missingSourceFiles(ctx, row);
  const detectorPath = join(ctx.projectRoot, ...DETECTOR);
  const detectorPresent = existsSync(detectorPath);
  const stdout = detectorPresent ? spawnDetector(detectorPath, ctx.projectRoot) : '';
  const envelope = parseEnvelope(stdout);
  const score = scoreEnvelope(envelope);

  const result = combineProbes([
    probe(missing.length === 0, `baseline sourceFiles present (${row.sourceFiles.length})`),
    probe(detectorPresent, `the repository AST guard is present (${detectorPath})`),
    probeParse(envelope),
    probeScanned(score.scanned),
    probe(score.countsKnown, `the AST guard reported per-rule counts (${score.byRuleDetail})`),
    probeDrift(score)
  ]);

  const artifact = row.sourceFiles[1] ?? 'src/services/final-review/final-review-service.ts';
  if (result.ok) return pass(ctx, artifact);
  return fail(ctx, artifact, {
    before: `silent-catch violation counts stay at or below ${JSON.stringify(CEILING)}`,
    after: result.detail,
    reason:
      'J03 invariant broken: a silent-catch or fake-green pattern was reintroduced under src/**'
  });
}
