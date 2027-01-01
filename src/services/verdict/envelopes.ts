/**
 *
 * The 5 input envelopes feeding `aggregateVerdict()` have always been
 * heterogeneous (peaks-security-audit / peaks-perf-audit / karpathy /
 * peaks-mut / peaks-qa). v2.13.1 shipped precedence wiring without
 * touching the on-disk shapes. v2.13.2 introduced a discriminated-union
 * type projection `AnyEnvelope` and 5 pure parser functions.
 *
 * v2.13.3 dogfood bug #1: parseSecurity/Perf previously only supported
 * a JSON.parse path. The real v2.12.0 audit files at
 * `.peaks/_runtime/<sid>/audit/security.md` and `audit/perf.md` are
 * YAML frontmatter + markdown body — NOT JSON. The fix preserves
 * the JSON.parse path (back-compat for unit tests + any consumer that
 * passed JSON explicitly) and adds a markdown fallback that extracts
 * `verdict:` from the frontmatter and parses `## Findings` bullets.
 *
 * Wave 5 file-size split: the `AnyEnvelope` projection, the security /
 * perf / karpathy parsers, the adapter and the section / bullet readers
 * moved verbatim to `./envelope-parsers.js` (re-exported below so
 * `./envelopes.js` stays the public path). The finding-carrying
 * markdown helpers stay here. The parent ↔ sibling cycle is safe under
 * `module: NodeNext` + `"type": "module"` (hoisted function
 * declarations + erased types, all resolved at call time).
 */
import { type KarpathyEnvelope, type MutEnvelope, type QaEnvelope } from './verdict-aggregator.js';
import { extractSection, parseFindingBullets } from './envelope-parsers.js';

// ─── Re-exports: parsers that live in ./envelope-parsers.js ───────────

export {
  envelopesToAggregatorInput,
  parseKarpathyEnvelope,
  parsePerfEnvelope,
  parseSecurityEnvelope
} from './envelope-parsers.js';
export type { AnyEnvelope } from './envelope-parsers.js';

// ─── Karpathy violation reader (called by parseKarpathyEnvelope) ───────

const KARPATHY_GUIDELINES = [
  'think-before-coding',
  'simplicity-first',
  'surgical-changes',
  'goal-driven-execution'
] as const;

const KARPATHY_SEVERITIES = ['CRITICAL', 'HIGH', 'MED', 'LOW'] as const;

type KarpathyV = KarpathyEnvelope['violations'][number];
type MutV = MutEnvelope['violations'][number];

function parseKarpathyViolationLine(line: string): KarpathyV | null {
  const m = line.match(
    /\[(CRITICAL|HIGH|MED|LOW)\]\s+([^:\s]+):(\d+)\s+[—-]\s+(.+?)\s+\((\w[\w-]*)\)/
  );
  if (m === null) return null;
  const [, severity, file, lineNo, hint, guideline] = m;
  if (
    severity === undefined ||
    file === undefined ||
    lineNo === undefined ||
    hint === undefined ||
    guideline === undefined
  )
    return null;
  if (!(KARPATHY_SEVERITIES as ReadonlyArray<string>).includes(severity)) return null;
  if (!(KARPATHY_GUIDELINES as ReadonlyArray<string>).includes(guideline)) return null;
  return {
    guideline: guideline as KarpathyV['guideline'],
    severity: severity as KarpathyV['severity'],
    file,
    line: parseInt(lineNo, 10),
    hint: hint.trim()
  };
}

export function parseKarpathyViolations(md: string): KarpathyEnvelope['violations'] {
  const section = md.split(/^##\s+Violations\s*$/m)[1];
  if (section === undefined) return [];
  const lines = section.split('\n').filter((l) => l.trim().startsWith('- '));
  const out: KarpathyV[] = [];
  for (const line of lines) {
    const violation = parseKarpathyViolationLine(line);
    if (violation !== null) out.push(violation);
  }
  return out;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parseMutViolation(v: unknown): MutV | null {
  if (v === null || typeof v !== 'object') return null;
  const vo = v as Record<string, unknown>;
  if (typeof vo.kind !== 'string') return null;
  if (typeof vo.actual !== 'number' || typeof vo.threshold !== 'number') return null;
  return {
    kind: vo.kind as MutV['kind'],
    actual: vo.actual,
    threshold: vo.threshold
  };
}

function parseMutViolations(value: unknown): MutV[] | null {
  if (!Array.isArray(value)) return null;
  const violations: MutV[] = [];
  for (const v of value) {
    const parsed = parseMutViolation(v);
    if (parsed === null) return null;
    violations.push(parsed);
  }
  return violations;
}

/**
 * Mut envelope is JSON. Mirrors `loadMutReport`'s contract: missing
 * fields → null. The strict shape matches `MutReportJson` in
 * `services/mut/types.ts`.
 */
export function parseMutEnvelope(json: unknown): MutEnvelope | null {
  if (json === null || typeof json !== 'object') return null;
  const obj = json as Record<string, unknown>;
  if (typeof obj.passed !== 'boolean') return null;
  if (!isFiniteNumber(obj.killRate)) return null;
  if (!isFiniteNumber(obj.weakRate)) return null;
  const violations = parseMutViolations(obj.violations);
  if (violations === null) return null;
  return {
    passed: obj.passed,
    killRate: obj.killRate,
    weakRate: obj.weakRate,
    violations
  };
}

/**
 * QA test report is markdown under `qa/test-reports/<rid>.md`.
 * The verdict line is `verdict: pass | return-to-rd | blocked` and
 * optionally carries a `reportPath:` line. Anything else → null.
 */
export function parseQaEnvelope(md: string): QaEnvelope | null {
  if (typeof md !== 'string' || md.length === 0) return null;
  const verdict = matchEnum(md, /^\s*verdict\s*:\s*(pass|return-to-rd|blocked)\s*$/m) as
    'pass' | 'return-to-rd' | 'blocked' | null;
  if (verdict === null) return null;
  const reportPathMatch = md.match(/^\s*reportPath\s*:\s*(.+?)\s*$/m);
  const reportPath = reportPathMatch?.[1];
  return {
    verdict,
    ...(reportPath !== undefined ? { reportPath: reportPath.trim() } : {})
  };
}

type AuditEnvelopeGuard<T> = (v: unknown) => v is T;

/**
 * Parse a v2.12.0 audit markdown file:
 *   ---
 *   schemaVersion: 1
 *   verdict: warn
 *   violationsCount: 1
 *   ---
 *   ## Summary
 *   Test security envelope for dogfood.
 *
 *   ## Findings
 *   - HIGH: hardcoded password in src/auth.ts:42
 *
 *   ## Verdict
 *   verdict: warn
 *   CRITICAL: 0
 *
 * Strategy:
 *   1. Strip YAML frontmatter (`---\n...\n---\n`). The frontmatter
 *      `verdict:` line is the source of truth — the body's `## Verdict`
 *      block is corroborating.
 *   2. Pull `verdict` from frontmatter (regex, line-anchored).
 *   3. Parse `## Findings` bullets — accept 3 real v2.12.0 shapes:
 *        a. `- [SEV] dim @ file:line — hint` (rendered by renderSecurityAuditArtifact)
 *        b. `- HIGH: hint in file:line` (real dogfood fixture shape)
 *        c. `- (none)` — empty
 *   4. Build a candidate envelope and run through the strict-shape
 *      guard. Return null if the guard rejects (per the parser
 *      contract: parsers never throw).
 */
export function parseAuditMarkdown<T>(md: string, guard: AuditEnvelopeGuard<T>): T | null {
  const frontmatterMatch = md.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  // The v2.12.0 audit artifact contract is YAML frontmatter + body.
  // The CLI also writes a body-only variant (no frontmatter) when the
  // test fixture author writes `## Verdict\nverdict: warn` directly.
  // We accept both: frontmatter takes precedence; the body fallback
  // scans `## Verdict` and its `verdict:` line.
  let verdict: 'pass' | 'warn' | 'block' | null = null;
  let body = md;
  if (frontmatterMatch !== null) {
    const [, frontmatterRaw = '', frontmatterBody = ''] = frontmatterMatch;
    body = frontmatterBody;
    const fm = frontmatterRaw.match(/^\s*verdict\s*:\s*(pass|warn|block)\s*$/m);
    if (fm !== null) verdict = fm[1] as 'pass' | 'warn' | 'block';
  }
  if (verdict === null) {
    // Body fallback — pull `verdict:` from the `## Verdict` block (or
    // the first line-anchored hit, whichever comes first).
    const verdictSection = body.split(/^##\s+Verdict\s*$/m)[1] ?? body;
    const vm = verdictSection.match(/^\s*verdict\s*:\s*(pass|warn|block)\s*$/m);
    if (vm !== null) verdict = vm[1] as 'pass' | 'warn' | 'block';
  }
  if (verdict === null) return null;

  const summary = extractSection(body, 'Summary') ?? '';
  const violations = parseFindingBullets(body);

  const candidate = {
    verdict,
    violations,
    summary
  };

  return guard(candidate) ? candidate : null;
}

type BulletSeverity = 'CRITICAL' | 'HIGH' | 'MED' | 'LOW';

type ParsedFindingBullet = {
  dimension: string;
  severity: BulletSeverity;
  file: string;
  line: number;
  hint: string;
};

function parseShapeABullet(line: string): ParsedFindingBullet | null {
  // Shape A (rendered by renderSecurityAuditArtifact): `- [SEV] dim @ file:line — hint`
  const a = line.match(
    /^\s*-\s*\[(CRITICAL|HIGH|MED|LOW)\]\s+(\S+)\s+@\s+([^:\s]+):(\d+)\s+[—-]\s+(.+)$/
  );
  if (a === null) return null;
  const [, severity, dimension, file, lineNo, hint] = a;
  if (
    severity === undefined ||
    dimension === undefined ||
    file === undefined ||
    lineNo === undefined ||
    hint === undefined
  )
    return null;
  return {
    severity: severity as BulletSeverity,
    dimension,
    file,
    line: parseInt(lineNo, 10),
    hint: hint.trim()
  };
}

function parseShapeBBullet(line: string): ParsedFindingBullet | null {
  // Shape B (real dogfood fixture): `- SEVERITY: hint in file:line`
  const b = line.match(/^\s*-\s*(CRITICAL|HIGH|MED|LOW)\s*:\s+(.+?)\s+in\s+([^:\s]+):(\d+)\s*$/);
  if (b === null) return null;
  const [, severity, hint, file, lineNo] = b;
  if (severity === undefined || hint === undefined || file === undefined || lineNo === undefined)
    return null;
  return {
    severity: severity as BulletSeverity,
    // dogfood fixtures omit dimension — fall back to severity. The
    // aggregator does not surface the dimension string in its output
    // (it uses `(security-audit|perf-audit)` as the source), so a
    // generic fallback is sufficient for the legacy real-file path.
    dimension: severity.toLowerCase(),
    file,
    line: parseInt(lineNo, 10),
    hint: hint.trim()
  };
}

/** Parse a single finding bullet. Returns null on malformed input. */
export function parseFindingBullet(line: string): {
  dimension: string;
  severity: 'CRITICAL' | 'HIGH' | 'MED' | 'LOW';
  file: string;
  line: number;
  hint: string;
} | null {
  const shapeA = parseShapeABullet(line);
  if (shapeA !== null) return shapeA;
  const shapeB = parseShapeBBullet(line);
  if (shapeB !== null) return shapeB;
  // Shape C (real dogfood fixture, no dimension): `- HIGH: hardcoded password in src/auth.ts:42`
  // — same regex as Shape B; kept as a separate branch only for the
  // future dimension-extraction contract. Already covered above.
  return null;
}

export function matchEnum(md: string, regex: RegExp): string | null {
  const m = md.match(regex);
  return m?.[1] ?? null;
}
