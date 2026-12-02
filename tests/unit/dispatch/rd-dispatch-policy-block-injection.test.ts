// tests/unit/dispatch/rd-dispatch-policy-block-injection.test.ts
//
// The injection seam: the rd policy block rides after the codegraph block and
// before the task body, and every non-rd role gets no block at all.
//
// Dimensions covered:
//   - behavior: prompt ordering, measured line presence, non-rd degradation
//   - integration: the role selection reads the tracked policy file from disk
// Dimensions omitted:
//   - render: the composer returns a string, no structured render surface
//   - a11y: no human-visible exit code or structured error surface

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { Command } from 'commander';

import { declareDimensions } from '../_setup/4dim-template.js';
import { composeDispatchPrompt } from '~/src/cli/commands/dispatch-prompt-composition';
import { loadRdDispatchPolicyForRole } from '~/src/services/dispatch/rd-dispatch-policy-block';

// The context probe reads the live transcript in the developer environment;
// pin it to "no probe" so role prompts are comparable byte-for-byte.
vi.mock('~/src/services/context/auto-compact-reader', () => ({
  readContextPercent: () => null
}));

declareDimensions(
  'tests/unit/dispatch/rd-dispatch-policy-block-injection.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the composer returns a string, no structured render surface' },
    { dim: 'a11y', reason: 'no human-visible exit code or structured error surface' }
  ]
);

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-rd-policy-inject-'));
  roots.push(root);
  return root;
}

function writePolicy(root: string): void {
  mkdirSync(join(root, '.peaks', 'policy'), { recursive: true });
  writeFileSync(
    join(root, '.peaks', 'policy', 'rd-dispatch.md'),
    '## RD dispatch policy\n\nRequired artifacts before handoff.\n',
    'utf8'
  );
  const benchmarks = join(root, '.peaks', 'observability', 'benchmarks');
  mkdirSync(benchmarks, { recursive: true });
  writeFileSync(
    join(benchmarks, 'rd-first-pass-full.json'),
    JSON.stringify({
      baseline: { roles: [{ role: 'rd', firstPassRate: 0.6939, blocked: 15 }] }
    }),
    'utf8'
  );
}

async function composeReal(projectRoot: string, role: string) {
  const composed = await composeDispatchPrompt(
    { stdout: () => {}, stderr: () => {} },
    {
      projectRoot,
      sid: '2026-12-02-session-test',
      rid: 'rid-1',
      role,
      options: {} as never,
      prompt: 'TASK_BODY_SENTINEL',
      isolationMode: null,
      leaseId: null,
      worktreePath: null,
      worktreeBranch: null,
      decision: { warnings: [] } as never,
      asJson: false,
      rootCommand: new Command()
    }
  );
  if (composed === null) throw new Error('composition refused');
  return composed;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('Scenario: behavior — prompt ordering and measured content', () => {
  it('when the real composer runs for rd, should place the policy after codegraph and before the task', async () => {
    // given: a project root with the tracked policy and a frozen benchmark
    // when: the real dispatch composition runs for rd
    // then: the policy sits after codegraph and before the task sentinel
    const root = makeRoot();
    writePolicy(root);
    const rd = await composeReal(root, 'rd');
    const codegraphIndex = rd.effectivePrompt.indexOf('## Codegraph structure');
    const policyIndex = rd.effectivePrompt.indexOf('## RD dispatch policy');
    const taskIndex = rd.effectivePrompt.indexOf('TASK_BODY_SENTINEL');
    expect(codegraphIndex).toBeGreaterThanOrEqual(0);
    expect(policyIndex).toBeGreaterThan(codegraphIndex);
    expect(taskIndex).toBeGreaterThan(policyIndex);
    expect(rd.effectivePrompt).toContain('Required artifacts before handoff.');
    expect(rd.effectivePrompt).toContain('first-pass 69.4%');
    expect(rd.effectivePrompt).toContain('15 blocked');
  });
});

describe('Scenario: integration — role-gated loading', () => {
  it('when the role is rd, should record the policy version and block hash', async () => {
    // given: a project root with a policy file and benchmark
    // when: the real composition returns its policy metadata
    // then: both hashes are 64-hex digests
    const root = makeRoot();
    writePolicy(root);
    const rd = await composeReal(root, 'rd');
    expect(rd.rdPolicy?.policyVersion).toHaveLength(64);
    expect(rd.rdPolicy?.blockHash).toHaveLength(64);
  });

  it('when the role is not rd, should leave the prompt byte-identical with or without a policy', async () => {
    // given: one qa composition with a policy file and one after removing it
    // when: qa composes again without the policy file
    // then: the prompts are byte-identical and carry no policy text
    const root = makeRoot();
    writePolicy(root);
    const withPolicy = await composeReal(root, 'qa');
    rmSync(join(root, '.peaks', 'policy', 'rd-dispatch.md'));
    const withoutPolicy = await composeReal(root, 'qa');
    expect(withPolicy.effectivePrompt).toBe(withoutPolicy.effectivePrompt);
    expect(withPolicy.rdPolicy).toBeNull();
    expect(withPolicy.effectivePrompt).not.toContain('## RD dispatch policy');
  });

  it('when the policy is selected for a non-rd role, should return no load', () => {
    // given: a project root with a valid policy file
    // when: the policy is selected for qa and for rd
    // then: only rd gets a load
    const root = makeRoot();
    writePolicy(root);
    const qa = loadRdDispatchPolicyForRole(root, 'qa');
    const rd = loadRdDispatchPolicyForRole(root, 'rd');
    expect(qa).toBeNull();
    expect(rd).not.toBeNull();
  });
});
