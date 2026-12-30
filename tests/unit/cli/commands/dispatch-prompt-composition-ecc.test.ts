// tests/unit/cli/commands/dispatch-prompt-composition-ecc.test.ts
//
// The dispatch-prompt composition seam for the ECC coding block: rd (and ui)
// receive the auto-selected block from the project's language/framework
// markers; qa and markerless projects stay byte-identical (no block).
//
// Dimensions covered:
//   - behavior:    role gate and marker-driven injection
//   - integration: the real composer + real ECC package read on a temp project

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { composeDispatchPrompt } from '~/src/cli/commands/dispatch-prompt-composition';
import { CONCURRENCY_DISPATCH_BLOCK } from '~/src/services/dispatch/concurrency-dispatch-block';
import { KARPATHY_GUIDELINES_BLOCK } from '~/src/services/dispatch/karpathy-block';

// Pin the host context probe so composed prompts are comparable.
vi.mock('~/src/services/context/auto-compact-reader', () => ({
  readContextPercent: () => null
}));

declareDimensions(
  'tests/unit/cli/commands/dispatch-prompt-composition-ecc.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the composer returns a string, no structured render surface' },
    { dim: 'a11y', reason: 'no human-visible exit code or structured error surface' }
  ]
);

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-ecc-composition-'));
  roots.push(root);
  return root;
}

function seedTypeScriptReactProject(root: string): void {
  writeFileSync(join(root, 'tsconfig.json'), '{}', 'utf8');
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'fixture', dependencies: { react: '18.3.1' } }),
    'utf8'
  );
}

async function composeReal(projectRoot: string, role: string) {
  const composed = await composeDispatchPrompt(
    { stdout: () => {}, stderr: () => {} },
    {
      projectRoot,
      sid: '2026-12-28-session-test',
      rid: 'rid-ecc',
      role,
      options: {},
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

describe('Scenario: behavior — ECC coding block role gate', () => {
  it('when rd composes on a TypeScript React project, should inject the ECC coding block', async () => {
    // given: a temp project with tsconfig.json and a React dependency
    // when: the real composer runs for rd
    // then: the block sits before the task body and names the detected capabilities
    const root = makeRoot();
    seedTypeScriptReactProject(root);
    const rd = await composeReal(root, 'rd');
    const blockIdx = rd.effectivePrompt.indexOf('## ECC coding capabilities (auto-selected)');
    const taskIdx = rd.effectivePrompt.indexOf('TASK_BODY_SENTINEL');
    expect(blockIdx).toBeGreaterThanOrEqual(0);
    expect(taskIdx).toBeGreaterThan(blockIdx);
    expect(rd.effectivePrompt).toContain('- Languages: typescript');
    expect(rd.effectivePrompt).toContain('- Frameworks: react');
  });

  it('when qa composes on the same project, should carry no ECC coding block', async () => {
    // given: the same TypeScript React project
    // when: the real composer runs for qa
    // then: a non-rd/ui role stays free of the ECC coding block
    const root = makeRoot();
    seedTypeScriptReactProject(root);
    const qa = await composeReal(root, 'qa');
    expect(qa.effectivePrompt).not.toContain('## ECC coding capabilities');
  });

  it('when ui composes on the same project, should inject the ECC coding block', async () => {
    // given: the same TypeScript React project
    // when: the real composer runs for ui
    // then: ui shares the rd role gate for the ECC coding block
    const root = makeRoot();
    seedTypeScriptReactProject(root);
    const ui = await composeReal(root, 'ui');
    expect(ui.effectivePrompt).toContain('## ECC coding capabilities (auto-selected)');
  });

  it('when the project has no language markers, should omit the ECC coding block', async () => {
    // given: an empty temp project root
    // when: the real composer runs for rd
    // then: no language is detected, so the block is omitted
    const root = makeRoot();
    const rd = await composeReal(root, 'rd');
    expect(rd.effectivePrompt).not.toContain('## ECC coding capabilities');
    expect(rd.effectivePrompt).toContain('TASK_BODY_SENTINEL');
  });

  it('when the real composer runs, should carry the concurrency block once alongside Karpathy', async () => {
    // given: an empty temp project root
    // when:  the real composer assembles the rd prompt
    // then:  the concurrency block and the Karpathy block each appear exactly once
    const root = makeRoot();
    const rd = await composeReal(root, 'rd');
    expect(rd.effectivePrompt.split(CONCURRENCY_DISPATCH_BLOCK).length - 1).toBe(1);
    expect(rd.effectivePrompt.split(KARPATHY_GUIDELINES_BLOCK).length - 1).toBe(1);
  });
});
