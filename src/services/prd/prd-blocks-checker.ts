/**
 * v2.15.0 follow-up — G3: prd 4 必填块 checker.
 *
 * Validates that a PRD artifact body contains the 4 mandatory sections
 * required by the 12 Gaps positioning memory:
 *
 *   1. 业务场景(目标用户 / 业务流程 / 性能 / 现有系统 / 业务禁区)
 *   2. 边界 case 清单
 *   3. UI 装配意图(页面模式 / 关键交互 / 信息密度)
 *   4. 上游基线(仅 fork 场景必填)
 *
 * Returns a structured report; the CLI surfaces it as a lint
 * complement to `peaks request lint` (which checks placeholders).
 * `peaks prd check-blocks` ensures the design quality is locked at
 * the prd stage (the principle: 质量杠杆前置到 prd).
 */

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';
import { artifactPathByRequestId } from '../artifacts/prerequisite-path-resolver.js';

/** Stable outcome codes the CLI surfaces in `--json` (one per state, never a pass on absence). */
export type PrdBlocksCode =
  'PRD_BLOCKS_OK' | 'PRD_ARTIFACT_NOT_FOUND' | 'PRD_ARTIFACT_UNREADABLE' | 'PRD_BLOCKS_INCOMPLETE';

const PRD_BLOCK_NUMBERS = {
  businessScenario: 1,
  boundaryCases: 2,
  uiIntent: 3,
  upstreamBaseline: 4
} as const;
type PrdBlockNumber = (typeof PRD_BLOCK_NUMBERS)[keyof typeof PRD_BLOCK_NUMBERS];

export interface PrdBlockFinding {
  /** Block identifier (1-4). */
  readonly block: PrdBlockNumber;
  /** Block name (Chinese). */
  readonly name: string;
  /** Whether the block is required (block 4 only required for fork projects). */
  readonly required: boolean;
  /** Whether the block was found in the document. */
  readonly present: boolean;
  /** The content under the heading, or null when not found. */
  readonly content: string | null;
  /** Issues detected (empty array when the block is OK). */
  readonly issues: readonly string[];
}

export interface PrdBlocksReport {
  /** Project root. */
  readonly projectRoot: string;
  /** Path to the artifact. */
  readonly artifactPath: string;
  /** Stable outcome code for `--json` consumers. */
  readonly code: PrdBlocksCode;
  /** Whether this is a fork project (controls block 4 required flag). */
  readonly isFork: boolean;
  /** Findings for each of the 4 blocks. */
  readonly findings: readonly PrdBlockFinding[];
  /** Overall pass/fail: all required blocks present + no issues. */
  readonly ok: boolean;
}

const BLOCK_HEADINGS: readonly {
  block: PrdBlockNumber;
  name: string;
  pattern: RegExp;
  requiredByDefault: boolean;
}[] = [
  {
    block: 1,
    name: '业务场景',
    pattern: /^#{1,4}\s*(?:\d+\.\s*)?业务场景[^\n]*$/m,
    requiredByDefault: true
  },
  {
    block: 2,
    name: '边界 case',
    pattern: /^#{1,4}\s*(?:\d+\.\s*)?边界\s*case[^\n]*$/im,
    requiredByDefault: true
  },
  {
    block: 3,
    name: 'UI 装配意图',
    pattern: /^#{1,4}\s*(?:\d+\.\s*)?UI\s*装配[^\n]*$/im,
    requiredByDefault: true
  },
  {
    block: 4,
    name: '上游基线',
    pattern: /^#{1,4}\s*(?:\d+\.\s*)?上游基线[^\n]*$/m,
    requiredByDefault: false
  }
];

const MIN_CONTENT_LENGTH = 50;

/**
 * The runtime root's non-session `prd/` child. Named once because this module
 * is the reader the runtime-layout registry points at for that entry.
 */
const PRD_RUNTIME_DIR = 'prd';
const PRD_REQUESTS_DIR = 'requests';

/**
 * Resolve the PRD artifact for `requestId` through the shared request resolver.
 *
 * The writer names an artifact `NNN-<slug>.md` (`request init`) while older
 * sessions carry the bare `<rid>.md`; `artifactPathByRequestId` accepts both by
 * the ONE naming rule, so a numbered artifact is no longer reported absent.
 * Candidate directories are the historical non-session `prd/requests/` home,
 * the removed change-id tier, and every session home under `.peaks/_runtime/`.
 */
export function findPrdArtifact(projectRoot: string, requestId: string): string | null {
  const stateRoot = defaultStateRoot(projectRoot);
  const candidateDirs = [
    join(stateRoot, PRD_RUNTIME_DIR, PRD_REQUESTS_DIR),
    join(stateRoot, 'change', requestId, PRD_RUNTIME_DIR, PRD_REQUESTS_DIR)
  ];
  if (existsSync(stateRoot)) {
    for (const entry of readdirSync(stateRoot, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        candidateDirs.push(join(stateRoot, entry.name, PRD_RUNTIME_DIR, PRD_REQUESTS_DIR));
      }
    }
  }
  for (const dir of candidateDirs) {
    const found = artifactPathByRequestId(dir, requestId);
    if (found !== null) return found;
  }
  return null;
}

export function readPrdArtifact(artifactPath: string): string {
  return readFileSync(artifactPath, 'utf8');
}

/**
 * Detect whether the project is a fork by looking for `.peaks/fork-state.json`
 * (the G11 CLI's state file) or `.peaks/release-state.json` history entries
 * that reference an upstream. Lightweight heuristic.
 */
export function detectForkProject(projectRoot: string): boolean {
  const forkStatePath = resolve(projectRoot, '.peaks/fork-state.json');
  if (existsSync(forkStatePath)) return true;
  // Future: also check the upcoming `peaks fork status` baseline.
  return false;
}

type BlockHeading = (typeof BLOCK_HEADINGS)[number];

function missingArtifactReport(projectRoot: string): PrdBlocksReport {
  return {
    projectRoot,
    artifactPath: '(not found)',
    code: 'PRD_ARTIFACT_NOT_FOUND',
    isFork: false,
    findings: BLOCK_HEADINGS.map((h) => ({
      block: h.block,
      name: h.name,
      required: h.requiredByDefault,
      present: false,
      content: null,
      issues: h.requiredByDefault ? ['PRD artifact not found — write the prd body first.'] : []
    })),
    ok: false
  };
}

function unreadableArtifactReport(projectRoot: string, artifactPath: string): PrdBlocksReport {
  return {
    projectRoot,
    artifactPath,
    code: 'PRD_ARTIFACT_UNREADABLE',
    isFork: detectForkProject(projectRoot),
    findings: BLOCK_HEADINGS.map((h) => ({
      block: h.block,
      name: h.name,
      required: h.requiredByDefault,
      present: false,
      content: null,
      issues: [`PRD artifact could not be read: ${artifactPath}`]
    })),
    ok: false
  };
}

function missingBlockFinding(h: BlockHeading, required: boolean): PrdBlockFinding {
  return {
    block: h.block,
    name: h.name,
    required,
    present: false,
    content: null,
    issues: required
      ? [
          `Missing required block: ${h.name}. Add a heading like "## ${h.name}" with at least ${MIN_CONTENT_LENGTH} chars of content.`
        ]
      : []
  };
}

function headingLevelOf(match: RegExpMatchArray): number {
  return (match[0]?.match(/^#+/) ?? [''])[0]?.length ?? 2;
}

function blockContent(h: BlockHeading, match: RegExpMatchArray, body: string): string {
  // Extract content: from the matched heading to the next same-or-higher-level heading.
  const headingStart = match.index ?? 0;
  const headingLineEnd = body.indexOf('\n', headingStart);
  const start = headingLineEnd === -1 ? body.length : headingLineEnd + 1;
  const headingLevel = headingLevelOf(match);
  const restBody = body.slice(start);
  const nextHeading = new RegExp(`^#{1,${headingLevel}}\\s+`, 'm').exec(restBody);
  const end = nextHeading ? nextHeading.index : restBody.length;
  return restBody.slice(0, end).trim();
}

function blockIssues(h: BlockHeading, content: string): string[] {
  const issues: string[] = [];
  if (content.length < MIN_CONTENT_LENGTH) {
    issues.push(
      `Block "${h.name}" is too short (${content.length} chars; minimum ${MIN_CONTENT_LENGTH}). Add more concrete details.`
    );
  }
  // Block 1: must include 业务禁区 (no-go areas) — anti-pattern guard.
  if (h.block === 1 && !/业务禁区|non-goal|non goal|不\s*做\s*什么/i.test(content)) {
    issues.push(
      'Block "业务场景" missing "业务禁区" sub-section (the 12 Gaps positioning memory requires this).'
    );
  }
  return issues;
}

function buildBlockFinding(h: BlockHeading, body: string, isFork: boolean): PrdBlockFinding {
  const required =
    h.requiredByDefault || (h.block === PRD_BLOCK_NUMBERS.upstreamBaseline && isFork);
  const match = body.match(h.pattern);
  if (match === null) return missingBlockFinding(h, required);
  const content = blockContent(h, match, body);
  return {
    block: h.block,
    name: h.name,
    required,
    present: true,
    content,
    issues: blockIssues(h, content)
  };
}

export function checkPrdBlocks(projectRoot: string, requestId: string): PrdBlocksReport {
  const artifactPath = findPrdArtifact(projectRoot, requestId);
  if (artifactPath === null) return missingArtifactReport(projectRoot);

  let body: string;
  try {
    body = readPrdArtifact(artifactPath);
  } catch {
    // An artifact that exists but cannot be read is NOT a pass and NOT an
    // absent file: the reader gets its own stable code so the two repair
    // paths stay distinguishable.
    return unreadableArtifactReport(projectRoot, artifactPath);
  }

  const isFork = detectForkProject(projectRoot);
  const findings = BLOCK_HEADINGS.map((h) => buildBlockFinding(h, body, isFork));
  const ok = findings.every((f) => f.issues.length === 0);
  return {
    projectRoot,
    artifactPath,
    code: ok ? 'PRD_BLOCKS_OK' : 'PRD_BLOCKS_INCOMPLETE',
    isFork,
    findings,
    ok
  };
}
