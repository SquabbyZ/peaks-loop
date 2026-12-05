// tests/unit/prd/handoff-gate-evidence-versioned.test.ts
//
// F31 (rid 2026-12-05-governance-batch-2): `peaks prd handoff init --version 2`
// writes `handoff-<rid>-v2.md`, so the capsule's OWN `gateEvidence.prdHandoff`
// must name that file — the table's row names the bare v1 path the versioned
// writer never touches. Omitted / `--version 1` keeps the bare path, byte for
// byte, and the other four keys never move.
//
// Dimensions: render (the derived map), behavior (v1/v2 through the service),
// integration (the real CLI writing a real file), a11y (the declaration a
// reader of Gate C can verify).

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import type { ProgramIO } from '../../../src/cli/cli-helpers.js';
import { registerPrdCommands } from '../../../src/cli/commands/prd-commands.js';
import { createRequestArtifact } from '../../../src/services/artifacts/request-artifact-service.js';
import {
  deriveGateEvidence,
  deriveGateEvidenceForRequest
} from '../../../src/services/prd/gate-evidence-derivation.js';
import { readHandoffGateEvidence } from '../../../src/services/prd/handoff-gate-evidence.js';
import { handoffVersionedRelativePath } from '../../../src/services/prd/handoff-path-resolution.js';
import { handoffRelativePath, verifyHandoff } from '../../../src/services/prd/handoff-service.js';

declareDimensions('tests/unit/prd/handoff-gate-evidence-versioned.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const SESSION_ID = '2026-12-05-session-f31';
const REQUEST_ID = '2026-12-05-governance-batch-2';
const BODY = '# Body\n\nF31 versioned handoff probe.\n';
const OTHER_KEYS = ['codeReview', 'perfBaseline', 'projectScan', 'securityReview'] as const;

let roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeTempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-f31-'));
  roots.push(root);
  return root;
}

async function seedFeatureArtifact(root: string): Promise<void> {
  mkdirSync(join(root, '.peaks', '_runtime', SESSION_ID), { recursive: true });
  await createRequestArtifact({
    projectRoot: root,
    role: 'prd',
    requestId: REQUEST_ID,
    sessionId: SESSION_ID,
    requestType: 'feature',
    apply: true
  });
}

function makeIo(): ProgramIO {
  return { stdout: () => {}, stderr: () => {} };
}

/** Run the real `peaks prd handoff init` with the given extra argv. */
async function runInit(root: string, extra: readonly string[] = []): Promise<void> {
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
    ...extra,
    '--apply',
    '--json'
  ]);
}

function capsulePath(root: string, versioned: boolean): string {
  return join(
    root,
    versioned
      ? handoffVersionedRelativePath(SESSION_ID, REQUEST_ID, 2)
      : handoffRelativePath(SESSION_ID, REQUEST_ID)
  );
}

describe('(render) the derived map names the file the versioned writer produces', () => {
  it('when the handoff is v2, should declare the -v2.md path and leave the other keys alone', () => {
    // given: a feature slice's v1 and v2 derivations
    // when: the v2 map is compared with the v1 one
    // then: only prdHandoff moved, and it names handoff-<rid>-v2.md
    const v1 = deriveGateEvidence({
      sessionId: SESSION_ID,
      requestId: REQUEST_ID,
      requestType: 'feature'
    });
    const v2 = deriveGateEvidence({
      sessionId: SESSION_ID,
      requestId: REQUEST_ID,
      requestType: 'feature',
      handoffVersion: 2
    });

    expect(v2.prdHandoff).toBe(handoffVersionedRelativePath(SESSION_ID, REQUEST_ID, 2));
    expect(v2.prdHandoff?.endsWith('-v2.md')).toBe(true);
    for (const key of OTHER_KEYS) expect(v2[key]).toBe(v1[key]);
  });

  it('when the version is omitted or 1, should keep the bare v1 declaration', () => {
    // given: the same feature slice without a version
    // when: the map is derived
    // then: prdHandoff is the bare handoff-<rid>.md, exactly as before
    for (const handoffVersion of [undefined, 1]) {
      const evidence = deriveGateEvidence({
        sessionId: SESSION_ID,
        requestId: REQUEST_ID,
        requestType: 'feature',
        ...(handoffVersion === undefined ? {} : { handoffVersion })
      });
      expect(evidence.prdHandoff).toBe(handoffRelativePath(SESSION_ID, REQUEST_ID));
    }
  });
});

describe('(behavior) the request-level derivation forwards the version', () => {
  it('when the artifact exists, should derive the v2 path only when asked', async () => {
    // given: a real PRD artifact for a feature request
    // when: derivation runs with and without a v2 version
    // then: only the v2 call names the versioned file
    const root = makeTempRoot();
    await seedFeatureArtifact(root);

    const v1 = await deriveGateEvidenceForRequest({
      projectRoot: root,
      sessionId: SESSION_ID,
      requestId: REQUEST_ID
    });
    const v2 = await deriveGateEvidenceForRequest({
      projectRoot: root,
      sessionId: SESSION_ID,
      requestId: REQUEST_ID,
      handoffVersion: 2
    });

    expect(v1?.prdHandoff).toBe(handoffRelativePath(SESSION_ID, REQUEST_ID));
    expect(v2?.prdHandoff).toBe(handoffVersionedRelativePath(SESSION_ID, REQUEST_ID, 2));
  });
});

describe('(integration) the real CLI writes a self-consistent v2 capsule', () => {
  it('when --version 2 --apply runs, should write a verifiable v2 file that declares itself', async () => {
    // given: a feature artifact and an empty v2 slot
    // when: the handoff is written at version 2
    // then: the v2 file exists, verifies, and its gateEvidence names itself
    const root = makeTempRoot();
    await seedFeatureArtifact(root);
    const v2Path = capsulePath(root, true);
    expect(existsSync(v2Path)).toBe(false);

    await runInit(root, ['--version', '2']);

    expect(existsSync(v2Path)).toBe(true);
    expect(await verifyHandoff(v2Path)).toMatchObject({ ok: true });
    const read = await readHandoffGateEvidence(v2Path);
    expect(read.status).toBe('ok');
    expect(read.status === 'ok' ? read.evidence.prdHandoff : null).toBe(
      handoffVersionedRelativePath(SESSION_ID, REQUEST_ID, 2)
    );
  });

  it('when --version 1 and the omitted form run, should write the same bare v1 capsule', async () => {
    // given: a feature artifact and the two v1 spellings
    // when: each writes the bare capsule
    // then: after the timestamp line they are identical, and neither names -v1
    const root = makeTempRoot();
    await seedFeatureArtifact(root);
    const v1Path = capsulePath(root, false);
    const writtenAt = /^writtenAt:.*$/m;

    await runInit(root, ['--version', '1']);
    const explicit = readFileSync(v1Path, 'utf8');
    await runInit(root);
    const omitted = readFileSync(v1Path, 'utf8');

    expect(explicit.replace(writtenAt, 'writtenAt: <normalized>')).toBe(
      omitted.replace(writtenAt, 'writtenAt: <normalized>')
    );
    expect(omitted).not.toContain('-v1.md');
    const read = await readHandoffGateEvidence(v1Path);
    expect(read.status === 'ok' ? read.evidence.prdHandoff : null).toBe(
      handoffRelativePath(SESSION_ID, REQUEST_ID)
    );
  });
});

describe('(a11y) the v2 declaration is one Gate C can verify', () => {
  it('when the v2 capsule declares itself, should the declared path exist on disk', async () => {
    // given: a written v2 capsule
    // when: its declared prdHandoff is resolved against the project root
    // then: the path the reader gets is exactly the file that was written
    const root = makeTempRoot();
    await seedFeatureArtifact(root);
    await runInit(root, ['--version', '2']);

    const read = await readHandoffGateEvidence(capsulePath(root, true));
    const declared = read.status === 'ok' ? read.evidence.prdHandoff : undefined;

    expect(declared).toBeDefined();
    expect(existsSync(join(root, declared as string))).toBe(true);
  });
});
