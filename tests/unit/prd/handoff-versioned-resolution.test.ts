// tests/unit/prd/handoff-versioned-resolution.test.ts
//
// F36 (rid 2026-12-06-governance-batch-3): Gate C follows a VERSIONED handoff.
// `resolveHandoffPath` previously composed only the bare `handoff-<rid>.md`
// (and the session-level fallback), so a slice whose capsule existed only as
// `handoff-<rid>-v2.md` was read as having no capsule, and a v1+v2 tree always
// read the stale v1. Resolution now reads the highest versioned file first and
// falls back to the bare v1 unchanged.
//
// The three states at the centre of the acceptance criteria — v2-only,
// v1-only, v1+v2 — are each driven through the REAL Gate C entry point
// (`checkDeclaredGateEvidence`) over a real temp tree, with the differential
// declaration (v1 bad / v2 good) proving WHICH file was read. Names that are
// not this rid's canonical version — zero, leading zero, an unsafe integer,
// another rid, a non-md suffix — are ignored rather than trusted.
//
// Dimensions: behavior (resolution + Gate C outcomes), render (the resolved
// absolute path), integration (real temp tree, real writer, real reader),
// a11y (unsafe names are ignored, not read).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { checkDeclaredGateEvidence } from '../../../src/services/prd/gate-evidence-derivation.js';
import {
  handoffRelativePath,
  handoffVersionedRelativePath,
  resolveHandoffPath
} from '../../../src/services/prd/handoff-path-resolution.js';
import { initHandoff, writeHandoff } from '../../../src/services/prd/handoff-service.js';
import type { GateEvidence } from '../../../src/services/prd/handoff-types.js';

declareDimensions('tests/unit/prd/handoff-versioned-resolution.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const SESSION_ID = '2026-12-06-session-f36';
const RID = '2026-12-06-governance-batch-3';
const OTHER_RID = '2026-12-06-other-slice';

let roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-f36-'));
  roots.push(root);
  return root;
}

function prdDir(root: string): string {
  return join(root, '.peaks', '_runtime', SESSION_ID, 'prd');
}

/** Write a capsule through the real writer. `gateEvidence` is what Gate C
 *  reads back, so a differential declaration can prove which file resolved. */
async function writeCapsule(
  root: string,
  requestId: string,
  relativePath: string,
  gateEvidence: GateEvidence
): Promise<string> {
  const handoff = initHandoff({
    requestId,
    sessionId: SESSION_ID,
    body: `# PRD handoff — ${requestId}\n\nResolved by F36.\n`,
    writtenAt: '2026-12-06T00:00:00.000Z',
    goals: [],
    acceptanceCriteria: [],
    preservedBehavior: [],
    handoffPath: relativePath,
    gateEvidence
  });
  const written = await writeHandoff(handoff, root);
  return written.path;
}

/** A declaration naming a path that does NOT exist — Gate C reads it and
 *  refuses. Used as the v1 marker: if this value is the one read, the check
 *  fails, so a passing check proves the OTHER capsule was resolved. */
const MISSING_DECLARATION: GateEvidence = {
  codeReview: '.peaks/_runtime/2026-12-06-session-f36/rd/definitely-absent.md'
};

/** A declaration whose one named path is the capsule itself, which exists. */
function selfDeclaration(relativePath: string): GateEvidence {
  return { prdHandoff: relativePath };
}

async function check(root: string) {
  return checkDeclaredGateEvidence({
    projectRoot: root,
    sessionId: SESSION_ID,
    requestId: RID
  });
}

describe('(behavior) v2-only, v1-only and v1+v2', () => {
  it('should read the highest versioned capsule when only v2 exists', async () => {
    // given: a v2 capsule and no bare v1 file
    // when: Gate C runs
    // then: it reads v2 and its declaration is satisfied
    const root = makeRoot();
    const v2 = handoffVersionedRelativePath(SESSION_ID, RID, 2);
    await writeCapsule(root, RID, v2, selfDeclaration(v2));

    const result = await check(root);

    expect(result.ok).toBe(true);
    expect(result.missing).toEqual([]);
  });

  it('should keep the bare v1 path and its behavior unchanged', async () => {
    // given: only the bare v1 capsule
    // when: Gate C runs
    // then: v1 resolves, exactly as before versioning existed
    const root = makeRoot();
    const v1 = handoffRelativePath(SESSION_ID, RID);
    await writeCapsule(root, RID, v1, selfDeclaration(v1));

    const result = await check(root);
    const resolved = resolveHandoffPath({
      projectRoot: root,
      sessionId: SESSION_ID,
      requestId: RID
    });

    expect(result.ok).toBe(true);
    expect(resolved).toBe(join(root, v1));
  });

  it('should prefer v2 over a v1 that would fail its declaration', async () => {
    // given: v1 declares a missing file, v2 declares itself
    // when: Gate C runs
    // then: it reads v2 (a v1 read would fail the check)
    const root = makeRoot();
    const v1 = handoffRelativePath(SESSION_ID, RID);
    const v2 = handoffVersionedRelativePath(SESSION_ID, RID, 2);
    await writeCapsule(root, RID, v1, MISSING_DECLARATION);
    await writeCapsule(root, RID, v2, selfDeclaration(v2));

    const result = await check(root);

    expect(result.ok).toBe(true);
    expect(result.missing).toEqual([]);
  });

  it('should pick the highest version when several versioned capsules exist', async () => {
    // given: v2 and v3 both exist
    // when: the path resolves
    // then: v3 wins, because it is the highest canonical version
    const root = makeRoot();
    const v2 = handoffVersionedRelativePath(SESSION_ID, RID, 2);
    const v3 = handoffVersionedRelativePath(SESSION_ID, RID, 3);
    await writeCapsule(root, RID, v2, selfDeclaration(v2));
    await writeCapsule(root, RID, v3, selfDeclaration(v3));

    expect(resolveHandoffPath({ projectRoot: root, sessionId: SESSION_ID, requestId: RID })).toBe(
      join(root, v3)
    );
  });
});

describe('(render) the resolved path is an absolute file under prd/', () => {
  it('should return the versioned file the writer wrote', async () => {
    // given: a v2 capsule on disk
    // when: the resolver runs
    // then: the absolute path is the v2 file, not a bare sibling
    const root = makeRoot();
    const v2 = handoffVersionedRelativePath(SESSION_ID, RID, 2);
    const written = await writeCapsule(root, RID, v2, selfDeclaration(v2));

    const resolved = resolveHandoffPath({
      projectRoot: root,
      sessionId: SESSION_ID,
      requestId: RID
    });

    expect(resolved).toBe(written);
    expect(resolved?.startsWith(prdDir(root))).toBe(true);
  });
});

describe('(integration) the real reader sees the real writer’s versioned bytes', () => {
  it('should verify the declaration the v2 writer emitted', async () => {
    // given: a v2 capsule written through initHandoff + writeHandoff
    // when: Gate C resolves and reads it
    // then: the self-declared prdHandoff path exists and is accepted
    const root = makeRoot();
    const v2 = handoffVersionedRelativePath(SESSION_ID, RID, 2);
    await writeCapsule(root, RID, v2, selfDeclaration(v2));
    mkdirSync(prdDir(root), { recursive: true });

    const result = await check(root);

    expect(result.ok).toBe(true);
    expect(result.warnings).toEqual([]);
  });
});

describe('(a11y) non-canonical names are ignored, not read', () => {
  it('should resolve nothing when the only version-like names are invalid', async () => {
    // given: zero, leading-zero, unsafe-integer, other-rid and non-md names
    // when: resolution runs with no canonical capsule present
    // then: none is chosen and the fail-closed null is returned
    const root = makeRoot();
    mkdirSync(prdDir(root), { recursive: true });
    const dir = prdDir(root);
    for (const name of [
      `handoff-${RID}-v0.md`,
      `handoff-${RID}-v02.md`,
      `handoff-${RID}-v99999999999999999999.md`,
      `handoff-${OTHER_RID}-v9.md`,
      `handoff-${RID}-v2.md.bak`
    ]) {
      writeFileSync(join(dir, name), '# not a canonical capsule\n', 'utf8');
    }

    expect(resolveHandoffPath({ projectRoot: root, sessionId: SESSION_ID, requestId: RID })).toBe(
      null
    );
  });

  it('should ignore a traversal-shaped name even when it exists', async () => {
    // given: a file whose name carries `..` segments
    // when: resolution runs
    // then: the listing match cannot select it, so no path escapes prd/
    const root = makeRoot();
    mkdirSync(prdDir(root), { recursive: true });
    const escaped = join(prdDir(root), `handoff-${RID}-v2..md`);
    writeFileSync(escaped, '# traversal-shaped name\n', 'utf8');

    expect(resolveHandoffPath({ projectRoot: root, sessionId: SESSION_ID, requestId: RID })).toBe(
      null
    );
  });
});
