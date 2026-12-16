// tests/unit/services/quality/toolchain-clipy-screen.test.ts
//
// The Clipy screen-evidence adapter (`peaks quality screen`): every cloud
// action needs --allow-external before anything spawns, the local bundle read
// needs no consent, argument validation refuses injected or escaping values,
// each action writes its own raw-output and evidence files, a missing key maps
// to QUALITY_SCREEN_AUTH_REQUIRED, and the real installed Clipy CLI reads a
// local bundle end to end.
//
// Dimensions covered:
//   - behavior:    consent, validation, auth failure, evidence documents
//   - render:      the argv each action builds and the evidence file names
//   - integration: the real @clipy/cli reads a local AREC bundle on disk
//   - a11y:        omitted — the CLI envelope is asserted in the CLI test

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  buildToolArgs,
  runQualityTool,
  type ToolRunDependencies
} from '~/src/services/quality/quality-tool-adapters.js';
import { QUALITY_TOOL_DEFINITIONS } from '~/src/services/quality/quality-tool-registry.js';
import { QualityInputError } from '~/src/services/quality/quality-types.js';
import type {
  ToolProbeDependencies,
  ToolProbeResult,
  ToolProcessRunner
} from '~/src/services/quality/quality-tool-types.js';

declareDimensions(
  'tests/unit/services/quality/toolchain-clipy-screen.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'the CLI envelope is asserted in the quality toolchain CLI test' }]
);

const NOW = '2026-12-16T00:00:00.000Z';
const ws = withTmpWorkspacePerTest('peaks-quality-clipy-screen-');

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
    return { exitCode: result.exitCode, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
  };
  return { runner, calls };
}

function fakeDeps(result: {
  exitCode: number | null;
  stdout?: string;
  stderr?: string;
}): ToolRunDependencies {
  // given: probe answers pinned versions and a runner that returns `result`
  return { probe: probes(), runner: runnerOf(result).runner };
}

describe('(behavior) consent and validation gate every Clipy screen run', () => {
  it('when a cloud screen action has no --allow-external, should block before spawning', async () => {
    // given: a transcript read of a recording with no consent
    // when: the Clipy adapter runs
    // then: it is blocked with the consent code and the runner is never called
    const { runner, calls } = runnerOf({ exitCode: 0 });
    const report = await runQualityTool({
      id: 'clipy',
      projectRoot: root(),
      options: { screenAction: 'transcript', recording: 'rec-1' },
      dependencies: { probe: probes(), runner }
    });
    expect(report.status).toBe('blocked');
    expect(report.reasonCode).toBe('QUALITY_TOOL_EXTERNAL_CONSENT_REQUIRED');
    expect(calls).toEqual([]);
  });

  it('when the local bundle read runs without consent, should pass and spawn once', async () => {
    // given: a local AREC bundle inside the project and a runner that exits 0
    // when: context-read runs without --allow-external
    // then: the local read is exempt from consent and its output is written on disk
    const bundleDir = join(root(), 'bundle');
    mkdirSync(bundleDir, { recursive: true });
    writeFileSync(join(bundleDir, 'recording.arec'), '# Local bundle\n', 'utf8');
    const { runner, calls } = runnerOf({ exitCode: 0, stdout: '# Local bundle\n' });
    const report = await runQualityTool({
      id: 'clipy',
      projectRoot: root(),
      options: { screenAction: 'context-read', bundlePath: 'bundle/recording.arec' },
      dependencies: { probe: probes(), runner }
    });
    expect(report.status).toBe('pass');
    expect(report.tool).toEqual({ id: 'clipy', version: '0.24.0' });
    expect(report.screen).toEqual({ action: 'context-read', subject: 'recording.arec' });
    expect(calls[0]?.slice(1)).toEqual([
      'context',
      'read',
      resolve(root(), 'bundle/recording.arec')
    ]);
    expect(report.outputPath).toBe(
      report.evidencePath?.replace(
        'tool-clipy-context-read-recording.arec.json',
        'clipy/context-read-recording.arec.txt'
      )
    );
  });

  it('when a recording value tries to inject a flag, should refuse the run', async () => {
    // given: a recording value starting with a dash
    // when: the adapter validates the options
    // then: a QualityInputError refuses it and nothing spawns
    const { runner, calls } = runnerOf({ exitCode: 0 });
    await expect(
      runQualityTool({
        id: 'clipy',
        projectRoot: root(),
        options: {
          screenAction: 'recheck',
          recording: '--allow-destructive',
          url: 'https://example.com',
          allowExternal: true
        },
        dependencies: { probe: probes(), runner }
      })
    ).rejects.toBeInstanceOf(QualityInputError);
    expect(calls).toEqual([]);
  });

  it('when a recheck URL is not http(s), should refuse the run', async () => {
    // given: a recheck with a javascript URL
    // when: the adapter validates the options
    // then: a QualityInputError refuses the URL before Chrome is driven
    await expect(
      runQualityTool({
        id: 'clipy',
        projectRoot: root(),
        options: {
          screenAction: 'recheck',
          recording: 'rec-1',
          url: 'javascript:alert(1)',
          allowExternal: true
        },
        dependencies: fakeDeps({ exitCode: 0 })
      })
    ).rejects.toBeInstanceOf(QualityInputError);
  });

  it('when an option belongs to another action, should refuse the run', async () => {
    // given: --marks-only on the diagnostics action
    // when: the adapter validates the options
    // then: the unsupported option is refused
    await expect(
      runQualityTool({
        id: 'clipy',
        projectRoot: root(),
        options: {
          screenAction: 'diagnostics',
          recording: 'rec-1',
          marksOnly: true,
          allowExternal: true
        },
        dependencies: fakeDeps({ exitCode: 0 })
      })
    ).rejects.toBeInstanceOf(QualityInputError);
  });

  it('when the local bundle path escapes the project, should refuse the run', () => {
    // given: a bundle path outside the project root
    // when: the argv is built
    // then: a QualityInputError refuses the escaping path
    expect(() =>
      buildToolArgs('clipy', root(), {
        screenAction: 'context-read',
        bundlePath: '../outside.arec'
      })
    ).toThrow(QualityInputError);
  });

  it('when Clipy is not installed, should resolve NOT-RUN with the optional remediation', async () => {
    // given: a package probe that cannot find @clipy/cli
    // when: a screen action runs with consent
    // then: it is not-run with the missing-tool code and nothing spawns
    const { runner, calls } = runnerOf({ exitCode: 0 });
    const report = await runQualityTool({
      id: 'clipy',
      projectRoot: root(),
      options: { screenAction: 'list', allowExternal: true },
      dependencies: {
        probe: probes({ packageVersion: () => blocked('not installed') }),
        runner
      }
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_TOOL_MISSING');
    expect(report.message).toContain('optional');
    expect(calls).toEqual([]);
  });
});

describe('(behavior) a run writes per-action evidence and classifies failures', () => {
  it('when a cloud read succeeds, should record the action, subject and raw output path', async () => {
    // given: a consented transcript read whose runner exits 0 with JSON output
    // when: the Clipy adapter runs
    // then: the evidence document records the screen action and the raw output lands under clipy/
    const stdout = '{"segments":[]}';
    const { runner, calls } = runnerOf({ exitCode: 0, stdout });
    const report = await runQualityTool({
      id: 'clipy',
      projectRoot: root(),
      options: {
        screenAction: 'transcript',
        recording: 'rec-1',
        marksOnly: true,
        allowExternal: true
      },
      dependencies: { probe: probes(), runner }
    });
    expect(report.status).toBe('pass');
    expect(calls[0]?.slice(1)).toEqual(['transcript', 'rec-1', '--marks-only', '--json']);
    const evidence = JSON.parse(readFileSync(join(root(), report.evidencePath ?? ''), 'utf8')) as {
      tool: { id: string; version: string };
      screen: { action: string; subject: string | null };
    };
    expect(evidence.tool).toEqual({ id: 'clipy', version: '0.24.0' });
    expect(evidence.screen).toEqual({ action: 'transcript', subject: 'rec-1' });
    expect(readFileSync(join(root(), report.outputPath ?? ''), 'utf8')).toBe(stdout);
    expect(report.outputPath).toContain('/clipy/transcript-rec-1.txt');
  });

  it('when two actions read the same recording, should write separate output files', async () => {
    // given: a summary and a moments read of the same recording
    // when: both run with consent
    // then: neither overwrites the other's raw output or evidence document
    const summary = await runQualityTool({
      id: 'clipy',
      projectRoot: root(),
      options: { screenAction: 'summary', recording: 'rec-2', allowExternal: true },
      dependencies: fakeDeps({ exitCode: 0, stdout: '{"summary":"ok"}' })
    });
    const moments = await runQualityTool({
      id: 'clipy',
      projectRoot: root(),
      options: { screenAction: 'moments', recording: 'rec-2', allowExternal: true },
      dependencies: fakeDeps({ exitCode: 0, stdout: '{"moments":[]}' })
    });
    expect(summary.outputPath).not.toBe(moments.outputPath);
    expect(summary.evidencePath).not.toBe(moments.evidencePath);
    expect(readFileSync(join(root(), summary.outputPath ?? ''), 'utf8')).toContain('summary');
    expect(readFileSync(join(root(), moments.outputPath ?? ''), 'utf8')).toContain('moments');
  });

  it('when Clipy reports no signed-in session, should map to QUALITY_SCREEN_AUTH_REQUIRED', async () => {
    // given: a runner exiting 1 with Clipy's missing-credential message
    // when: a consented read runs
    // then: the reason code names auth and the message carries no secret material
    const report = await runQualityTool({
      id: 'clipy',
      projectRoot: root(),
      options: { screenAction: 'show', recording: 'rec-3', allowExternal: true },
      dependencies: fakeDeps({
        exitCode: 1,
        stderr: 'error: no API key. Run clipy login or set CLIPY_API_KEY=clipy_sk_live_secret.'
      })
    });
    expect(report.status).toBe('blocked');
    expect(report.reasonCode).toBe('QUALITY_SCREEN_AUTH_REQUIRED');
    expect(report.message).not.toContain('clipy_sk_live_secret');
    expect(report.message).toContain('signed-in');
  });

  it('when stored evidence came from another Clipy version, should refuse to reuse it', async () => {
    // given: stored tool evidence recorded by Clipy 0.23.0
    // when: the adapter is asked to reuse it with 0.24.0 installed
    // then: the status is not-run with the stale-evidence code and no spawn
    const path = '.peaks/_runtime/ci/quality/old-clipy.json';
    mkdirSync(join(root(), dirname(path)), { recursive: true });
    writeFileSync(
      join(root(), path),
      JSON.stringify({ tool: { id: 'clipy', version: '0.23.0' } }),
      'utf8'
    );
    const { runner, calls } = runnerOf({ exitCode: 0 });
    const report = await runQualityTool({
      id: 'clipy',
      projectRoot: root(),
      options: { screenAction: 'list', allowExternal: true, reuse: path },
      dependencies: { probe: probes(), runner }
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_TOOL_EVIDENCE_STALE');
    expect(calls).toEqual([]);
  });
});

describe('(render) every screen action builds a narrow argument array', () => {
  it('when diagnostics options are read, should forward only the allowed filter flags', () => {
    // given: a recording with errors, network and status filters
    // when: the argv is built
    // then: only those flags appear, followed by --json
    const args = buildToolArgs('clipy', root(), {
      screenAction: 'diagnostics',
      recording: 'rec-9',
      errorsOnly: true,
      networkOnly: true,
      httpStatus: '5xx'
    });
    expect(args).toEqual([
      'diagnostics',
      'rec-9',
      '--errors',
      '--network',
      '--status',
      '5xx',
      '--json'
    ]);
  });

  it('when recheck options are read, should forward the URL, --plan and --no-upload', () => {
    // given: a recheck with a plan-only local replay
    // when: the argv is built
    // then: the URL, both flags and --json are present in order
    const args = buildToolArgs('clipy', root(), {
      screenAction: 'recheck',
      recording: 'https://clipy.online/share/abc',
      url: 'https://staging.example.com',
      plan: true,
      noUpload: true
    });
    expect(args).toEqual([
      'recheck',
      'https://clipy.online/share/abc',
      '--url',
      'https://staging.example.com',
      '--plan',
      '--no-upload',
      '--json'
    ]);
  });

  it('when memory search or list options are read, should build their own subcommands', () => {
    // given: a memory search query and a recent list with a limit
    // when: each argv is built
    // then: memory search uses the two-word subcommand and list uses -n
    expect(
      buildToolArgs('clipy', root(), { screenAction: 'memory-search', query: 'checkout bug' })
    ).toEqual(['memory', 'search', 'checkout bug', '--json']);
    expect(buildToolArgs('clipy', root(), { screenAction: 'list', limit: 5 })).toEqual([
      'list',
      '-n',
      '5',
      '--json'
    ]);
  });
});

describe('(behavior) fresh reuse never overwrites its own evidence document', () => {
  it('when clipy reuses its own fresh evidence, should leave the original document intact', async () => {
    // given: a Clipy run that wrote its own evidence document and raw output path
    // when: the same action is asked to reuse that evidence document
    // then: it passes without spawning, and the original document bytes are unchanged
    const first = runnerOf({ exitCode: 0, stdout: '{"summary":"ok"}' });
    const created = await runQualityTool({
      id: 'clipy',
      projectRoot: root(),
      options: { screenAction: 'summary', recording: 'rec-own', allowExternal: true },
      dependencies: { probe: probes(), runner: first.runner }
    });
    const evidencePath = created.evidencePath ?? '';
    const evidenceFile = join(root(), evidencePath);
    const before = readFileSync(evidenceFile, 'utf8');
    const second = runnerOf({ exitCode: 0 });
    const report = await runQualityTool({
      id: 'clipy',
      projectRoot: root(),
      options: {
        screenAction: 'summary',
        recording: 'rec-own',
        allowExternal: true,
        reuse: evidencePath
      },
      dependencies: { probe: probes(), runner: second.runner }
    });
    expect(report.status).toBe('pass');
    expect(second.calls).toEqual([]);
    expect(readFileSync(evidenceFile, 'utf8')).toBe(before);
    expect(JSON.parse(before)).toMatchObject({
      status: 'pass',
      exitCode: 0,
      outputPath: created.outputPath
    });
  });
});

describe('(integration) the installed Clipy CLI reads a local bundle end to end', () => {
  it('when context-read points at a real local bundle, should pass and save its output', async () => {
    // given: a local AREC bundle file in the project
    // when: the real Clipy adapter runs with its real probe and runner
    // then: Clipy prints the bundle and the raw output is written to the evidence file
    const bundleDir = join(root(), 'local-bundle');
    mkdirSync(bundleDir, { recursive: true });
    writeFileSync(
      join(bundleDir, 'recording.arec'),
      '# Real Clipy read\n\n[00:00] hello evidence\n',
      'utf8'
    );
    const report = await runQualityTool({
      id: 'clipy',
      projectRoot: root(),
      options: { screenAction: 'context-read', bundlePath: 'local-bundle' }
    });
    expect(report.status).toBe('pass');
    expect(report.tool).toEqual({ id: 'clipy', version: '0.24.0' });
    expect(readFileSync(join(root(), report.outputPath ?? ''), 'utf8')).toContain('hello evidence');
  });
});
