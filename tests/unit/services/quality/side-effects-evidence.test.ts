// tests/unit/services/quality/side-effects-evidence.test.ts
//
// MVU 6/11: the side-effect evidence and envelope — the JSON pair is written,
// the Markdown summary carries the probe row, and the envelope prefix is
// QUALITY_SIDE_EFFECT_* for pass, fail and not-run.
//
// Dimensions covered:
//   - render: the written evidence document and Markdown summary
//   - a11y:   the envelope code and the plain next action

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { checkEnvelope } from '~/src/cli/commands/quality-check-envelope.js';
import { loadQualityConfig } from '~/src/services/quality/quality-config.js';
import { runSideEffectsCheck } from '~/src/services/quality/quality-side-effects.js';
import type { QualityCheckReport, QualityConfig } from '~/src/services/quality/quality-types.js';
import type { ToolProcessRunner } from '~/src/services/quality/quality-tool-types.js';

declareDimensions(
  'tests/unit/services/quality/side-effects-evidence.test.ts',
  ['render', 'a11y'],
  [
    { dim: 'behavior', reason: 'side-effects-check.test.ts owns the verdict arms' },
    { dim: 'integration', reason: 'side-effects-http.test.ts owns the loopback server' }
  ]
);

const NOW = new Date('2026-12-13T13:50:00.000Z');
const ws = withTmpWorkspacePerTest('peaks-side-effects-evidence-');

function root(): string {
  return ws().path;
}

function write(rootDir: string, rel: string, content: string): void {
  const file = join(rootDir, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function config(sideEffects: unknown): QualityConfig {
  write(root(), '.peaks/quality/config.json', `${JSON.stringify({ sideEffects }, null, 2)}\n`);
  return loadQualityConfig(root());
}

function run(sideEffects: unknown, runner?: ToolProcessRunner): Promise<QualityCheckReport> {
  return runSideEffectsCheck({
    projectRoot: root(),
    config: config(sideEffects),
    releaseId: 'rel-1',
    stage: 'pre-release',
    now: NOW,
    ...(runner === undefined ? {} : { runner })
  });
}

function runnerFor(stdout: string): ToolProcessRunner {
  return async () => ({ exitCode: 0, stdout, stderr: '' });
}

const PASSING = {
  probes: [
    {
      kind: 'command',
      name: 'rows',
      command: ['psql', '-c', 'SELECT count(*) AS rows FROM orders'],
      expect: { exitCode: 0, stdoutJsonPath: { path: 'rows', equals: '2' } }
    }
  ]
};

describe('(render) the evidence pair is written', () => {
  it('when a probe passes, should write the JSON and Markdown evidence', async () => {
    // given: a passing command probe
    // when: the check finishes
    // then: both evidence files exist and carry the side-effects summary
    const report = await run(PASSING, runnerFor('{"rows":2}'));
    expect(report.evidencePath).not.toBeNull();
    const jsonFile = join(root(), report.evidencePath ?? '');
    const markdownFile = jsonFile.replace(/\.json$/, '.md');
    expect(existsSync(jsonFile)).toBe(true);
    expect(existsSync(markdownFile)).toBe(true);
    const evidence = JSON.parse(readFileSync(jsonFile, 'utf8')) as QualityCheckReport;
    expect(evidence.kind).toBe('side-effects');
    expect(evidence.measurements?.sideEffects?.probes[0]?.status).toBe('pass');
    expect(readFileSync(markdownFile, 'utf8')).toContain('rows (command): pass');
  });
});

describe('(a11y) the envelope names the side-effect result', () => {
  it('when every probe passes, should return the pass code', async () => {
    // given: a passing probe
    // when: the envelope is built
    // then: it is ok with the side-effect pass code
    const report = await run(PASSING, runnerFor('{"rows":2}'));
    const envelope = checkEnvelope(report);
    expect(envelope.ok).toBe(true);
    expect(envelope.code).toBe('QUALITY_SIDE_EFFECT_PASS');
  });

  it('when a probe mismatches, should return the fail code and a next step', async () => {
    // given: a command whose value differs
    // when: the envelope is built
    // then: it fails with QUALITY_SIDE_EFFECT_FAIL and a plain next action
    const report = await run(
      {
        probes: [
          {
            kind: 'command',
            name: 'rows',
            command: ['psql', '-c', 'SELECT count(*) AS rows FROM orders'],
            expect: { stdoutJsonPath: { path: 'rows', equals: '2' } }
          }
        ]
      },
      runnerFor('{"rows":1}')
    );
    const envelope = checkEnvelope(report);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('QUALITY_SIDE_EFFECT_FAIL');
    expect(envelope.nextActions?.[0] ?? '').toMatch(/observed value/i);
  });

  it('when no probe is configured, should name the not-run reason', async () => {
    // given: an empty probe list
    // when: the envelope is built
    // then: the code is the named not-run reason, not a pass
    const report = await run({ probes: [] });
    const envelope = checkEnvelope(report);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('QUALITY_SIDE_EFFECT_NO_PROBES');
    expect(envelope.message ?? '').toMatch(/probe/i);
  });
});
