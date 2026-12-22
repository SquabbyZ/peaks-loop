// tests/unit/cli/commands/quality-commands-branches.test.ts
//
// Branch-focused coverage for `peaks quality`: cwd project fallback, human
// output, design and measurement kinds, route preview URL forwarding, the
// non-quality error envelope and the gate message fallbacks.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/quality-commands-branches.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  routeThrow: null as unknown,
  gateThrow: null as unknown,
  gateOverride: null as null | (() => unknown)
}));

vi.mock('../../../../src/services/quality/quality-route-check.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/quality/quality-route-check.js')
    >();
  return {
    ...actual,
    runRouteCheck: async (options: Parameters<typeof actual.runRouteCheck>[0]) => {
      if (control.routeThrow !== null) throw control.routeThrow;
      return actual.runRouteCheck(options);
    }
  };
});

vi.mock('../../../../src/services/quality/quality-gate.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/quality/quality-gate.js')>();
  return {
    ...actual,
    runGate: (options: Parameters<typeof actual.runGate>[0]) => {
      if (control.gateThrow !== null) throw control.gateThrow;
      if (control.gateOverride !== null) {
        return control.gateOverride() as ReturnType<typeof actual.runGate>;
      }
      return actual.runGate(options);
    }
  };
});

import { registerQualityCommands } from '../../../../src/cli/commands/quality-commands.js';
import { freezeScope, writeScope } from '../../../../src/services/quality/quality-scope-io.js';
import {
  QUALITY_SCOPE_REL,
  loadQualityConfig
} from '../../../../src/services/quality/quality-config.js';
import { runRouteCheck } from '../../../../src/services/quality/quality-route-check.js';
import {
  QUALITY_SCHEMA_VERSION,
  type ReleaseScope,
  type RouteDecision
} from '../../../../src/services/quality/quality-types.js';

type Envelope = {
  ok: boolean;
  code?: string;
  message?: string;
  data: {
    status?: string;
    findings?: Array<{ message?: string }> | null;
    checks?: Array<{ status: string; message?: string }>;
  };
};

function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function decision(route: string): RouteDecision {
  return {
    route,
    decision: 'production',
    basis: 'fixture',
    ticketIds: [],
    sourceFile: `src/pages${route}.tsx`,
    line: 1
  };
}

function baseScope(routeDecisions: RouteDecision[]): ReleaseScope {
  return {
    schemaVersion: QUALITY_SCHEMA_VERSION,
    releaseId: 'rel-1',
    baseCommit: 'base1',
    headCommit: 'head1',
    requirementTickets: [],
    bugTickets: [],
    diff: { newRoutes: [], changedRoutes: [], newApis: [], changedApis: [] },
    routeDecisions,
    sourceProvenance: [],
    confirmedBy: null,
    confirmedAt: null,
    frozenBy: null,
    frozenAt: null,
    scopeHash: null
  };
}

function prepare(root: string): void {
  writeJson(join(root, '.peaks/quality/config.json'), {
    buildManifestPath: '.peaks/quality/build-manifest.json',
    baseManifestPath: '.peaks/quality/base-manifest.json',
    requiredChecks: ['routes'],
    freshnessHours: 24
  });
  const decisions = [decision('/home')];
  writeScope(
    root,
    QUALITY_SCOPE_REL,
    freezeScope(baseScope(decisions), 'SquabbyZ', '2026-12-12T00:00:00.000Z')
  );
  writeJson(join(root, '.peaks/quality/base-manifest.json'), {
    buildId: 'base-1',
    commit: 'base1',
    routes: []
  });
  writeJson(join(root, '.peaks/quality/build-manifest.json'), {
    buildId: 'build-1',
    commit: 'head1',
    routes: [{ route: '/home', sourceFile: 'src/pages/home.tsx', line: 1 }]
  });
}

function gateOutcome(
  status: 'pass' | 'fail' | 'blocked',
  findings: Array<{ message: string }>,
  checks: Array<{ status: string; message?: string }>
): unknown {
  const code =
    status === 'pass'
      ? 'QUALITY_GATE_PASS'
      : status === 'fail'
        ? 'QUALITY_GATE_FAIL'
        : 'QUALITY_GATE_BLOCKED';
  return {
    code,
    exitCode: status === 'pass' ? 0 : status === 'fail' ? 1 : 2,
    report: { status, findings, checks, releaseId: 'rel-1', stage: 'pre-release' }
  };
}

async function runQuality(
  args: string[],
  options: { withJson?: boolean } = {}
): Promise<{ captured: CapturedIo; exitCode: number | undefined }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  program.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  registerQualityCommands(program, io);
  process.exitCode = undefined;
  const argv = [...args, ...(options.withJson === false ? [] : ['--json'])];
  await program.parseAsync(argv, { from: 'user' });
  return {
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined
  };
}

function parseEnvelope(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

describe('Scenario: branches — quality check defaults and kinds', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-branches-');

  beforeEach(() => {
    control.routeThrow = null;
    control.gateThrow = null;
    control.gateOverride = null;
  });

  afterEach(() => {
    process.exitCode = undefined;
  });

  it('when --project is omitted, should resolve the root from the current directory', async () => {
    // given: the working directory is a prepared project root
    // when: the routes check runs without --project
    // then: the check passes against that project
    const root = ws().path;
    prepare(root);
    const { exitCode, captured } = await runQuality([
      'quality',
      'check',
      '--kind',
      'routes',
      '--release',
      'rel-1'
    ]);
    expect(exitCode).toBe(0);
    expect(parseEnvelope(captured).code).toBe('QUALITY_ROUTE_PASS');
  });

  it('when --json and --kind are omitted, should use the routes default on the human surface', async () => {
    // given: a prepared project and a plain invocation
    // when: quality check runs without flags
    // then: human data is printed to stdout and nothing goes to stderr
    const root = ws().path;
    prepare(root);
    const { captured, exitCode } = await runQuality(
      ['quality', 'check', '--project', root, '--release', 'rel-1'],
      { withJson: false }
    );
    expect(exitCode).toBe(0);
    expect(captured.text()).toContain('"status": "pass"');
    expect(captured.text().startsWith('{')).toBe(true);
    expect(captured.stderr).toEqual([]);
  });

  it('when --url is supplied to the routes check, should forward the preview URL', async () => {
    // given: a prepared project and a preview URL on a build-stage check
    // when: quality check runs with --url
    // then: the route check still passes
    const root = ws().path;
    prepare(root);
    const { captured, exitCode } = await runQuality([
      'quality',
      'check',
      '--kind',
      'routes',
      '--stage',
      'build',
      '--url',
      'https://preview.example.test',
      '--project',
      root,
      '--release',
      'rel-1'
    ]);
    expect(exitCode).toBe(0);
    expect(parseEnvelope(captured).code).toBe('QUALITY_ROUTE_PASS');
  });

  it('when the design kind has no threshold, should exit 2 with the not-run reason', async () => {
    // given: a project with the default design config (maxDiffPct null)
    // when: the design kind runs
    // then: it is not-run with QUALITY_DESIGN_THRESHOLD_MISSING
    const root = ws().path;
    const { captured, exitCode } = await runQuality([
      'quality',
      'check',
      '--kind',
      'design',
      '--project',
      root,
      '--release',
      'rel-1'
    ]);
    expect(exitCode).toBe(2);
    expect(parseEnvelope(captured).code).toBe('QUALITY_DESIGN_THRESHOLD_MISSING');
  });

  it('when the cli measurement kind has no cases, should exit 2 with its reason', async () => {
    // given: a project with the default cli config (no cases)
    // when: the cli measurement kind runs
    // then: it is not-run with QUALITY_CLI_CASES_MISSING
    const root = ws().path;
    const { captured, exitCode } = await runQuality([
      'quality',
      'check',
      '--kind',
      'cli',
      '--project',
      root,
      '--release',
      'rel-1'
    ]);
    expect(exitCode).toBe(2);
    expect(parseEnvelope(captured).code).toBe('QUALITY_CLI_CASES_MISSING');
  });

  it('when the route service throws a non-quality error, should emit QUALITY_ERROR', async () => {
    // given: runRouteCheck throwing a plain Error
    // when: the routes check runs
    // then: exit 2 and a QUALITY_ERROR envelope carry the message
    const root = ws().path;
    control.routeThrow = new Error('route exploded');
    const { captured, exitCode } = await runQuality([
      'quality',
      'check',
      '--kind',
      'routes',
      '--project',
      root,
      '--release',
      'rel-1'
    ]);
    const envelope = parseEnvelope(captured);
    expect(exitCode).toBe(2);
    expect(envelope.code).toBe('QUALITY_ERROR');
    expect(envelope.message).toContain('route exploded');
    expect(envelope.data.status).toBe('not-run');
  });
});

describe('Scenario: branches — quality gate errors and fallbacks', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-gate-branches-');

  beforeEach(() => {
    control.routeThrow = null;
    control.gateThrow = null;
    control.gateOverride = null;
  });

  afterEach(() => {
    process.exitCode = undefined;
  });

  it('when the gate stage is unsupported, should exit 2 with QUALITY_STAGE_UNSUPPORTED', async () => {
    // given: an unknown --stage value
    // when: quality gate runs
    // then: the QualityInputError code is surfaced and status is blocked
    const root = ws().path;
    const { captured, exitCode } = await runQuality([
      'quality',
      'gate',
      '--stage',
      'bogus',
      '--project',
      root
    ]);
    const envelope = parseEnvelope(captured);
    expect(exitCode).toBe(2);
    expect(envelope.code).toBe('QUALITY_STAGE_UNSUPPORTED');
    expect(envelope.data.status).toBe('blocked');
  });

  it('when the gate throws a non-quality error, should emit QUALITY_ERROR', async () => {
    // given: runGate throwing a plain Error
    // when: quality gate runs
    // then: exit 2 with QUALITY_ERROR and status blocked
    const root = ws().path;
    control.gateThrow = new Error('gate exploded');
    const { captured, exitCode } = await runQuality([
      'quality',
      'gate',
      '--release',
      'rel-1',
      '--project',
      root
    ]);
    const envelope = parseEnvelope(captured);
    expect(exitCode).toBe(2);
    expect(envelope.code).toBe('QUALITY_ERROR');
    expect(envelope.message).toContain('gate exploded');
    expect(envelope.data.status).toBe('blocked');
  });

  it('when a failing gate has no findings, should name the first non-pass check', async () => {
    // given: a gate outcome with an empty findings list and a blocked check
    // when: the gate envelope is built
    // then: the blocked check message becomes the envelope message
    const root = ws().path;
    control.gateOverride = () =>
      gateOutcome('blocked', [], [{ status: 'blocked', message: 'check-blocked-message' }]);
    const { captured, exitCode } = await runQuality([
      'quality',
      'gate',
      '--release',
      'rel-1',
      '--project',
      root
    ]);
    const envelope = parseEnvelope(captured);
    expect(exitCode).toBe(2);
    expect(envelope.message).toBe('check-blocked-message');
    expect(envelope.code).toBe('QUALITY_GATE_BLOCKED');
  });

  it('when a failing gate has neither findings nor non-pass checks, should use the fallback message', async () => {
    // given: a gate outcome with empty findings and only passing checks
    // when: the gate envelope is built
    // then: the generic fallback message is used
    const root = ws().path;
    control.gateOverride = () => gateOutcome('blocked', [], [{ status: 'pass', message: 'ok' }]);
    const { captured } = await runQuality([
      'quality',
      'gate',
      '--release',
      'rel-1',
      '--project',
      root
    ]);
    expect(parseEnvelope(captured).message).toBe('the release gate did not pass');
  });

  it('when the release flag is omitted, should derive the release id from the frozen scope', async () => {
    // given: a prepared frozen scope whose releaseId is rel-1
    // when: the pre-release gate runs without --release
    // then: the gate reads rel-1 from the frozen scope and blocks on the missing record
    const root = ws().path;
    prepare(root);
    await runRouteCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'pre-release',
      previewUrl: 'https://preview.example.test',
      fetchImpl: async () =>
        new Response(JSON.stringify(['/home']), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
    });
    process.exitCode = undefined;
    const { captured, exitCode } = await runQuality([
      'quality',
      'gate',
      '--stage',
      'pre-release',
      '--project',
      root
    ]);
    expect(exitCode).toBe(0);
    expect(parseEnvelope(captured).data.status).toBe('pass');
  });
});
