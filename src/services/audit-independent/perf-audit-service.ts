/**
 * peaks-perf-audit service — independent performance audit skill driver.
 *
 * Slice v2.12.0 (Group A, Tier 3). Symmetric to security-audit-service.ts:
 *   - 5-state detection of the perf-audit runtime
 *   - Loading + sha256 verification of the prd/handoff.md
 *   - Loading the project-level perf-template.md
 *   - Producing the audit envelope (verdict + violations) to write
 *     to `.peaks/_runtime/<sid>/audit/perf-<rid>.md`
 *
 * The actual LLM-in-loop audit step is NOT in this service — the
 * parent LLM (peaks-perf-audit skill prompt) reads the template,
 * runs the audit, and returns a structured envelope. This service
 * is the pure I/O + validation core; the LLM is the judgement core.
 *
 * Cross-references:
 *   - PRD: `.peaks/_runtime/<sid>/prd/handoff.md` (sha256-locked, schemaVersion: 2)
 *   - Template: `.peaks/project-scan/perf-template.md`
 *   - Output: `.peaks/_runtime/<sid>/audit/perf-<rid>.md`
 *   - Schema: `.peaks/project-scan/audit-output-schema.md` (schemaVersion: 1)
 *   - Companion: `src/services/audit-independent/security-audit-service.ts`
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { resolveHandoffPath } from '../prd/handoff-service.js';
import type {
  HandoffFrontmatter,
  PerfAuditDetectResult,
  PerfAuditEnvelope,
  PerfAuditVerdict
} from './perf-audit-service-types.js';
import { renderPerfAuditArtifact, writePerfAuditArtifact } from './perf-audit-service-artifact.js';
import { detectPerfAudit } from './perf-audit-service-detect.js';

export type {
  HandoffFrontmatter,
  PerfAuditDetectResult,
  PerfAuditDetectState,
  PerfAuditEnvelope,
  PerfAuditVerdict,
  PerfAuditViolation
} from './perf-audit-service-types.js';
export { renderPerfAuditArtifact, writePerfAuditArtifact } from './perf-audit-service-artifact.js';
export { isPerfAuditEnvelope } from './perf-audit-service-validate.js';

/**
 * Read the peaks-prd handoff frontmatter + body, verify sha256 matches
 * the body. Returns null on missing file or sha256 mismatch; otherwise
 * returns the parsed frontmatter + body string.
 *
 * Defensive: we read frontmatter via a 1-line regex match, not via
 * a YAML parser. The handoff service (`src/services/prd/handoff-service.ts`)
 * is the canonical writer; we only consume its output here.
 */
export function readAndVerifyHandoff(
  handoffPath: string,
  projectRoot: string
): { frontmatter: HandoffFrontmatter; body: string } | null {
  if (!handoffPath || !isAbsolute(handoffPath)) {
    const absolutePath = resolve(projectRoot, handoffPath);
    if (!existsSync(absolutePath)) return null;
    return readAndVerifyHandoff(absolutePath, projectRoot);
  }
  if (!existsSync(handoffPath)) return null;

  let raw: string;
  try {
    raw = readFileSync(handoffPath, 'utf8');
  } catch (error: unknown) {
    // Missing or unreadable handoff: treat as absent.
    void error;
    return null;
  }

  // Frontmatter pattern: `---` line, then key: value pairs, then `---` line.
  const match = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (match === null) return null;

  const [, frontmatterRaw = '', body = ''] = match;

  const sha256Match = frontmatterRaw.match(/^sha256:\s*([a-f0-9]{64})\s*$/m);
  const schemaVersionMatch = frontmatterRaw.match(/^schemaVersion:\s*(\d+)\s*$/m);
  if (sha256Match === null || schemaVersionMatch === null) return null;

  const [, sha256Expected = ''] = sha256Match;
  const [, schemaVersionRaw = ''] = schemaVersionMatch;
  const schemaVersion = parseInt(schemaVersionRaw, 10);
  const sha256Actual = createHash('sha256').update(body, 'utf8').digest('hex');

  if (sha256Expected !== sha256Actual) return null;

  return {
    frontmatter: { sha256: sha256Expected, schemaVersion },
    body
  };
}

/**
 * Read the project-level perf-template.md. Returns the body
 * string (with frontmatter stripped) or null if the file is absent.
 * Does NOT validate the template content; the parent LLM validates
 * by reading.
 */
export function readPerfTemplate(projectRoot: string): string | null {
  const templatePath = join(projectRoot, '.peaks', 'project-scan', 'perf-template.md');
  if (!existsSync(templatePath)) return null;
  try {
    return readFileSync(templatePath, 'utf8');
  } catch (error: unknown) {
    // Missing or unreadable template: treat as absent.
    void error;
    return null;
  }
}

export { detectPerfAudit } from './perf-audit-service-detect.js';

/**
 * Convenience: run `detectPerfAudit` + `renderPerfAuditArtifact`
 * + `writePerfAuditArtifact` in one call.
 *
 * Returns `{ detect, artifactPath, violationsCount, verdict }` or
 * `{ detect, artifactPath: null, ... }` when not ready.
 */
export function runPerfAudit(input: {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly rid: string;
  readonly generatedAt: string;
  readonly dispatchError?: unknown;
  readonly envelope?: unknown;
}): {
  detect: PerfAuditDetectResult;
  artifactPath: string | null;
  violationsCount: number;
  verdict: PerfAuditVerdict | null;
} {
  const detect = detectPerfAudit({
    projectRoot: input.projectRoot,
    sessionId: input.sessionId,
    requestId: input.rid,
    ...(input.dispatchError !== undefined ? { dispatchError: input.dispatchError } : {}),
    ...(input.envelope !== undefined ? { envelope: input.envelope } : {})
  });

  if (detect.state !== 'ready' || input.envelope === undefined) {
    return { detect, artifactPath: null, violationsCount: 0, verdict: null };
  }

  // detect.state === 'ready' implies input.envelope passed isPerfAuditEnvelope.
  const env = input.envelope as PerfAuditEnvelope;

  const handoffPath = resolveHandoffPath({
    projectRoot: input.projectRoot,
    sessionId: input.sessionId,
    requestId: input.rid
  });
  const verified =
    handoffPath === null ? null : readAndVerifyHandoff(handoffPath, input.projectRoot);
  const handoffHash = verified?.frontmatter.sha256 ?? 'unknown';

  const rendered = renderPerfAuditArtifact(env, {
    rid: input.rid,
    handoffHash,
    generatedAt: input.generatedAt
  });

  const artifactPath = writePerfAuditArtifact(
    input.projectRoot,
    input.sessionId,
    input.rid,
    rendered.body
  );

  return {
    detect,
    artifactPath,
    violationsCount: rendered.violationsCount,
    verdict: rendered.verdict
  };
}
