// tests/unit/services/quality/toolchain.test.ts
//
// The toolchain adapters and the doctor: every wrapper passes on a successful
// runner and is NOT-RUN when its tool is missing or its evidence came from a
// different tool version; the doctor is READY only when every required tool is
// present and pinned; Playwright stays out of the runtime dependency map.
//
// Dimensions covered:
//   - behavior:    adapter pass / not-run / consent / stale-evidence outcomes
//   - render:      the doctor line and the argv each adapter builds
//   - integration: the real package.json and .npmrc on disk, and the evidence
//                  document the adapter writes
//   - a11y:        omitted — the CLI envelope is asserted in the CLI test

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  buildToolArgs,
  runQualityTool,
  toolEvidenceFreshness
} from '~/src/services/quality/quality-tool-adapters.js';
import { formatDoctorLine, runToolDoctor } from '~/src/services/quality/quality-tool-doctor.js';
import { resolvePackageRoot } from '~/src/services/quality/quality-tool-probe.js';
import { QUALITY_TOOL_DEFINITIONS } from '~/src/services/quality/quality-tool-registry.js';
import { QualityInputError } from '~/src/services/quality/quality-types.js';
import type {
  ToolProbeDependencies,
  ToolProbeResult,
  ToolProcessRunner
} from '~/src/services/quality/quality-tool-types.js';

declareDimensions(
  'tests/unit/services/quality/toolchain.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'the CLI envelope is asserted in the toolchain CLI test' }]
);

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const NOW = '2026-12-12T00:00:00.000Z';
const ws = withTmpWorkspacePerTest('peaks-quality-toolchain-');

function root(): string {
  return ws().path;
}

const PINNED: Readonly<Record<string, string>> = Object.fromEntries(
  QUALITY_TOOL_DEFINITIONS.filter(
    (tool) => tool.packageName !== undefined && tool.installVersion !== undefined
  ).map((tool) => [tool.packageName ?? '', tool.installVersion ?? ''])
);

function ok(version: string): ToolProbeResult {
  return { ok: true, version };
}

function blocked(reason: string): ToolProbeResult {
  return { ok: false, reason };
}

function probes(overrides: Partial<ToolProbeDependencies> = {}): ToolProbeDependencies {
  return {
    packageVersion: (name) => ok(PINNED[name] ?? '1.0.0'),
    commandVersion: () => ok('1.0.0'),
    chromeVersion: () => ok('120.0.0'),
    now: () => NOW,
    ...overrides
  };
}

function runnerOf(result: {
  readonly exitCode: number | null;
  readonly stdout?: string;
  readonly stderr?: string;
}): { readonly runner: ToolProcessRunner; readonly calls: string[][] } {
  const calls: string[][] = [];
  const runner: ToolProcessRunner = async (input) => {
    calls.push([...input.args]);
    return {
      exitCode: result.exitCode,
      stdout: result.stdout ?? '',
      stderr: result.stderr ?? ''
    };
  };
  return { runner, calls };
}

function writeEvidenceFile(relativePath: string, tool: { id: string; version: string }): void {
  mkdirSync(join(root(), dirname(relativePath)), { recursive: true });
  writeFileSync(join(root(), relativePath), JSON.stringify({ tool }), 'utf8');
}

function seedHoppscotchBin(): void {
  const pkgDir = join(root(), 'node_modules', '@hoppscotch', 'cli');
  mkdirSync(join(pkgDir, 'bin'), { recursive: true });
  writeFileSync(
    join(pkgDir, 'package.json'),
    JSON.stringify({ name: '@hoppscotch/cli', version: '0.31.4' }),
    'utf8'
  );
  writeFileSync(join(pkgDir, 'bin', 'hopp.js'), '#!/usr/bin/env node\n', 'utf8');
}

describe('(behavior) the doctor reports READY only for a complete, pinned toolchain', () => {
  it('when every required tool is present at its pin, should report READY', () => {
    // given: a probe that answers every package, command and Chrome
    // when: the doctor runs
    // then: the status is ready and every required row is ready
    const report = runToolDoctor({ dependencies: probes() });
    expect(report.status).toBe('ready');
    expect(
      report.rows.filter((row) => row.kind === 'required').every((row) => row.status === 'ready')
    ).toBe(true);
    expect(
      report.rows.filter((row) => row.kind === 'recipe').every((row) => row.status === 'not-run')
    ).toBe(true);
  });

  it('when the optional Hoppscotch add-on is missing, should stay READY and mark the row NOT-RUN', () => {
    // given: a probe that cannot find the optional Hoppscotch add-on
    // when: the doctor runs
    // then: the row is not-run with the install remediation and the doctor stays ready
    const dependencies = probes({
      packageVersion: (name) =>
        name === '@hoppscotch/cli' ? blocked('not installed') : ok(PINNED[name] ?? '1.0.0')
    });
    const report = runToolDoctor({ dependencies });
    const row = report.rows.find((candidate) => candidate.id === 'hoppscotch');
    expect(report.status).toBe('ready');
    expect(row?.status).toBe('not-run');
    expect(row?.remediation).toContain('optional');
    expect(row?.remediation).toContain('consent');
    expect(formatDoctorLine(row!)).toMatch(/^OPTIONAL hoppscotch/);
  });

  it('when a missing optional add-on sits beside a missing required tool, should not report READY', () => {
    // given: a probe that cannot find Hoppscotch or a required tool
    // when: the doctor runs
    // then: the aggregate is not-run, so a missing required tool still blocks
    const dependencies = probes({
      packageVersion: (name) =>
        name === '@hoppscotch/cli' || name === 'autocannon'
          ? blocked('not installed')
          : ok(PINNED[name] ?? '1.0.0')
    });
    const report = runToolDoctor({ dependencies });
    expect(report.status).toBe('not-run');
    expect(report.rows.find((row) => row.id === 'hoppscotch')?.status).toBe('not-run');
    expect(report.rows.find((row) => row.id === 'autocannon')?.status).toBe('blocked');
  });

  it('when an installed version differs from the pin, should report a not-run mismatch', () => {
    // given: a probe that reports Hoppscotch 0.30.0 instead of the pinned 0.31.4
    // when: the doctor runs
    // then: the optional row is not-run and names both versions
    const dependencies = probes({
      packageVersion: (name) =>
        name === '@hoppscotch/cli' ? ok('0.30.0') : ok(PINNED[name] ?? '1.0.0')
    });
    const report = runToolDoctor({ dependencies });
    const row = report.rows.find((candidate) => candidate.id === 'hoppscotch');
    expect(report.status).toBe('ready');
    expect(row?.status).toBe('not-run');
    expect(row?.remediation).toContain('0.30.0');
    expect(row?.remediation).toContain('0.31.4');
  });

  it('when Chrome is missing, should block Lighthouse but not the other required tools', () => {
    // given: a probe that finds every package but no Chrome
    // when: the doctor runs
    // then: only the Lighthouse row is blocked
    const report = runToolDoctor({
      dependencies: probes({ chromeVersion: () => blocked('no chrome') })
    });
    expect(report.status).toBe('not-run');
    expect(report.rows.find((row) => row.id === 'lighthouse')?.status).toBe('blocked');
    expect(report.rows.find((row) => row.id === 'autocannon')?.status).toBe('ready');
  });

  it('when an optional tool is missing, should stay READY and mark it OPTIONAL', () => {
    // given: a probe that cannot find jmeter
    // when: the doctor runs
    // then: the status stays ready and the optional row is not-run
    const report = runToolDoctor({
      dependencies: probes({
        commandVersion: (command) =>
          command[0] === 'jmeter' ? blocked('not installed') : ok('1.0.0')
      })
    });
    expect(report.status).toBe('ready');
    const jmeter = report.rows.find((row) => row.id === 'jmeter');
    expect(jmeter?.status).toBe('not-run');
    expect(formatDoctorLine(jmeter!)).toMatch(/^OPTIONAL jmeter/);
  });
});

describe('(behavior) every adapter passes, refuses, or is NOT-RUN', () => {
  it('when the Hoppscotch runner exits 0, should pass and write tool id plus version', async () => {
    // given: an installed Hoppscotch CLI and a runner that exits 0
    // when: the API adapter runs
    // then: the report passes and its evidence document records the tool version
    seedHoppscotchBin();
    const { runner, calls } = runnerOf({ exitCode: 0 });
    const report = await runQualityTool({
      id: 'hoppscotch',
      projectRoot: root(),
      options: { collection: 'collection.json' },
      dependencies: { probe: probes(), runner }
    });
    expect(report.status).toBe('pass');
    expect(report.tool).toEqual({ id: 'hoppscotch', version: '0.31.4' });
    expect(calls).toHaveLength(1);
    const evidencePath = report.evidencePath ?? '';
    const evidence = JSON.parse(readFileSync(join(root(), evidencePath), 'utf8')) as {
      tool: { id: string; version: string };
    };
    expect(evidence.tool).toEqual({ id: 'hoppscotch', version: '0.31.4' });
  });

  it('when the optional add-on is missing, should resolve NOT-RUN with its remediation', async () => {
    // given: a probe that cannot find Hoppscotch
    // when: the API adapter runs
    // then: it resolves not-run, names the missing code, prints the remediation and spawns nothing
    const { runner, calls } = runnerOf({ exitCode: 0 });
    const report = await runQualityTool({
      id: 'hoppscotch',
      projectRoot: root(),
      options: { collection: 'collection.json' },
      dependencies: { probe: probes({ packageVersion: () => blocked('not installed') }), runner }
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_TOOL_MISSING');
    expect(report.message).toContain('optional');
    expect(report.message).toContain('consent');
    expect(calls).toEqual([]);
  });

  it('when probe reports a version but the package bin is absent, should resolve NOT-RUN with QUALITY_TOOL_BIN_MISSING', async () => {
    // given: a probe reporting Hoppscotch 0.31.4 without any package binary on disk
    // when: the API adapter runs
    // then: it resolves not-run with QUALITY_TOOL_BIN_MISSING and spawns nothing
    const { runner, calls } = runnerOf({ exitCode: 0 });
    const report = await runQualityTool({
      id: 'hoppscotch',
      projectRoot: root(),
      options: { collection: 'collection.json' },
      dependencies: { probe: probes(), runner }
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_TOOL_BIN_MISSING');
    expect(calls).toEqual([]);
  });

  it('when an external runner has no consent, should block and never call it', async () => {
    // given: an installed e2e runner and no --allow-external
    // when: the e2e adapter runs
    // then: the status is blocked with the consent code and no process spawned
    const { runner, calls } = runnerOf({ exitCode: 0 });
    const report = await runQualityTool({
      id: 'e2e',
      projectRoot: root(),
      options: {},
      dependencies: { probe: probes(), runner }
    });
    expect(report.status).toBe('blocked');
    expect(report.reasonCode).toBe('QUALITY_TOOL_EXTERNAL_CONSENT_REQUIRED');
    expect(calls).toEqual([]);
  });

  it('when the e2e runner has consent and exits 0, should pass', async () => {
    // given: an installed e2e runner and explicit consent for this run
    // when: the e2e adapter runs
    // then: the report passes and the runner was called once
    const { runner, calls } = runnerOf({ exitCode: 0 });
    const report = await runQualityTool({
      id: 'e2e',
      projectRoot: root(),
      options: { allowExternal: true },
      dependencies: { probe: probes(), runner }
    });
    expect(report.status).toBe('pass');
    expect(calls).toHaveLength(1);
  });

  it('when a Midscene run has no consent, should block before any AI call', async () => {
    // given: an installed Midscene runner and no consent
    // when: the UI adapter runs
    // then: the status is blocked and the input was never executed
    const { runner, calls } = runnerOf({ exitCode: 0 });
    const report = await runQualityTool({
      id: 'midscene',
      projectRoot: root(),
      options: { input: 'case.yaml' },
      dependencies: { probe: probes(), runner }
    });
    expect(report.status).toBe('blocked');
    expect(report.reasonCode).toBe('QUALITY_TOOL_EXTERNAL_CONSENT_REQUIRED');
    expect(calls).toEqual([]);
  });

  it('when evidence came from another tool version, should refuse to reuse it', async () => {
    // given: stored evidence recorded by Hoppscotch 0.30.0
    // when: the adapter is asked to reuse it with 0.31.4 installed
    // then: the status is not-run with the stale-evidence code and no run
    writeEvidenceFile('.peaks/_runtime/ci/quality/old.json', {
      id: 'hoppscotch',
      version: '0.30.0'
    });
    const { runner, calls } = runnerOf({ exitCode: 0 });
    const report = await runQualityTool({
      id: 'hoppscotch',
      projectRoot: root(),
      options: { collection: 'collection.json', reuse: '.peaks/_runtime/ci/quality/old.json' },
      dependencies: { probe: probes(), runner }
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_TOOL_EVIDENCE_STALE');
    expect(calls).toEqual([]);
  });

  it('when evidence came from the same tool version, should reuse it without a run', async () => {
    // given: stored evidence recorded by Hoppscotch 0.31.4
    // when: the adapter is asked to reuse it
    // then: the status is pass and the runner is not called
    writeEvidenceFile('.peaks/_runtime/ci/quality/fresh.json', {
      id: 'hoppscotch',
      version: '0.31.4'
    });
    const { runner, calls } = runnerOf({ exitCode: 0 });
    const report = await runQualityTool({
      id: 'hoppscotch',
      projectRoot: root(),
      options: { collection: 'collection.json', reuse: '.peaks/_runtime/ci/quality/fresh.json' },
      dependencies: { probe: probes(), runner }
    });
    expect(report.status).toBe('pass');
    expect(calls).toEqual([]);
  });

  it('when an option is outside the adapter allowlist, should refuse the run', async () => {
    // given: the Hoppscotch wrapper and an e2e-only option
    // when: the adapter runs
    // then: a QualityInputError names the unsupported option
    const { runner } = runnerOf({ exitCode: 0 });
    await expect(
      runQualityTool({
        id: 'hoppscotch',
        projectRoot: root(),
        options: { collection: 'collection.json', headed: true },
        dependencies: { probe: probes(), runner }
      })
    ).rejects.toBeInstanceOf(QualityInputError);
  });

  it('when a collection path escapes the project, should refuse the run', async () => {
    // given: a collection path outside the project root
    // when: the adapter builds its arguments
    // then: a QualityInputError refuses the path
    const { runner } = runnerOf({ exitCode: 0 });
    await expect(
      runQualityTool({
        id: 'hoppscotch',
        projectRoot: root(),
        options: { collection: '../outside.json' },
        dependencies: { probe: probes(), runner }
      })
    ).rejects.toBeInstanceOf(QualityInputError);
  });

  it('when a stored tool id is missing, should call the evidence unknown, not fresh', () => {
    // given: a stored document with no tool id
    // when: freshness is compared with the current tool
    // then: the verdict is unknown, never fresh
    expect(toolEvidenceFreshness({}, { id: 'hoppscotch', version: '0.31.4' })).toBe('unknown');
  });
});

describe('(render) the adapters build a narrow, argument-array command line', () => {
  it('when the Hoppscotch options are read, should build test plus the allowed flags', () => {
    // given: collection, environment, junit and numeric options
    // when: the argv is built
    // then: only those flags appear, with project-absolute paths
    const args = buildToolArgs('hoppscotch', root(), {
      collection: 'collection.json',
      env: 'env.json',
      junit: 'junit.xml',
      delayMs: 10,
      iterations: 2
    });
    expect(args).toEqual([
      'test',
      resolve(root(), 'collection.json'),
      '-e',
      resolve(root(), 'env.json'),
      '--reporter-junit',
      resolve(root(), 'junit.xml'),
      '--delay',
      '10',
      '--iteration-count',
      '2'
    ]);
  });

  it('when the e2e options are read, should build run plus the selected filters', () => {
    // given: files, a config, grep, tag and headed
    // when: the argv is built
    // then: the filter flags are forwarded and no shell string is used
    const args = buildToolArgs('e2e', root(), {
      files: ['tests/signup.e2e.ts'],
      config: 'e2e.config.ts',
      grep: 'signup',
      tag: 'smoke',
      headed: true
    });
    expect(args).toContain('run');
    expect(args).toContain('--grep');
    expect(args).toContain('signup');
    expect(args).toContain('--tag');
    expect(args).toContain('--headed');
  });

  it('when the doctor row is ready, should start its line with READY', () => {
    // given: a ready doctor row
    // when: the line is formatted
    // then: the state prefix and the id lead the line
    expect(
      formatDoctorLine({
        id: 'autocannon',
        label: 'autocannon',
        kind: 'required',
        external: false,
        status: 'ready',
        version: '9.0.0',
        remediation: 'available'
      })
    ).toMatch(/^READY autocannon 9\.0\.0/);
  });
});

describe('(integration) the installed dependency posture', () => {
  it('when package.json is read, should omit heavy add-ons from runtime maps and keep required pins', () => {
    // given: the repository manifest
    // when: the dependency maps are read
    // then: heavy add-ons are absent from dependencies/optionalDependencies and required pins stay
    const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    expect(manifest.optionalDependencies?.['@hoppscotch/cli']).toBeUndefined();
    expect(manifest.optionalDependencies?.['artillery']).toBeUndefined();
    expect(manifest.optionalDependencies?.['designlang']).toBeUndefined();
    expect(manifest.dependencies?.['@hoppscotch/cli']).toBeUndefined();
    expect(manifest.dependencies?.['artillery']).toBeUndefined();
    expect(manifest.dependencies?.['designlang']).toBeUndefined();
    expect(manifest.devDependencies?.['designlang']).toBe('13.4.1');
    expect(manifest.dependencies?.['lighthouse']).toBe('13.8.0');
    expect(manifest.dependencies?.['autocannon']).toBe('9.0.0');
    expect(manifest.dependencies?.['e2e']).toBe('0.26.1');
    expect(manifest.dependencies?.['@midscene/test']).toBe('1.19.2');
    expect(manifest.dependencies?.['playwright']).toBeUndefined();
    expect(manifest.devDependencies?.['playwright']).toBeTruthy();
  });

  it('when an on-demand add-on is installed in projectRoot node_modules, should resolve it', () => {
    // given: a target project with an add-on under node_modules and another project without it
    // when: resolvePackageRoot walks from each projectRoot
    // then: the installed package dir resolves and the absent package stays not-ok
    const pkgDir = join(root(), 'node_modules', '@acme', 'ondemand-tool');
    mkdirSync(pkgDir, { recursive: true });
    writeFileSync(
      join(pkgDir, 'package.json'),
      JSON.stringify({ name: '@acme/ondemand-tool', version: '1.2.3' }),
      'utf8'
    );
    const resolved = resolvePackageRoot('@acme/ondemand-tool', join(root(), 'nested', 'app'));
    expect(resolved).toEqual({ ok: true, dir: pkgDir });
    const missing = resolvePackageRoot('@acme/not-installed-tool', root());
    expect(missing.ok).toBe(false);
  });

  it('when .npmrc is read, should keep peer auto-install off', () => {
    // given: the repository pnpm configuration
    // when: the peer setting is read
    // then: a missing peer cannot pull a browser or AI runtime into the tree
    const npmrc = readFileSync(join(REPO_ROOT, '.npmrc'), 'utf8');
    expect(npmrc).toContain('auto-install-peers=false');
  });
});
