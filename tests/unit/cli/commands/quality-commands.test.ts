// tests/unit/cli/commands/quality-commands.test.ts
//
// The `peaks quality` CLI shim: exit codes, envelope codes, and the JSON shape a
// skill reads. Services are exercised over a throwaway project; the preview is
// injected only in the service arm.

import { afterEach, describe, expect, it } from 'vitest';
import { Command } from 'commander';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerQualityCommands } from '../../../../src/cli/commands/quality-commands.js';
import { freezeScope, writeScope } from '../../../../src/services/quality/quality-scope-io.js';
import { runRouteCheck } from '../../../../src/services/quality/quality-route-check.js';
import {
  QUALITY_SCOPE_REL,
  loadQualityConfig
} from '../../../../src/services/quality/quality-config.js';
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
    findings?: Array<{ ruleId: string; route: string }> | null;
    checks?: Array<{ checkId: string; status: string }>;
    scope?: { frozenBy: string | null };
  };
};

function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function decision(route: string, kind: RouteDecision['decision']): RouteDecision {
  return {
    route,
    decision: kind,
    basis: kind === 'in-test' ? 'requirement R-1 unaccepted' : 'fixture',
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

function prepare(root: string, routeDecisions: RouteDecision[]): void {
  writeJson(join(root, '.peaks/quality/config.json'), {
    buildManifestPath: '.peaks/quality/build-manifest.json',
    baseManifestPath: '.peaks/quality/base-manifest.json',
    requiredChecks: ['routes'],
    freshnessHours: 24
  });
  writeScope(
    root,
    QUALITY_SCOPE_REL,
    freezeScope(baseScope(routeDecisions), 'SquabbyZ', '2026-12-12T00:00:00.000Z')
  );
  writeJson(join(root, '.peaks/quality/base-manifest.json'), {
    buildId: 'base-1',
    commit: 'base1',
    routes: []
  });
  writeJson(join(root, '.peaks/quality/build-manifest.json'), {
    buildId: 'build-1',
    commit: 'head1',
    routes: routeDecisions.map((entry) => ({
      route: entry.route,
      sourceFile: entry.sourceFile ?? 'src/pages/x.tsx',
      line: 1
    }))
  });
}

async function runJson(
  root: string,
  args: string[]
): Promise<{ exitCode: number | undefined; parsed: Envelope }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  program.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  registerQualityCommands(program, io);
  await program.parseAsync([...args, '--project', root, '--json'], { from: 'user' });
  return {
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined,
    parsed: JSON.parse(captured.text()) as Envelope
  };
}

describe('peaks quality CLI', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-cli-');

  afterEach(() => {
    process.exitCode = undefined;
  });

  it('when the build matches the frozen scope, should exit 0 with QUALITY_ROUTE_PASS', async () => {
    // given: a clean frozen scope and matching build
    // when: the build-stage check runs with --json
    // then: exit 0 and the envelope names the pass
    const root = ws().path;
    prepare(root, [decision('/home', 'production')]);
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'check',
      '--kind',
      'routes',
      '--stage',
      'build',
      '--release',
      'rel-1'
    ]);
    expect(exitCode).toBe(0);
    expect(parsed.ok).toBe(true);
    expect(parsed.code).toBe('QUALITY_ROUTE_PASS');
    expect(parsed.data.status).toBe('pass');
    expect(parsed.data.findings).toEqual([]);
  });

  it('when --release is omitted, should derive the id from the frozen scope', async () => {
    // given: a frozen scope whose releaseId is rel-1
    // when: the literal AC-A-1 command runs without --release
    // then: the check still passes
    const root = ws().path;
    prepare(root, [decision('/home', 'production')]);
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'check',
      '--kind',
      'routes',
      '--stage',
      'build'
    ]);
    expect(exitCode).toBe(0);
    expect(parsed.code).toBe('QUALITY_ROUTE_PASS');
    expect(parsed.data.status).toBe('pass');
  });

  it('when a blocked route enters the build, should exit 1 with the finding', async () => {
    // given: a build containing a blocked route
    // when: the build-stage check runs
    // then: exit 1 and the finding names the route and rule
    const root = ws().path;
    prepare(root, [decision('/home', 'production'), decision('/beta/invite', 'blocked')]);
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'check',
      '--kind',
      'routes',
      '--stage',
      'build',
      '--release',
      'rel-1'
    ]);
    expect(exitCode).toBe(1);
    expect(parsed.code).toBe('QUALITY_ROUTE_FAIL');
    expect(parsed.data.findings?.[0]?.ruleId).toBe('QUALITY_ROUTE_NO_TICKET_BASIS');
    expect(parsed.data.findings?.[0]?.route).toBe('/beta/invite');
  });

  it('when a later-slice kind is requested, should exit 2 without pretending it ran', async () => {
    // given: the design-review kind, which this block does not implement
    // when: the check runs
    // then: exit 2 with a named unsupported-kind code
    const root = ws().path;
    prepare(root, [decision('/home', 'production')]);
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'check',
      '--kind',
      'design-review',
      '--stage',
      'build',
      '--release',
      'rel-1'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_KIND_UNSUPPORTED');
  });

  it('when the style check passes, should exit 0 with QUALITY_STYLE_PASS', async () => {
    // given: a component that uses tokens
    // when: `quality check --kind style` runs
    // then: exit 0 and the envelope names the style pass
    const root = ws().path;
    prepare(root, [decision('/home', 'production')]);
    writeJson(join(root, '.peaks/quality/config.json'), {
      style: { componentDirs: ['src/components'], styleDirs: [] }
    });
    mkdirSync(join(root, 'src/components'), { recursive: true });
    writeFileSync(
      join(root, 'src/components/Button.css'),
      '.button { color: var(--color-brand); }\n',
      'utf8'
    );
    const { exitCode, parsed } = await runJson(root, ['quality', 'check', '--kind', 'style']);
    expect(exitCode).toBe(0);
    expect(parsed.code).toBe('QUALITY_STYLE_PASS');
    expect(parsed.data.status).toBe('pass');
  });

  it('when the style check finds a literal, should exit 1 with QUALITY_STYLE_VIOLATIONS', async () => {
    // given: a component with a hardcoded color
    // when: `quality check --kind style` runs
    // then: exit 1 and the finding names the value
    const root = ws().path;
    prepare(root, [decision('/home', 'production')]);
    writeJson(join(root, '.peaks/quality/config.json'), {
      style: { componentDirs: ['src/components'], styleDirs: [] }
    });
    mkdirSync(join(root, 'src/components'), { recursive: true });
    writeFileSync(join(root, 'src/components/Button.css'), '.button { color: #ffffff; }\n', 'utf8');
    const { exitCode, parsed } = await runJson(root, ['quality', 'check', '--kind', 'style']);
    expect(exitCode).toBe(1);
    expect(parsed.code).toBe('QUALITY_STYLE_VIOLATIONS');
    expect(parsed.data.findings?.[0]?.ruleId).toBe('STYLE_HARDCODED_VALUE');
  });

  it('when the scope is missing, should exit 2 and report not-run', async () => {
    // given: a config but no frozen scope
    // when: the check runs
    // then: not-run, never a clean pass
    const root = ws().path;
    writeJson(join(root, '.peaks/quality/config.json'), {
      buildManifestPath: '.peaks/quality/build-manifest.json'
    });
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'check',
      '--kind',
      'routes',
      '--stage',
      'build'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_SCOPE_MISSING');
    expect(parsed.data.status).toBe('not-run');
    expect(parsed.data.findings).toBeNull();
  });

  it('when the pre-release stage has no URL, should exit 2', async () => {
    // given: a frozen scope and no preview URL
    // when: the pre-release check runs
    // then: the sentinel cannot run
    const root = ws().path;
    prepare(root, [decision('/home', 'production')]);
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'check',
      '--kind',
      'routes',
      '--stage',
      'pre-release',
      '--release',
      'rel-1'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_ROUTE_PREVIEW_URL_MISSING');
  });

  it('when only a build record exists, the pre-release gate should block', async () => {
    // given: a pass build-stage record but no pre-release record
    // when: the pre-release gate runs
    // then: exit 2 and the check is blocked as not run
    const root = ws().path;
    prepare(root, [decision('/home', 'production')]);
    await runJson(root, [
      'quality',
      'check',
      '--kind',
      'routes',
      '--stage',
      'build',
      '--release',
      'rel-1'
    ]);
    process.exitCode = undefined;
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'gate',
      '--release',
      'rel-1',
      '--stage',
      'pre-release'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.data.checks?.[0]?.status).toBe('blocked');
  });

  it('when a pre-release pass record exists, the gate should exit 0', async () => {
    // given: a pass pre-release record written by the service
    // when: the pre-release gate runs
    // then: exit 0 and status pass
    const root = ws().path;
    prepare(root, [decision('/home', 'production')]);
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
    const { exitCode, parsed } = await runJson(root, ['quality', 'gate', '--stage', 'pre-release']);
    expect(exitCode).toBe(0);
    expect(parsed.ok).toBe(true);
    expect(parsed.code).toBe('QUALITY_GATE_PASS');
    expect(parsed.data.status).toBe('pass');
  });

  it('when promotion has no gate artifact, should exit 2', async () => {
    // given: a frozen scope and no gate artifact
    // when: the promote gate runs
    // then: it refuses with the named missing-artifact code
    const root = ws().path;
    prepare(root, [decision('/home', 'production')]);
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'gate',
      '--release',
      'rel-1',
      '--stage',
      'promote'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_GATE_ARTIFACT_MISSING');
  });

  it('when a draft is unfrozen, scope freeze should write the confirmation', async () => {
    // given: an unconfirmed scope file
    // when: `quality scope freeze --by` runs
    // then: exit 0 and the file names the confirmer
    const root = ws().path;
    writeJson(join(root, '.peaks/quality/config.json'), {});
    writeScope(root, QUALITY_SCOPE_REL, baseScope([decision('/home', 'production')]));
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'scope',
      'freeze',
      '--by',
      'SquabbyZ'
    ]);
    expect(exitCode).toBe(0);
    expect(parsed.data.scope?.frozenBy).toBe('SquabbyZ');
    const written = JSON.parse(readFileSync(join(root, QUALITY_SCOPE_REL), 'utf8')) as {
      frozenBy: string;
    };
    expect(written.frozenBy).toBe('SquabbyZ');
  });

  it('when the test-case score passes, should exit 0 with QUALITY_TESTCASES_PASS', async () => {
    // given: a complete case table and the testcases kind
    // when: the check runs with --input
    // then: exit 0 and the envelope names the pass
    const root = ws().path;
    writeJson(join(root, '.peaks/quality/config.json'), { testCases: { threshold: 85 } });
    const header =
      'id | title | function point | preconditions | steps | test data | expected result | assertions | tags | priority | owner | cleanup | type | http status | business code | key fields';
    const row = (id: string, tags: string, code: string): string =>
      `| ${[id, `Case ${id}`, 'login', 'user exists', 'submit -> 200', 'user=alice', 'ok', `HTTP 200; business code = ${code}; data.token = present`, tags, 'P1', 'alice', 'none', 'api', '200', code, 'data.token'].join(' | ')} |`;
    writeFileSync(
      join(root, 'cases.md'),
      [
        `| ${header} |`,
        `| ${Array.from({ length: 16 }, () => '---').join(' | ')} |`,
        row('TC-C-P1', 'C01', '0'),
        row('TC-C-E1', 'C02', '1'),
        row('TC-C-E2', 'C03', '2'),
        row('TC-C-E3', 'C12', '3')
      ].join('\n'),
      'utf8'
    );
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'check',
      '--kind',
      'testcases',
      '--input',
      'cases.md',
      '--release',
      'rel-1'
    ]);
    expect(exitCode).toBe(0);
    expect(parsed.ok).toBe(true);
    expect(parsed.code).toBe('QUALITY_TESTCASES_PASS');
    expect(parsed.data.status).toBe('pass');
  });

  it('when the testcases kind has no --input, should exit 2', async () => {
    // given: the testcases kind without an input file
    // when: the check runs
    // then: it is not-run with the named missing-input code
    const root = ws().path;
    writeJson(join(root, '.peaks/quality/config.json'), { testCases: { threshold: 85 } });
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'check',
      '--kind',
      'testcases',
      '--release',
      'rel-1'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_TESTCASES_INPUT_MISSING');
  });
});
