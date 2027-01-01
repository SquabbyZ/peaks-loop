/**
 * peaks evidence generate — mechanical per-slice evidence artifact writer.
 *
 * Port of the reference Python prototype
 * ~11 evidence artifacts required by the rd:qa-handoff / qa:verdict-issued
 * gates plus the verify-pipeline, so the orchestrator no longer hand-writes
 * them per mechanical file-split (or similar) slice.
 *
 * The content markers emitted here are the exact strings the CLI gates
 * mechanically check — see `src/services/artifacts/artifact-prerequisites.ts`
 * (mustContain / mustContainAny / headingMustContain — the authoritative
 * table). `peaks workflow verify-pipeline` reads that same table for both the
 * evidence paths it probes and the markers it enforces
 * (`src/services/workflow/pipeline-verify-gate-support.ts#contractEvidencePaths`).
 * Do NOT reword the marker lines.
 *
 * This paragraph used to send editors to `src/services/workflow/artifact-paths.ts`
 * as the checker of "suffixed security/performance findings". That is no longer
 * true: the `security-findings-<rid>.md` / `performance-findings-<rid>.md` gates
 * `qa:verdict-issued` table names those paths; security and perf evidence is
 * resolved on the RD side at `audit/security-<rid>.md` / `audit/perf-<rid>.md`),
 * and `artifact-paths.ts` has had zero code consumers since. It is not a marker
 * authority, so it is not a pointer worth keeping.
 *
 * Karpathy §2 (Simplicity First): a single generator function + a handful of
 * pure body builders. No speculative options, no validation beyond what the
 * reference prototype performs.
 */
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deriveGateEvidenceForRequest } from '../prd/gate-evidence-derivation.js';
import { getSessionDir } from '../session/getSessionDir.js';
import { REQUEST_ID_PATTERN } from '../artifacts/request-artifact-service.js';
import { isUnsafePathInput } from '../../shared/path-safety.js';
import { requestIdFromFileName, slugifyDescription } from '../../shared/incrementing-number.js';
import { renderJudgedSection } from '../audit-independent/judged-declaration-build.js';
import {
  buildCodeReview,
  buildKarpathyReview,
  buildPerfAudit,
  buildPerformanceFindings,
  buildQaRequest,
  buildSecurityFindings,
  buildSecurityReview,
  buildTechDoc,
  buildTestCases,
  buildTestReport
} from './evidence-body-builders.js';
import { buildHandoff } from './evidence-generator-handoff.js';

export { parseFiles, parseLineCounts } from './evidence-generator-handoff.js';

export type EvidenceGenerateOptions = {
  projectRoot: string;
  rid: string;
  title: string;
  files: string[];
  lineCounts: Record<string, string>;
  sessionId: string;
};

export type EvidenceGenerateResult = {
  rid: string;
  sessionId: string;
  sessionRoot: string;
  handoffPath: string;
  handoffHash: string;
  writtenFiles: string[];
  createdDirectories: string[];
};

/** Find the QA request file whose carried id is `rid`, else the default. */
async function resolveQaRequestPath(qaDir: string, rid: string): Promise<string> {
  try {
    const entries = await readdir(join(qaDir, 'requests'));
    // The operand is the SLUG, as it is at the two `request-artifact-service.ts`
    // sites: the writer lowercases the rid into the filename, so comparing a
    // carried id against the raw rid answers a different question about the same
    // file and misses it whenever the rid carries a capital.
    const match = entries.find((name) => requestIdFromFileName(name) === slugifyDescription(rid));
    if (match !== undefined) return join(qaDir, 'requests', match);
  } catch (error: unknown) {
    void error; // directory missing — fall through to the default numbered name
  }
  return join(qaDir, 'requests', `001-${slugifyDescription(rid)}.md`);
}

interface EvidenceDirs {
  sessionRoot: string;
  rdDir: string;
  qaDir: string;
  prdDir: string;
  auditDir: string;
  createdDirectories: string[];
}

/** Create every per-session evidence directory and report which were made. */
async function ensureEvidenceDirectories(
  projectRoot: string,
  sessionId: string
): Promise<EvidenceDirs> {
  const sessionRoot = getSessionDir(projectRoot, sessionId);
  const rdDir = join(sessionRoot, 'rd');
  const qaDir = join(sessionRoot, 'qa');
  const prdDir = join(sessionRoot, 'prd');
  const auditDir = join(sessionRoot, 'audit');

  const createdDirectories: string[] = [];
  for (const dir of [
    rdDir,
    join(qaDir, 'test-cases'),
    join(qaDir, 'test-reports'),
    join(qaDir, 'requests'),
    prdDir,
    auditDir
  ]) {
    await mkdir(dir, { recursive: true });
    createdDirectories.push(dir);
  }
  return { sessionRoot, rdDir, qaDir, prdDir, auditDir, createdDirectories };
}

type EvidenceWritesInput = {
  dirs: EvidenceDirs;
  rid: string;
  title: string;
  files: string[];
  lineCounts: Record<string, string>;
  sessionId: string;
  qaRequestPath: string;
  handoffContent: string;
  judgedSection: string;
};

/** The request-id-suffixed artifact path → content pairs, in write order. */
function buildEvidenceWrites(input: EvidenceWritesInput): Array<[string, string]> {
  const {
    dirs,
    rid,
    title,
    files,
    lineCounts,
    sessionId,
    qaRequestPath,
    handoffContent,
    judgedSection
  } = input;
  const { rdDir, qaDir, prdDir, auditDir } = dirs;

  // Four of these twelve paths carry the rid because the `rd:qa-handoff` gate
  // requires `<rid>` in them: every slice in a session shares `rd/` and
  // `audit/`, so writing the ridless name silently destroyed the previous
  // slice's evidence on 2026-09-13 while the gate stayed green (slice
  return [
    [join(rdDir, `code-review-${rid}.md`), buildCodeReview(rid, title, files, lineCounts)],
    [join(auditDir, `security-${rid}.md`), buildSecurityReview(rid) + judgedSection],
    // ...but the `config` type is the one whose `rd:qa-handoff` row is
    // `SECURITY_REVIEW`, and this generator is request-type-agnostic (no
    // `--request-type`). So both this write (`AUDIT_SECURITY`) and the scoped
    // one below are emitted, or a `config` slice fails its own gate while the
    // generator reports success (measured then as `missing:
    // ['rd/security-review.md']` with the real generator and the real gate).
    // The rid is now in that name too: the ridless one was overwritten by the
    // second config slice in a session, and the prereq pins no body, so the
    // first slice's review vanished without a single check reporting it.
    [join(rdDir, `security-review-${rid}.md`), buildSecurityReview(rid)],
    [join(rdDir, `karpathy-review-${rid}.md`), buildKarpathyReview(rid, lineCounts)],
    // `rd/tech-doc.md` stays ridless on purpose: the TECH_DOC prereq was
    // sibling that anything reads.
    [join(rdDir, 'tech-doc.md'), buildTechDoc(rid, title, files, lineCounts)],
    [join(auditDir, `perf-${rid}.md`), buildPerfAudit(rid)],
    [join(qaDir, 'test-cases', `${rid}.md`), buildTestCases(rid)],
    [join(qaDir, 'test-reports', `${rid}.md`), buildTestReport(rid)],
    [join(qaDir, `security-findings-${rid}.md`), buildSecurityFindings(rid)],
    [join(qaDir, `performance-findings-${rid}.md`), buildPerformanceFindings(rid)],
    [qaRequestPath, buildQaRequest(rid, sessionId, files)],
    // The handoff capsule carries the rid for the same reason as the four
    // session means the second slice's capsule overwrites the first's.
    [join(prdDir, `handoff-${rid}.md`), handoffContent]
  ];
}

export async function generateEvidence(
  options: EvidenceGenerateOptions
): Promise<EvidenceGenerateResult> {
  const { projectRoot, rid, title, files, lineCounts, sessionId } = options;
  // Both values become path segments below — the rid as a filename, the sid as
  // the session directory. Guard them BEFORE the first mkdir so a rejected run
  // leaves nothing behind. `REQUEST_ID_PATTERN` is the repo's own request-id
  // gets the segment check because `--session-id` has no pinned format.
  // Measured before these lines existed: `--rid '../../../pwned'` wrote
  // `.peaks/_runtime/pwned.md`, outside the per-session evidence dir, and a
  // deeper rid wrote above the project root with the string echoed into the
  // artifact body.
  if (!REQUEST_ID_PATTERN.test(rid)) {
    throw new Error(
      `Invalid request id: ${rid} (expected letters, digits, dots, underscores, or dashes)`
    );
  }
  if (isUnsafePathInput(sessionId)) {
    throw new Error(`Invalid session id: ${sessionId} (must be a single path segment)`);
  }
  const dirs = await ensureEvidenceDirectories(projectRoot, sessionId);

  const qaRequestPath = await resolveQaRequestPath(dirs.qaDir, rid);
  const gateEvidence = await deriveGateEvidenceForRequest({
    projectRoot,
    sessionId,
    requestId: rid
  });
  const handoff = buildHandoff(rid, sessionId, { title, files, lineCounts, gateEvidence });
  // This generator has no surface of its own to declare, so it declares the
  // paths it was handed. Given none, the section is empty and the audit
  // artifact is refused by the check — declaring nothing is the case the
  // contract exists to refuse, not one to paper over here.
  const judgedSection = renderJudgedSection(projectRoot, files);

  // Four of these twelve paths carry the rid because the `rd:qa-handoff` gate
  // requires `<rid>` in them: every slice in a session shares `rd/` and
  // `audit/`, so writing the ridless name silently destroyed the previous
  // slice's evidence on 2026-09-13 while the gate stayed green (slice
  const writes = buildEvidenceWrites({
    dirs,
    rid,
    title,
    files,
    lineCounts,
    sessionId,
    qaRequestPath,
    handoffContent: handoff.content,
    judgedSection
  });

  const writtenFiles: string[] = [];
  for (const [path, content] of writes) {
    await writeFile(path, content, 'utf8');
    writtenFiles.push(path);
  }

  return {
    rid,
    sessionId,
    sessionRoot: dirs.sessionRoot,
    handoffPath: join(dirs.prdDir, `handoff-${rid}.md`),
    handoffHash: handoff.hash,
    writtenFiles,
    createdDirectories: dirs.createdDirectories
  };
}
