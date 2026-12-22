// tests/unit/cli/commands/scan-project-commands.test.ts
//
// `peaks scan archetype` and `peaks scan existing-system`: report next-action
// branches, positive-integer option parsing, JSON and text output modes,
// service error handling and the SCAN_*_FAILED envelopes.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  archetypeCalls: [] as Array<{ projectRoot: string }>,
  archetypeResult: null as unknown,
  archetypeError: null as Error | null,
  existingCalls: [] as Array<Record<string, unknown>>,
  existingResult: null as unknown,
  existingError: null as Error | null
}));

vi.mock('../../../../src/services/scan/archetype-service.js', () => ({
  scanArchetype: async (options: { projectRoot: string }) => {
    control.archetypeCalls.push(options);
    if (control.archetypeError !== null) throw control.archetypeError;
    return control.archetypeResult;
  }
}));

vi.mock('../../../../src/services/scan/existing-system-service.js', () => ({
  scanExistingSystem: async (options: Record<string, unknown>) => {
    control.existingCalls.push(options);
    if (control.existingError !== null) throw control.existingError;
    return control.existingResult;
  }
}));

import { registerScanProjectCommands } from '../../../../src/cli/commands/scan-project-commands.js';

declareDimensions('tests/unit/cli/commands/scan-project-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data?: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.archetypeCalls = [];
  control.archetypeResult = { archetype: 'greenfield' };
  control.archetypeError = null;
  control.existingCalls = [];
  control.existingResult = existingReport();
  control.existingError = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

function existingReport(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { scanned: true, inconsistencies: [], ...overrides };
}

async function runScan(args: readonly string[]): Promise<{
  captured: CapturedIo;
  envelope: Envelope | null;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const scan = program.command('scan');
  registerScanProjectCommands(scan, io);
  await program.parseAsync(['scan', ...args], { from: 'user' });
  let envelope: Envelope | null = null;
  try {
    envelope = JSON.parse(captured.text()) as Envelope;
  } catch {
    envelope = null;
  }
  return {
    captured,
    envelope,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

describe('(behavior) scan archetype next actions', () => {
  it('when a non-legacy archetype is detected, should report the data without an action', async () => {
    // given: scanArchetype returning greenfield
    // when: scan archetype runs with --project and --json
    // then: the project is forwarded, the report is returned and no action is suggested
    control.archetypeResult = { archetype: 'greenfield', confidence: 'high' };
    const { envelope } = await runScan(['archetype', '--project', '/proj', '--json']);
    expect(control.archetypeCalls).toEqual([{ projectRoot: '/proj' }]);
    expect(envelope?.ok).toBe(true);
    expect(envelope?.command).toBe('scan.archetype');
    expect(envelope?.data).toEqual({ archetype: 'greenfield', confidence: 'high' });
    expect(envelope?.nextActions).toEqual([]);
  });

  it('when the archetype is unknown, should add the surface-to-user action in both modes', async () => {
    // given: scanArchetype returning unknown
    // when: scan archetype runs once as JSON and once as text
    // then: both carry the unknown-archetype next action
    control.archetypeResult = { archetype: 'unknown' };
    const jsonRun = await runScan(['archetype', '--project', '/proj', '--json']);
    expect(jsonRun.envelope?.nextActions).toEqual([
      'Archetype could not be determined; surface to user before proceeding.'
    ]);

    const textRun = await runScan(['archetype', '--project', '/proj']);
    expect(JSON.parse(textRun.captured.stdout[0] ?? '{}')).toEqual({ archetype: 'unknown' });
    expect(textRun.captured.stdout[1]).toBe(
      'next: Archetype could not be determined; surface to user before proceeding.'
    );
  });

  it('when each legacy archetype is detected, should suggest the existing-system scan', async () => {
    // given: each of the three legacy archetype values
    // when: scan archetype runs for each value
    // then: every value produces the existing-system suggestion
    for (const archetype of ['legacy-frontend', 'legacy-fullstack', 'frontend-monorepo']) {
      control.archetypeResult = { archetype };
      const { envelope } = await runScan(['archetype', '--project', '/proj', '--json']);
      expect(envelope?.nextActions).toEqual([
        'Run `peaks scan existing-system --project <path>` to extract visual tokens and conventions.'
      ]);
    }
    control.archetypeResult = { archetype: 'fullstack-monorepo' };
    const other = await runScan(['archetype', '--project', '/proj', '--json']);
    expect(other.envelope?.nextActions).toEqual([]);
  });
});

describe('(integration) scan existing-system reports and option parsing', () => {
  it('when explicit positive limits are passed, should forward them as numbers', async () => {
    // given: --max-tokens 12 and --max-samples 3
    // when: scan existing-system runs
    // then: the service receives those exact numeric limits
    const { envelope } = await runScan([
      'existing-system',
      '--project',
      '/legacy',
      '--max-tokens',
      '12',
      '--max-samples',
      '3',
      '--json'
    ]);
    expect(control.existingCalls[0]).toEqual({
      projectRoot: '/legacy',
      maxTokens: 12,
      maxSamplesPerKind: 3
    });
    expect(envelope?.ok).toBe(true);
    expect(envelope?.command).toBe('scan.existing-system');
    expect(envelope?.data).toEqual({ scanned: true, inconsistencies: [] });
  });

  it('when limits are omitted or malformed, should fall back to the default limits', async () => {
    // given: one run with no limit flags and one run with malformed limit values
    // when: scan existing-system runs
    // then: both runs forward the defaults 40 and 5
    await runScan(['existing-system', '--project', '/legacy', '--json']);
    expect(control.existingCalls[0]).toEqual({
      projectRoot: '/legacy',
      maxTokens: 40,
      maxSamplesPerKind: 5
    });
    await runScan([
      'existing-system',
      '--project',
      '/legacy',
      '--max-tokens',
      'abc',
      '--max-samples',
      '0',
      '--json'
    ]);
    expect(control.existingCalls[1]).toEqual({
      projectRoot: '/legacy',
      maxTokens: 40,
      maxSamplesPerKind: 5
    });
  });

  it('when inconsistencies are reported, should ask to surface them before proceeding', async () => {
    // given: a scanned report with one inconsistency
    // when: scan existing-system runs
    // then: the next action names the TXT handoff
    control.existingResult = existingReport({
      scanned: true,
      inconsistencies: ['spacing 13px vs 12px']
    });
    const { envelope } = await runScan(['existing-system', '--project', '/legacy', '--json']);
    expect(envelope?.nextActions).toEqual([
      'Surface inconsistencies in the TXT handoff before proceeding.'
    ]);
  });

  it('when the scan is skipped with a reason, should echo that reason as the next action', async () => {
    // given: a report with scanned false and a skip reason
    // when: scan existing-system runs
    // then: the next action is the provided skip reason
    control.existingResult = existingReport({
      scanned: false,
      scanSkippedReason: 'No legacy frontend detected.'
    });
    const { envelope } = await runScan(['existing-system', '--project', '/legacy', '--json']);
    expect(envelope?.nextActions).toEqual(['No legacy frontend detected.']);
  });

  it('when the scan is skipped without a reason, should use the fallback skipped message', async () => {
    // given: a report with scanned false and no skip reason
    // when: scan existing-system runs as text
    // then: the fallback skipped message is printed as a next line
    control.existingResult = existingReport({ scanned: false });
    const { captured } = await runScan(['existing-system', '--project', '/legacy']);
    expect(JSON.parse(captured.stdout[0] ?? '{}')).toEqual({
      scanned: false,
      inconsistencies: []
    });
    expect(captured.stdout[1]).toBe('next: Extraction skipped.');
  });
});

describe('(a11y) scan failure envelopes and exit codes', () => {
  it('when archetype scan throws, should fail with SCAN_ARCHETYPE_FAILED and exit 1', async () => {
    // given: scanArchetype throwing an error
    // when: scan archetype runs with --json
    // then: the failure envelope names the project and exit code 1 is set
    control.archetypeError = new Error('cannot read project');
    const { envelope, exitCode } = await runScan(['archetype', '--project', '/bad', '--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'scan.archetype',
      code: 'SCAN_ARCHETYPE_FAILED',
      message: 'cannot read project'
    });
    expect(envelope?.data).toEqual({ projectRoot: '/bad' });
    expect(envelope?.nextActions).toEqual(['Verify the project path exists and is readable']);
  });

  it('when existing-system scan throws, should fail with SCAN_EXISTING_SYSTEM_FAILED and exit 1', async () => {
    // given: scanExistingSystem throwing an error
    // when: scan existing-system runs with --json
    // then: the failure envelope names the project and exit code 1 is set
    control.existingError = new Error('legacy scan broke');
    const { envelope, exitCode } = await runScan([
      'existing-system',
      '--project',
      '/bad-legacy',
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'scan.existing-system',
      code: 'SCAN_EXISTING_SYSTEM_FAILED',
      message: 'legacy scan broke'
    });
    expect(envelope?.data).toEqual({ projectRoot: '/bad-legacy' });
    expect(envelope?.nextActions).toEqual(['Verify the project path exists and is readable']);
  });

  it('when a scan fails without --json, should print the failure line to stderr', async () => {
    // given: scanArchetype throwing and no JSON flag
    // when: scan archetype runs
    // then: stdout stays empty and stderr names the failure and exit code 1 is set
    control.archetypeError = new Error('read failed');
    const { captured, exitCode } = await runScan(['archetype', '--project', '/bad']);
    expect(exitCode).toBe(1);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toContain('SCAN_ARCHETYPE_FAILED: read failed');
    expect(captured.stderrText()).toContain('- Verify the project path exists and is readable');
  });
});
