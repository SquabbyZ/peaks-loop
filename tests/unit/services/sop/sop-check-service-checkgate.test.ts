// tests/unit/services/sop/sop-check-service-checkgate.test.ts
//
// The `checkGate` wrapper: SOP/gate lookup errors (SOP_NOT_FOUND,
// GATE_NOT_FOUND), the pass/fail/blocked result envelope, optional reason
// presence, and forwarding of allowCommands / commandTimeoutMs. The child
// process is mocked; manifests live in a temp project with PEAKS_HOME
// redirected.
//
// Dimensions covered: behavior, integration (real temp manifests),
// a11y (human-readable fail/blocked reasons and error codes).
// Omitted: render — results are structured envelopes with no formatted output.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ execFileSync: vi.fn() }));

vi.mock('node:child_process', () => ({ execFileSync: mocks.execFileSync }));

import { declareDimensions } from '../../_setup/4dim-template.js';
import { SopCheckError, checkGate } from '../../../../src/services/sop/sop-check-service.js';
import type { SopGate, SopManifest } from '../../../../src/services/sop/sop-types.js';

declareDimensions(
  'tests/unit/services/sop/sop-check-service-checkgate.test.ts',
  ['behavior', 'integration', 'a11y'],
  [
    {
      dim: 'render',
      reason: 'results are structured envelopes with no formatted output surface'
    }
  ]
);

const roots: string[] = [];
const originalPeaksHome = process.env.PEAKS_HOME;

beforeEach(() => {
  mocks.execFileSync.mockReset();
});

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
  if (originalPeaksHome === undefined) delete process.env.PEAKS_HOME;
  else process.env.PEAKS_HOME = originalPeaksHome;
});

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-sop-checkgate-'));
  roots.push(root);
  process.env.PEAKS_HOME = join(root, 'home');
  return root;
}

function writeFileAt(root: string, rel: string, content: string): string {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
  return abs;
}

function writeSop(root: string, manifest: SopManifest): void {
  writeFileAt(root, join('.peaks', 'sops', manifest.id, 'sop.json'), JSON.stringify(manifest));
}

function gateOf(check: SopGate['check'], id = 'g1'): SopGate {
  return { id, phase: 'review', check };
}

describe('a11y — checkGate lookup errors and result envelope', () => {
  it('when the SOP id does not exist, should reject with SOP_NOT_FOUND', async () => {
    // given: a temp project with no SOPs
    // when: checkGate asks for an unknown id
    // then: a SopCheckError names the missing SOP
    const root = makeProject();

    const error = await checkGate({
      projectRoot: root,
      id: 'missing-sop',
      gateId: 'g1'
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(SopCheckError);
    expect((error as SopCheckError).name).toBe('SopCheckError');
    expect((error as SopCheckError).code).toBe('SOP_NOT_FOUND');
    expect((error as SopCheckError).message).toContain('missing-sop');
  });

  it('when the gate id is absent from the SOP, should reject with GATE_NOT_FOUND', async () => {
    // given: a SOP containing one gate
    // when: checkGate asks for another gate id
    // then: a SopCheckError names the gate and SOP
    const root = makeProject();
    writeSop(root, {
      id: 'demo-sop',
      name: 'Demo',
      phases: ['review'],
      gates: [gateOf({ type: 'file-exists', path: 'README.md' })]
    });

    const error = await checkGate({
      projectRoot: root,
      id: 'demo-sop',
      gateId: 'missing-gate'
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(SopCheckError);
    expect((error as SopCheckError).code).toBe('GATE_NOT_FOUND');
    expect((error as SopCheckError).message).toContain('missing-gate');
  });

  it('when a gate passes, should return the result envelope without a reason field', async () => {
    // given: a SOP whose only gate checks for an existing file
    // when: checkGate runs with options omitted
    // then: the envelope carries ids, phase and pass with no reason key
    const root = makeProject();
    writeFileAt(root, 'README.md', '# hi');
    writeSop(root, {
      id: 'pass-sop',
      name: 'Pass',
      phases: ['review'],
      gates: [gateOf({ type: 'file-exists', path: 'README.md' }, 'exists-gate')]
    });

    const result = await checkGate({ projectRoot: root, id: 'pass-sop', gateId: 'exists-gate' });

    expect(result).toEqual({
      id: 'pass-sop',
      gateId: 'exists-gate',
      phase: 'review',
      result: 'pass'
    });
    expect(Object.prototype.hasOwnProperty.call(result, 'reason')).toBe(false);
  });

  it('when a gate fails, should include the verdict reason in the envelope', async () => {
    // given: a SOP whose gate checks a missing file
    // when: checkGate runs
    // then: the envelope carries fail and the file-does-not-exist reason
    const root = makeProject();
    writeSop(root, {
      id: 'fail-sop',
      name: 'Fail',
      phases: ['review'],
      gates: [gateOf({ type: 'file-exists', path: 'missing.md' }, 'missing-gate')]
    });

    const result = await checkGate({ projectRoot: root, id: 'fail-sop', gateId: 'missing-gate' });

    expect(result.result).toBe('fail');
    expect(result.reason).toBe('file "missing.md" does not exist');
  });

  it('when checkGate is given explicit options, should forward them to evaluation', async () => {
    // given: a SOP with a command gate and a mocked successful spawn
    // when: checkGate receives allowCommands and a custom timeout
    // then: the spawn uses that timeout and the envelope reports pass
    const root = makeProject();
    writeSop(root, {
      id: 'cmd-sop',
      name: 'Cmd',
      phases: ['review'],
      gates: [gateOf({ type: 'command', run: ['node', '-v'] }, 'cmd-gate')]
    });
    mocks.execFileSync.mockReturnValue(Buffer.from(''));

    const result = await checkGate({
      projectRoot: root,
      id: 'cmd-sop',
      gateId: 'cmd-gate',
      allowCommands: true,
      commandTimeoutMs: 777
    });

    expect(result.result).toBe('pass');
    expect(mocks.execFileSync).toHaveBeenCalledWith(
      'node',
      ['-v'],
      expect.objectContaining({ timeout: 777 })
    );
  });

  it('when checkGate receives allowCommands false, should keep the blocked reason', async () => {
    // given: a SOP with a command gate and allowCommands explicitly false
    // when: checkGate runs
    // then: the envelope carries blocked and the permission reason
    const root = makeProject();
    writeSop(root, {
      id: 'blocked-sop',
      name: 'Blocked',
      phases: ['review'],
      gates: [gateOf({ type: 'command', run: ['node', '-v'] }, 'cmd-gate')]
    });

    const result = await checkGate({
      projectRoot: root,
      id: 'blocked-sop',
      gateId: 'cmd-gate',
      allowCommands: false
    });

    expect(result.result).toBe('blocked');
    expect(result.reason).toBe('command checks require --allow-commands');
  });
});
