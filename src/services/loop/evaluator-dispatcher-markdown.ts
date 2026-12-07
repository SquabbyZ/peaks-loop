// src/services/loop/evaluator-dispatcher-markdown.ts
//
// Best-effort markdown → verdict-envelope fallbacks, used when the peaks CLI is
// unavailable and an on-disk audit file is the only evidence. Split out of
// `evaluator-dispatcher.ts`; the verdict regex, finding bullets and accepted
// shape are unchanged.
import type { EvaluatorVerdictEnvelope } from './evaluator-dispatcher-types.js';

type ViolationSeverity = 'CRITICAL' | 'HIGH' | 'MED' | 'LOW';

type FindingBullet = {
  severity: ViolationSeverity;
  file: string;
  line: number;
  hint: string;
};

/**
 * Best-effort markdown parse for karpathy-review.md / security.md / perf.md.
 * Mirrors the shape accepted by `parseKarpathyEnvelope` /
 * `parseSecurityEnvelope` / `parsePerfEnvelope` in `services/verdict/envelopes.ts`,
 * keeping verdict-aggregator backward-compat intact.
 */
export function parseAuditMarkdownEnvelope(
  md: string,
  kind: 'security-review' | 'perf-baseline'
): EvaluatorVerdictEnvelope | null {
  if (typeof md !== 'string' || md.length === 0) return null;
  const verdict = matchVerdict(md);
  if (verdict === null) return null;
  const violations = parseFindingBullets(md).map((b) => ({ ...b, dimension: kind }));
  return {
    kind,
    passed: verdict === 'pass',
    gateAction: verdict,
    violations,
    summary: extractSection(md, 'Summary') ?? '',
    wallSeconds: 0,
    degraded: true
  };
}

function matchVerdict(md: string): 'pass' | 'warn' | 'block' | null {
  const m = md.match(/^\s*verdict\s*:\s*(pass|warn|block)\s*$/m);
  if (m === null) return null;
  return m[1] as 'pass' | 'warn' | 'block';
}

function matchBracketBullet(line: string): FindingBullet | null {
  const a = line.match(
    /^\s*-\s*\[(CRITICAL|HIGH|MED|LOW)\]\s+(\S+)\s+@\s+([^:\s]+):(\d+)\s+[—-]\s+(.+)$/
  );
  if (a === null) return null;
  const [, severity, , file, lineNo, hint] = a;
  return {
    severity: severity as ViolationSeverity,
    file: file ?? '<unknown>',
    line: parseInt(lineNo ?? '0', 10),
    hint: (hint ?? '').trim()
  };
}

function matchColonBullet(line: string): FindingBullet | null {
  const b = line.match(/^\s*-\s*(CRITICAL|HIGH|MED|LOW)\s*:\s+(.+?)\s+in\s+([^:\s]+):(\d+)\s*$/);
  if (b === null) return null;
  const [, severity, hint, file, lineNo] = b;
  return {
    severity: severity as ViolationSeverity,
    file: file ?? '<unknown>',
    line: parseInt(lineNo ?? '0', 10),
    hint: (hint ?? '').trim()
  };
}

function parseFindingBullets(body: string): FindingBullet[] {
  const section = body.split(/^##\s+Findings\s*$/m)[1];
  if (section === undefined) return [];
  const lines = section.split('\n').filter((l) => l.trim().startsWith('- '));
  const out: FindingBullet[] = [];
  for (const line of lines) {
    const bracket = matchBracketBullet(line);
    if (bracket !== null) {
      out.push(bracket);
      continue;
    }
    const colon = matchColonBullet(line);
    if (colon !== null) {
      out.push(colon);
    }
  }
  return out;
}

function extractSection(body: string, heading: string): string | null {
  const re = new RegExp(`^##\\s+${heading}\\s*$`, 'm');
  const sectionStart = body.search(re);
  if (sectionStart === -1) return null;
  const after = body.slice(sectionStart).split('\n');
  after.shift();
  const lines: string[] = [];
  for (const line of after) {
    if (/^##\s+/.test(line)) break;
    lines.push(line);
  }
  return lines.join('\n').trim();
}
