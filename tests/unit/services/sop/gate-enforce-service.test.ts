// tests/unit/services/sop/gate-enforce-service.test.ts
//
// Behaviour of the PreToolUse gate-enforcement brain: guard matching, gate
// evaluation, fail-open warnings, deny wording, one-shot bypass tokens and the
// shared bypass cap. Every test drives the real filesystem under os.tmpdir()
// with PEAKS_HOME isolated so no real ~/.peaks or repo .peaks state is read.
//
// Dimensions covered: behavior, integration.
// Omitted: render (structured decision object, no output renderer) and a11y
// (deny text is asserted as data, no terminal/UI accessibility surface).

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withEnv } from '../../_setup/io.js';
import {
  enforceBashCommand,
  GateBypassError,
  recordGateBypass
} from '../../../../src/services/sop/gate-enforce-service.js';
import type {
  SopGate,
  SopManifest,
  SopPhaseGuard
} from '../../../../src/services/sop/sop-types.js';

vi.mock('../../../../src/services/sop/sop-check-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/sop/sop-check-service.js')>();
  return {
    ...actual,
    evaluateGate: (
      projectRoot: string,
      gate: SopGate,
      options?: { allowCommands?: boolean; commandTimeoutMs?: number }
    ) => {
      if (gate.id === 'reasonless') {
        return { result: 'fail' as const };
      }
      return actual.evaluateGate(projectRoot, gate, options ?? {});
    }
  };
});

declareDimensions(
  'tests/unit/services/sop/gate-enforce-service.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'returns a structured decision object, no text or JSON renderer' },
    { dim: 'a11y', reason: 'deny strings are asserted as data with no UI/terminal surface' }
  ]
);

const roots: string[] = [];

function tempDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-gate-enforce-'));
  roots.push(root);
  return root;
}

function writeRaw(filePath: string, body: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, body, 'utf8');
}

function writeJson(filePath: string, value: unknown): void {
  writeRaw(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function writeRegistry(root: string, ids: string[]): void {
  writeJson(join(root, '.peaks', 'sops', 'registry.json'), {
    version: 1,
    sops: ids.map((id) => ({ id, path: `sops/${id}/sop.json`, gates: [] })),
    gateCount: 0
  });
}

function writeManifest(root: string, id: string, manifest: unknown): void {
  writeJson(join(root, '.peaks', 'sops', id, 'sop.json'), manifest);
}

function manifest(id: string, gates: SopGate[], guards: SopPhaseGuard[]): SopManifest {
  return { id, name: id, phases: ['publish'], gates, guards };
}

function fileGate(id: string, path: string, phase = 'publish'): SopGate {
  return { id, phase, check: { type: 'file-exists', path } };
}

function pushGuard(bash = '^git push', phase = 'publish'): SopPhaseGuard {
  return { phase, bash };
}

function tokenPath(root: string, sopId: string): string {
  return join(root, '.peaks', 'sop-state', sopId, '.gate-bypass.json');
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — guard matching, gate verdicts and fail-open warnings', () => {
  beforeEach(() => {
    withEnv('PEAKS_HOME', tempDir());
  });

  it('when a guard matches a command and guarded gates fail, should deny naming every failing gate', async () => {
    // given: a SOP guarding "git push" with one passing and two failing gates
    // when: a matching command is enforced
    // then: the decision denies with each failing gate and the bypass hint
    const root = tempDir();
    writeRaw(join(root, 'present.txt'), 'ok');
    writeRegistry(root, ['deploy-sop']);
    writeManifest(
      root,
      'deploy-sop',
      manifest(
        'deploy-sop',
        [
          fileGate('present-gate', 'present.txt'),
          fileGate('tests-passed', 'missing.txt'),
          fileGate('path-safe', '../escape.txt')
        ],
        [pushGuard()]
      )
    );
    const decision = await enforceBashCommand(root, 'git push origin main');
    expect(decision.decision).toBe('deny');
    if (decision.decision === 'deny') {
      expect(decision.reason).toContain('SOP "deploy-sop" phase "publish"');
      expect(decision.reason).toContain('tests-passed=fail (file "missing.txt" does not exist)');
      expect(decision.reason).toContain(
        'path-safe=blocked (path "../escape.txt" escapes the project root)'
      );
      expect(decision.reason).not.toContain('present-gate');
      expect(decision.reason).toContain(
        'peaks gate bypass --sop deploy-sop --phase publish --reason "<why>"'
      );
      expect(decision.matched).toEqual([
        {
          sopId: 'deploy-sop',
          phase: 'publish',
          failing: [
            {
              gateId: 'tests-passed',
              result: 'fail',
              reason: 'file "missing.txt" does not exist'
            },
            {
              gateId: 'path-safe',
              result: 'blocked',
              reason: 'path "../escape.txt" escapes the project root'
            }
          ]
        }
      ]);
    }
  });

  it('when the guarded gates pass, should allow without warnings', async () => {
    // given: a guarded SOP whose only gate passes because the file exists
    // when: the matching command is enforced
    // then: the decision is a bare allow with no warnings field
    const root = tempDir();
    writeRaw(join(root, 'ready.txt'), 'ready');
    writeRegistry(root, ['deploy-sop']);
    writeManifest(
      root,
      'deploy-sop',
      manifest('deploy-sop', [fileGate('ready', 'ready.txt')], [pushGuard()])
    );
    const decision = await enforceBashCommand(root, 'git push');
    expect(decision).toEqual({ decision: 'allow' });
  });

  it('when the command does not match any guard regex, should allow without evaluating gates', async () => {
    // given: a failing guarded gate but a command that cannot match its regex
    // when: a plain echo command is enforced
    // then: the decision is allow
    const root = tempDir();
    writeRegistry(root, ['deploy-sop']);
    writeManifest(
      root,
      'deploy-sop',
      manifest('deploy-sop', [fileGate('missing', 'missing.txt')], [pushGuard()])
    );
    const decision = await enforceBashCommand(root, 'echo hello');
    expect(decision).toEqual({ decision: 'allow' });
  });

  it('when a manifest is missing or has no usable guards, should skip it and allow', async () => {
    // given: registry entries with a missing manifest, absent guards, a string guards field and an empty list
    // when: a command is enforced
    // then: every entry is skipped and the decision is allow
    const root = tempDir();
    writeRegistry(root, ['missing-manifest', 'no-guards', 'non-array-guards', 'empty-guards']);
    writeManifest(root, 'no-guards', {
      id: 'no-guards',
      name: 'no-guards',
      phases: ['publish'],
      gates: []
    });
    writeManifest(root, 'non-array-guards', {
      id: 'non-array-guards',
      name: 'non-array-guards',
      phases: ['publish'],
      gates: [],
      guards: 'not-an-array'
    });
    writeManifest(root, 'empty-guards', manifest('empty-guards', [], []));
    const decision = await enforceBashCommand(root, 'git push');
    expect(decision).toEqual({ decision: 'allow' });
  });

  it('when a guard has an invalid regex, should fail open with a warning naming the SOP', async () => {
    // given: a manifest whose guard bash pattern is an invalid regular expression
    // when: a command is enforced
    // then: the decision allows and carries the invalid-regex warning
    const root = tempDir();
    writeRegistry(root, ['bad-regex-sop']);
    writeManifest(root, 'bad-regex-sop', manifest('bad-regex-sop', [], [pushGuard('[')]));
    const decision = await enforceBashCommand(root, 'git push');
    expect(decision.decision).toBe('allow');
    if (decision.decision === 'allow') {
      expect(decision.warnings).toEqual([
        'gate enforce: SOP "bad-regex-sop" guard has an invalid regex "["; skipping'
      ]);
    }
  });

  it('when a manifest cannot be parsed, should fail open with a warning', async () => {
    // given: a registry entry whose sop.json contains invalid JSON
    // when: a command is enforced
    // then: the decision allows with a manifest-unreadable warning
    const root = tempDir();
    writeRegistry(root, ['broken-manifest']);
    writeRaw(join(root, '.peaks', 'sops', 'broken-manifest', 'sop.json'), '{not json');
    const decision = await enforceBashCommand(root, 'git push');
    expect(decision.decision).toBe('allow');
    if (decision.decision === 'allow') {
      expect(decision.warnings).toHaveLength(1);
      expect(decision.warnings?.[0]).toContain(
        'gate enforce: SOP "broken-manifest" manifest unreadable'
      );
      expect(decision.warnings?.[0]).toContain('skipping');
    }
  });

  it('when the registry itself is unreadable, should fail open with a registry warning', async () => {
    // given: a corrupt project registry file
    // when: a command is enforced
    // then: the decision allows with the registry error warning
    const root = tempDir();
    writeRaw(join(root, '.peaks', 'sops', 'registry.json'), '{broken registry');
    const decision = await enforceBashCommand(root, 'git push');
    expect(decision.decision).toBe('allow');
    if (decision.decision === 'allow') {
      expect(decision.warnings).toHaveLength(1);
      expect(decision.warnings?.[0]).toContain('gate enforce: could not read registry');
      expect(decision.warnings?.[0]).toContain('; allowing');
    }
  });

  it('when a gate fails without a reason, should still format the deny entry without parentheses', async () => {
    // given: a guarded gate whose evaluator returns a reason-free fail verdict
    // when: the matching command is enforced
    // then: the denial names gateId=fail without a parenthesized reason
    const root = tempDir();
    writeRegistry(root, ['reasonless-sop']);
    writeManifest(
      root,
      'reasonless-sop',
      manifest('reasonless-sop', [fileGate('reasonless', 'anything.txt')], [pushGuard()])
    );
    const decision = await enforceBashCommand(root, 'git push');
    expect(decision.decision).toBe('deny');
    if (decision.decision === 'deny') {
      expect(decision.reason).toContain('reasonless=fail.');
      expect(decision.reason).not.toContain('reasonless=fail (');
      expect(decision.matched[0]?.failing).toEqual([{ gateId: 'reasonless', result: 'fail' }]);
    }
  });
});

describe('integration — one-shot bypass tokens and the bypass cap', () => {
  beforeEach(() => {
    withEnv('PEAKS_HOME', tempDir());
  });

  it('when a bypass token was recorded, should allow once and consume the token', async () => {
    // given: a failing guarded SOP plus a recorded one-shot bypass
    // when: the guarded command is enforced twice
    // then: the first call allows as bypassed and the second denies
    const root = tempDir();
    writeRegistry(root, ['deploy-sop']);
    writeManifest(
      root,
      'deploy-sop',
      manifest('deploy-sop', [fileGate('missing', 'missing.txt')], [pushGuard()])
    );
    expect(recordGateBypass(root, 'deploy-sop', 'publish', 'hot fix')).toEqual({ count: 1 });
    expect(JSON.parse(readFileSync(tokenPath(root, 'deploy-sop'), 'utf8'))).toEqual([
      { phase: 'publish', reason: 'hot fix' }
    ]);
    const first = await enforceBashCommand(root, 'git push');
    expect(first).toEqual({ decision: 'allow', bypassed: true });
    expect(JSON.parse(readFileSync(tokenPath(root, 'deploy-sop'), 'utf8'))).toEqual([]);
    const second = await enforceBashCommand(root, 'git push');
    expect(second.decision).toBe('deny');
  });

  it('when only some matched transitions have tokens, should deny without consuming any token', async () => {
    // given: two failing SOPs matched at once with a bypass only for the first
    // when: the guarded command is enforced
    // then: the decision denies and the first SOP token remains on disk
    const root = tempDir();
    writeRegistry(root, ['sop-a', 'sop-b']);
    writeManifest(root, 'sop-a', manifest('sop-a', [fileGate('a-gate', 'a.txt')], [pushGuard()]));
    writeManifest(root, 'sop-b', manifest('sop-b', [fileGate('b-gate', 'b.txt')], [pushGuard()]));
    recordGateBypass(root, 'sop-a', 'publish', 'partial');
    const decision = await enforceBashCommand(root, 'git push');
    expect(decision.decision).toBe('deny');
    if (decision.decision === 'deny') {
      expect(decision.matched).toHaveLength(2);
      expect(decision.reason).toContain('SOP "sop-a" phase "publish"');
      expect(decision.reason).toContain(' | SOP "sop-b" phase "publish"');
      expect(decision.reason).toContain(' ; peaks gate bypass --sop sop-b --phase publish');
    }
    expect(JSON.parse(readFileSync(tokenPath(root, 'sop-a'), 'utf8'))).toEqual([
      { phase: 'publish', reason: 'partial' }
    ]);
  });

  it('when every matched transition has a token, should allow bypassed and carry warnings', async () => {
    // given: two bypassable failing SOPs plus a third SOP with an invalid regex warning
    // when: the guarded command is enforced
    // then: the decision allows with bypassed true, the warning, and both tokens consumed
    const root = tempDir();
    writeRegistry(root, ['sop-a', 'sop-b', 'warn-sop']);
    writeManifest(root, 'sop-a', manifest('sop-a', [fileGate('a-gate', 'a.txt')], [pushGuard()]));
    writeManifest(root, 'sop-b', manifest('sop-b', [fileGate('b-gate', 'b.txt')], [pushGuard()]));
    writeManifest(root, 'warn-sop', manifest('warn-sop', [], [pushGuard('[')]));
    recordGateBypass(root, 'sop-a', 'publish', 'one');
    recordGateBypass(root, 'sop-b', 'publish', 'two');
    const decision = await enforceBashCommand(root, 'git push');
    expect(decision.decision).toBe('allow');
    if (decision.decision === 'allow') {
      expect(decision.bypassed).toBe(true);
      expect(decision.warnings).toEqual([
        'gate enforce: SOP "warn-sop" guard has an invalid regex "["; skipping'
      ]);
    }
    expect(JSON.parse(readFileSync(tokenPath(root, 'sop-a'), 'utf8'))).toEqual([]);
    expect(JSON.parse(readFileSync(tokenPath(root, 'sop-b'), 'utf8'))).toEqual([]);
  });

  it('when a bypass token file is corrupt or not an array, should ignore it and keep denying', async () => {
    // given: one failing guarded SOP with corrupt and object-shaped token files
    // when: the guarded command is enforced after each write
    // then: both malformed files read as no tokens and the decision denies
    const root = tempDir();
    writeRegistry(root, ['deploy-sop']);
    writeManifest(
      root,
      'deploy-sop',
      manifest('deploy-sop', [fileGate('missing', 'missing.txt')], [pushGuard()])
    );
    writeRaw(tokenPath(root, 'deploy-sop'), '{not json');
    expect((await enforceBashCommand(root, 'git push')).decision).toBe('deny');
    writeRaw(tokenPath(root, 'deploy-sop'), '{}');
    expect((await enforceBashCommand(root, 'git push')).decision).toBe('deny');
  });

  it('when a token array mixes malformed and valid entries, should keep only valid phase tokens', async () => {
    // given: a token array with nulls, primitives, objects without string phases and one valid token
    // when: the guarded command is enforced
    // then: only the valid token counts and consuming it leaves an empty array
    const root = tempDir();
    writeRegistry(root, ['deploy-sop']);
    writeManifest(
      root,
      'deploy-sop',
      manifest('deploy-sop', [fileGate('missing', 'missing.txt')], [pushGuard()])
    );
    writeJson(tokenPath(root, 'deploy-sop'), [
      null,
      1,
      'x',
      { reason: 'no phase' },
      { phase: 42 },
      { phase: 'publish', reason: 'valid' }
    ]);
    const decision = await enforceBashCommand(root, 'git push');
    expect(decision).toEqual({ decision: 'allow', bypassed: true });
    expect(JSON.parse(readFileSync(tokenPath(root, 'deploy-sop'), 'utf8'))).toEqual([]);
  });

  it('when the bypass count reaches the cap, should refuse to record another bypass', async () => {
    // given: a SOP that has already recorded the maximum three bypasses
    // when: a fourth bypass is recorded
    // then: GateBypassError BYPASS_LIMIT_REACHED is thrown
    const root = tempDir();
    expect(recordGateBypass(root, 'limited', 'publish', '1')).toEqual({ count: 1 });
    expect(recordGateBypass(root, 'limited', 'publish', '2')).toEqual({ count: 2 });
    expect(recordGateBypass(root, 'limited', 'publish', '3')).toEqual({ count: 3 });
    let caught: unknown;
    try {
      recordGateBypass(root, 'limited', 'publish', '4');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(GateBypassError);
    const error = caught as GateBypassError;
    expect(error.name).toBe('GateBypassError');
    expect(error.code).toBe('BYPASS_LIMIT_REACHED');
    expect(error.message).toContain('gate bypass limit reached');
    expect(error.message).toContain('3 bypasses per SOP per project');
  });
});
