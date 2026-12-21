// tests/unit/services/quality/cli-check.test.ts
//
// The CLI quality check: the project command's exit code, separate stdout and
// stderr, stdout JSON path and output cleanliness are judged by a real spawn;
// a mismatch fails, while a timeout, signal, spawn failure or empty case set is
// not-run. Evidence stores redacted bounded output, and the envelope names the
// result in plain language.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { checkEnvelope } from '~/src/cli/commands/quality-check-envelope.js';
import { loadQualityConfig } from '~/src/services/quality/quality-config.js';
import { runCliCheck } from '~/src/services/quality/quality-cli-check.js';
import { dimensionsOf, scorecardOf, statusOf } from '~/src/services/quality/quality-cli-score.js';
import type { CliCaseMeasurement } from '~/src/services/quality/quality-cli-types.js';
import type { QualityCheckReport } from '~/src/services/quality/quality-types.js';

declareDimensions(
  'tests/unit/services/quality/cli-check.test.ts',
  ['behavior', 'render', 'integration', 'a11y'],
  []
);

const NOW = new Date('2026-12-21T08:00:00.000Z');
const ws = withTmpWorkspacePerTest('peaks-cli-check-');

const FIXTURE = [
  "const mode = process.argv[2] || '';",
  'if (mode === \'ok\') process.stdout.write(\'{"ok":true,"data":{"count":2}}\\n\');',
  "else if (mode === 'streams') {",
  "  process.stdout.write('out-line\\n');",
  "  process.stderr.write('err-line\\n');",
  "} else if (mode === 'fail') {",
  "  process.stderr.write('boom\\n');",
  '  process.exit(3);',
  "} else if (mode === 'ansi') process.stdout.write('\\u001b[31mred\\u001b[0m\\n');",
  "else if (mode === 'badjson') process.stdout.write('not json\\n');",
  "else if (mode === 'secret') process.stdout.write('token=' + 'a'.repeat(40) + '\\n');",
  "else if (mode === 'slow') setTimeout(() => {}, 5000);",
  "else if (mode === 'stdin') {",
  '  process.stdin.resume();',
  "  process.stdin.on('end', () => process.stdout.write('eof\\n'));",
  '}'
].join('\n');

function root(): string {
  return ws().path;
}

function write(rootDir: string, rel: string, content: string): void {
  const file = join(rootDir, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function prepare(cli: unknown): void {
  write(root(), 'fixture.cjs', FIXTURE);
  write(root(), '.peaks/quality/config.json', `${JSON.stringify({ cli }, null, 2)}\n`);
}

function run(cli: unknown): Promise<QualityCheckReport> {
  prepare(cli);
  return runCliCheck({
    projectRoot: root(),
    config: loadQualityConfig(root()),
    releaseId: 'rel-1',
    stage: 'pre-release',
    now: NOW
  });
}

function caseOf(name: string, args: string[], expect_: Record<string, unknown>) {
  return { name, args, expect: expect_ };
}

function cliConfig(cases: unknown[], timeoutMs = 10000) {
  return { command: ['node', 'fixture.cjs'], timeoutMs, cases };
}

describe('(behavior) the CLI check verdict follows the case expectations', () => {
  it('when a case matches exit code and JSON path, should pass', async () => {
    // given: an ok case expecting exit 0 and data.count = 2
    // when: the check spawns the fixture
    // then: the report passes with a 100 scorecard
    const report = await run(
      cliConfig([
        caseOf('ok-json', ['ok'], {
          exitCode: 0,
          stdoutContains: ['"ok":true'],
          stdoutJsonPath: { path: 'data.count', equals: 2 },
          stderrEmpty: true
        })
      ])
    );
    expect(report.status).toBe('pass');
    expect(report.findings).toEqual([]);
    expect(report.scorecard?.total).toBe(100);
    expect(report.measurements?.cli?.cases[0]?.status).toBe('pass');
  });

  it('when the exit code differs, should fail with QUALITY_CLI_CASE_FAILED', async () => {
    // given: a fixture that exits 3 while the case expects 0
    // when: the check runs
    // then: the report fails and names the mismatch rule
    const report = await run(
      cliConfig([caseOf('bad-exit', ['fail'], { exitCode: 0, stderrContains: ['boom'] })])
    );
    expect(report.status).toBe('fail');
    expect(report.findings?.[0]?.ruleId).toBe('QUALITY_CLI_CASE_FAILED');
    expect(report.findings?.[0]?.message).toContain('exit code 3, expected 0');
    expect(report.measurements?.cli?.cases[0]?.reasonCode).toBe('QUALITY_CLI_CASE_FAILED');
  });

  it('when a timeout or missing binary stops a case, should be not-run', async () => {
    // given: a case slower than its timeout and a case with no such binary
    // when: each check runs
    // then: neither case passes nor fails; both are not-run with a reason
    const slow = await run(cliConfig([caseOf('slow', ['slow'], { exitCode: 0 })], 50));
    expect(slow.status).toBe('not-run');
    expect(slow.reasonCode).toBe('QUALITY_CLI_TIMEOUT');
    expect(slow.findings).toEqual([]);
    const missing = await run({
      command: ['definitely-no-such-binary-peaks-check-xyz'],
      timeoutMs: 1000,
      cases: [caseOf('missing', [], { exitCode: 0 })]
    });
    expect(missing.status).toBe('not-run');
    expect(missing.reasonCode).toBe('QUALITY_CLI_SPAWN_FAILED');
  });

  it('when a case fails beside a not-run case, should report fail first', async () => {
    // given: one failing case and one slow not-run case
    // when: the check runs
    // then: fail wins over not-run and the warning still names the not-run case
    const report = await run(
      cliConfig(
        [caseOf('bad-exit', ['fail'], { exitCode: 0 }), caseOf('slow', ['slow'], { exitCode: 0 })],
        800
      )
    );
    expect(report.status).toBe('fail');
    expect(report.warnings.some((warning) => warning.includes('slow'))).toBe(true);
  });

  it('when no case is configured, should be not-run with CASES_MISSING', async () => {
    // given: a cli block with no cases
    // when: the check runs
    // then: it is not-run rather than green
    const report = await run(cliConfig([]));
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_CLI_CASES_MISSING');
    expect(report.scorecard?.total).toBe(0);
  });

  it('when scoring cases, should rank fail above not-run above pass', () => {
    // given: three synthetic case lists
    // when: statusOf, dimensionsOf and scorecardOf aggregate them
    // then: fail wins, any not-run blocks pass, and a pass scores 100
    const pass = { status: 'pass' } as CliCaseMeasurement;
    const fail = { status: 'fail' } as CliCaseMeasurement;
    const skip = { status: 'not-run' } as CliCaseMeasurement;
    expect(statusOf([pass, skip])).toBe('not-run');
    expect(statusOf([pass, fail, skip])).toBe('fail');
    expect(scorecardOf(dimensionsOf([pass])).total).toBe(100);
  });
});

describe('(integration) a real process is spawned with separate streams', () => {
  it('when the command writes both streams, should keep them separate', async () => {
    // given: a fixture writing out-line to stdout and err-line to stderr
    // when: the check asserts stdout excludes err-line and stderr contains it
    // then: the case passes, proving the streams were not merged
    const report = await run(
      cliConfig([
        caseOf('streams', ['streams'], {
          exitCode: 0,
          stdoutContains: ['out-line'],
          stdoutNotContains: ['err-line'],
          stderrContains: ['err-line']
        })
      ])
    );
    expect(report.status).toBe('pass');
  });

  it('when stdout carries an ANSI escape, should fail stdoutNotContains', async () => {
    // given: a fixture writing a red ANSI escape to stdout
    // when: the case forbids the escape sequence
    // then: the case fails with the forbidden-substring message
    const report = await run(
      cliConfig([caseOf('clean-output', ['ansi'], { exitCode: 0, stdoutNotContains: ['\u001b['] })])
    );
    expect(report.status).toBe('fail');
    expect(report.measurements?.cli?.cases[0]?.message).toContain('stdout contains forbidden');
  });

  it('when stdout is not JSON, should fail the JSON path expectation', async () => {
    // given: a fixture printing plain text instead of JSON
    // when: the case expects a stdout JSON path
    // then: the case fails as not valid JSON
    const report = await run(
      cliConfig([
        caseOf('needs-json', ['badjson'], {
          exitCode: 0,
          stdoutJsonPath: { path: 'ok', equals: true }
        })
      ])
    );
    expect(report.status).toBe('fail');
    expect(report.measurements?.cli?.cases[0]?.message).toContain('not valid JSON');
  });

  it('when stdin is ignored, should not hang waiting for input', async () => {
    // given: a fixture that waits for stdin to end before finishing
    // when: the check runs with stdin ignored and a 1500ms timeout
    // then: the case finishes without timing out
    const report = await run(
      cliConfig([caseOf('stdin-eof', ['stdin'], { exitCode: 0, stdoutContains: ['eof'] })], 1500)
    );
    expect(report.measurements?.cli?.cases[0]?.status).not.toBe('not-run');
    expect(report.measurements?.cli?.cases[0]?.reasonCode).not.toBe('QUALITY_CLI_TIMEOUT');
  });

  it('when output carries a long token, should redact it in evidence', async () => {
    // given: a fixture printing a 40-character opaque token
    // when: the check records the observed excerpt
    // then: the raw token is absent and the redaction marker is present
    const report = await run(
      cliConfig([caseOf('secret', ['secret'], { exitCode: 0, stderrEmpty: true })])
    );
    const observed = report.measurements?.cli?.cases[0]?.observed ?? '';
    expect(observed).not.toContain('a'.repeat(40));
    expect(observed).toContain('[token]');
  });
});

describe('(render) evidence and Markdown carry the CLI case rows', () => {
  it('when a case passes, should write JSON and Markdown evidence', async () => {
    // given: a passing ok-json case
    // when: the check finishes
    // then: both evidence files exist and the Markdown lists the case row
    const report = await run(
      cliConfig([
        caseOf('ok-json', ['ok'], {
          exitCode: 0,
          stdoutJsonPath: { path: 'data.count', equals: 2 }
        })
      ])
    );
    const jsonFile = join(root(), report.evidencePath ?? '');
    const markdownFile = jsonFile.replace(/\.json$/, '.md');
    expect(existsSync(jsonFile)).toBe(true);
    expect(existsSync(markdownFile)).toBe(true);
    const evidence = JSON.parse(readFileSync(jsonFile, 'utf8')) as QualityCheckReport;
    expect(evidence.kind).toBe('cli');
    expect(evidence.measurements?.cli?.cases[0]?.exitCode).toBe(0);
    expect(readFileSync(markdownFile, 'utf8')).toContain('- ok-json [ok]: pass');
  });
});

describe('(a11y) the envelope and finding explain the CLI result', () => {
  it('when every case passes, should return the CLI pass code', async () => {
    // given: a passing CLI case
    // when: the envelope is built
    // then: it is ok with the QUALITY_CLI_PASS code
    const report = await run(cliConfig([caseOf('ok-json', ['ok'], { exitCode: 0 })]));
    const envelope = checkEnvelope(report);
    expect(envelope.ok).toBe(true);
    expect(envelope.code).toBe('QUALITY_CLI_PASS');
  });

  it('when a case fails, should return the CLI fail code with plain guidance', async () => {
    // given: a failing CLI case
    // when: the envelope and finding are built
    // then: the code is QUALITY_CLI_FAIL and the finding carries plain what/why/how
    const report = await run(cliConfig([caseOf('bad-exit', ['fail'], { exitCode: 0 })]));
    const envelope = checkEnvelope(report);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('QUALITY_CLI_FAIL');
    expect(envelope.nextActions[0]).toContain('Do not loosen an exact exit code');
    const finding = report.findings?.[0];
    expect(finding?.plainLanguage.what).toContain('bad-exit');
    expect(finding?.plainLanguage.why.length).toBeGreaterThan(0);
    expect(finding?.plainLanguage.how).toContain('不要把期望改成实际值');
  });

  it('when no case is configured, should return the missing-cases code', async () => {
    // given: a cli block with no cases
    // when: the envelope is built
    // then: the not-run code and warning explain that no case was run
    const report = await run(cliConfig([]));
    const envelope = checkEnvelope(report);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('QUALITY_CLI_CASES_MISSING');
    expect(envelope.message).toContain('config.cli.cases is empty');
  });
});
