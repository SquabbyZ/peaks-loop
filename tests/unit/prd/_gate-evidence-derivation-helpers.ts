// tests/unit/prd/_gate-evidence-derivation-helpers.ts
//
// Shared fixtures and seams for `gate-evidence-derivation.test.ts`.
//
// Hoisted VERBATIM out of that file when it crossed the 500-line raw cap for
// the root `tests/` tree. This is a helper module (leading underscore, NOT
// `*.test.ts`), so the unit vitest config (`tests/unit/**/*.test.ts`) never
// collects it on its own. Every constant, fixture builder and gate-runner below
// is the original code moved with only an `export ` prefix added; no assertion
// moved here, and the cases stay in the collected file in the same order with
// every expected value unchanged.
//
// ---- Original file header, preserved here with the fixtures it explains ----
//
// Slice B2 (merged with the B1 repair), rid `rid-b2-gate-evidence-wiring`.
//
// F1 of `rid-b1-qa` was premise-level: after B1, all THREE frontmatter
// producers still passed nothing, so no capsule on disk carried
// `gateEvidence`. Every case below is about the DERIVATION and the WIRING that
// closes it — the success criterion is a capsule on disk, produced through the
// real CLI, that carries the field (see the `(integration)` block: it drives
// `prd handoff init` itself, not `initHandoff`).
//
// The other half is GATE C: the declaration must be TRUE. The table owns "which
// artifacts this type must produce"; `checkPrerequisites` now also owns "the
// capsule may not claim evidence it does not have".
//
// Dimensions: all four. `render` = the derived map's shape per request type;
// `behavior` = the unresolvable-type fallback; `integration` = the three real
// producers + the real gate; `a11y` = the failure names the offending key.

import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';

import type { ProgramIO } from '../../../src/cli/cli-helpers.js';
import { registerPrdCommands } from '../../../src/cli/commands/prd-commands.js';
import {
  checkPrerequisites,
  type RequestType
} from '../../../src/services/artifacts/artifact-prerequisites.js';
import { createRequestArtifact } from '../../../src/services/artifacts/request-artifact-service.js';
import {
  handoffRelativePath,
  initHandoff,
  writeHandoff
} from '../../../src/services/prd/handoff-service.js';
import { type GateEvidence } from '../../../src/services/prd/handoff-types.js';

export const SESSION_ID = '2026-09-17-session-b2';
export const REQUEST_ID = 'rid-b2-gate-evidence-wiring';
export const BODY = '# Body\n\nB2 derivation probe.\n';

export const tempRoots: string[] = [];

/** Drain every temp root a case created. Called from the test file's afterEach. */
export function makeTempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'peaks-b2-derive-'));
  tempRoots.push(dir);
  return dir;
}

/** The rid-scoped capsule path under a temp project root. */
export function capsulePathOf(root: string): string {
  return join(root, handoffRelativePath(SESSION_ID, REQUEST_ID));
}

/** Lay down a real PRD request artifact through the real service. */
export async function seedPrdArtifact(
  root: string,
  requestType: 'feature' | 'bugfix' | 'refactor' | 'docs' | 'config' | 'chore'
): Promise<void> {
  // `createRequestArtifact` refuses a date-prefixed session id whose dir does
  // not exist yet (F21), so the session home comes first — exactly as
  // `peaks workspace init` would leave it.
  mkdirSync(join(root, '.peaks', '_runtime', SESSION_ID), { recursive: true });
  await createRequestArtifact({
    projectRoot: root,
    role: 'prd',
    requestId: REQUEST_ID,
    sessionId: SESSION_ID,
    requestType,
    apply: true
  });
}

function makeIo(): ProgramIO {
  return { stdout: () => {}, stderr: () => {} };
}

/** Run the REAL `peaks prd handoff init` command against `root`. */
export async function runHandoffInitCli(root: string): Promise<void> {
  const program = new Command();
  program.exitOverride();
  registerPrdCommands(program, makeIo());
  await program.parseAsync([
    'node',
    'peaks',
    'prd',
    'handoff',
    'init',
    '--rid',
    REQUEST_ID,
    '--sid',
    SESSION_ID,
    '--body',
    BODY,
    '--project',
    root,
    '--apply',
    '--json'
  ]);
}

/**
 * The key set each request type must declare — SPELLED OUT, one literal row per
 * type.
 *
 * Deliberately NOT generated from `GATE_EVIDENCE_KEYS`: an expectation derived
 * from the constant under test cannot notice that constant being wrong, because
 * both sides move together (F4 of `rid-b2-qa`). It is also the pin that was
 * missing when the `config` row was documented as three keys while the code
 * produced two — eighteen green tests went by without touching `prdHandoff`
 * (QA's AC-2 finding). The `config` row is TWO keys because
 * `CONFIG_TABLE['rd:qa-handoff']` is `[SECURITY_REVIEW]` alone.
 */
export const EXPECTED_KEYS_BY_TYPE: ReadonlyArray<{
  readonly type: RequestType;
  readonly keys: readonly string[];
}> = [
  {
    type: 'feature',
    keys: ['projectScan', 'prdHandoff', 'codeReview', 'securityReview', 'perfBaseline']
  },
  {
    type: 'bugfix',
    keys: ['projectScan', 'prdHandoff', 'codeReview', 'securityReview', 'perfBaseline']
  },
  {
    type: 'refactor',
    keys: ['projectScan', 'prdHandoff', 'codeReview', 'securityReview', 'perfBaseline']
  },
  { type: 'config', keys: ['projectScan', 'securityReview'] },
  { type: 'docs', keys: [] },
  { type: 'chore', keys: [] }
];

/** Write a capsule that declares `evidence`, through the real writer. */
export async function writeCapsule(root: string, evidence: GateEvidence): Promise<void> {
  const handoff = initHandoff({
    requestId: REQUEST_ID,
    sessionId: SESSION_ID,
    body: BODY,
    writtenAt: '2026-09-17T00:00:00.000Z',
    goals: [],
    acceptanceCriteria: [],
    preservedBehavior: [],
    gateEvidence: evidence
  });
  await writeHandoff(handoff, root);
}

/** The `gateEvidence.*` rows from a real gate run, for the GATE C cases. */
export async function gateRows(root: string, requestType: 'feature' | 'docs') {
  const result = await checkPrerequisites({
    projectRoot: root,
    sessionId: SESSION_ID,
    role: 'rd',
    newState: 'qa-handoff',
    requestId: REQUEST_ID,
    requestType
  });
  return result.missing.filter((row) => row.path.startsWith('gateEvidence'));
}

/** The `gateEvidence.*` rows from a real gate run, for the a11y cases. */
export async function checkpointRows(root: string) {
  const result = await checkPrerequisites({
    projectRoot: root,
    sessionId: SESSION_ID,
    role: 'rd',
    newState: 'qa-handoff',
    requestId: REQUEST_ID,
    requestType: 'feature'
  });
  return result.missing.filter((row) => row.path.startsWith('gateEvidence'));
}
