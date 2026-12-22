// tests/unit/cli/commands/loop-import-command.test.ts
//
// `peaks loop import` through its registered Commander command: a real
// peaks.bundle/1 tarball imports as candidate (with and without `--as`), and
// each named refusal (major mismatch, schema-version mismatch, stable landing,
// malformed path) plus the generic failure envelope and non-JSON rendering.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { registerLoopImportCommand } from '../../../../src/cli/commands/loop-import-command.js';
import { runTar } from '../../../../src/services/skillhub/tar-runtime.js';
import { openStateDb } from '../../../../src/services/skillhub/sqlite-store.js';

declareDimensions('tests/unit/cli/commands/loop-import-command.test.ts', [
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
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

let ws: string;
let savedExitCode: string | number | null | undefined;

function makeLoopRelease(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'loop-origin',
    name: 'Origin Loop',
    scenario: 'Scenario',
    trigger_policy: 'Trigger',
    success_criteria: ['criterion'],
    interaction_policy: 'Human-NL-Choice-Only',
    feedback_policy: 'Feedback',
    evolution_policy: 'Evolution',
    evaluator_policy: ['evaluator'],
    lifecycle_status: 'candidate',
    version: '0.1.0',
    schema_version: 'peaks.loop/1',
    archived_at: '2026-01-01T00:00:00.000Z',
    ...overrides
  };
}

function makeManifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format_constant: 'peaks.bundle/1',
    format_version_major: 1,
    format_version_minor: 0,
    schema_versions: {
      loop: 'peaks.loop/1',
      bee: 'peaks.bee/1',
      loop_bee_relation: 'peaks.loop-bee-relation/1',
      crystallization: 'peaks.crystallization/1'
    },
    kind: 'loop',
    loop_release: makeLoopRelease(),
    related_bee_releases: [],
    loop_bee_relations: [],
    evidence_briefs: [],
    exclusion_manifest: {
      private_run_state: 'excluded',
      personal_memory: 'excluded',
      state_db_rows: 'excluded'
    },
    ...overrides
  };
}

function writeTarball(name: string, manifest: Record<string, unknown>): string {
  const stage = join(ws, `${name}.stage`);
  mkdirSync(stage, { recursive: true });
  writeFileSync(join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  const out = join(ws, `${name}.tar.gz`);
  runTar(['-czf', out, '-C', stage, '.']);
  return out;
}

function receiverRoot(name: string): string {
  const root = join(ws, name);
  mkdirSync(root, { recursive: true });
  return root;
}

async function runLoopImport(args: readonly string[]): Promise<{
  captured: CapturedIo;
  exitCode: number;
  envelope: Envelope | null;
}> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const loop = new Command('loop');
  registerLoopImportCommand(loop, io);
  await loop.parseAsync(['import', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  const raw = captured.text();
  const envelope = raw.trim().length > 0 ? (JSON.parse(raw) as Envelope) : null;
  return { captured, exitCode, envelope };
}

function loopRowExists(
  root: string,
  id: string
): { id: string; lifecycle_status: string } | undefined {
  const db = openStateDb(join(root, '.peaks', 'state.db'));
  try {
    return db.prepare('SELECT id, lifecycle_status FROM loop_release WHERE id = ?').get(id) as
      { id: string; lifecycle_status: string } | undefined;
  } finally {
    db.close();
  }
}

beforeEach(() => {
  ws = mkdtempSync(join(tmpdir(), 'peaks-loop-import-'));
  savedExitCode = process.exitCode;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  rmSync(ws, { recursive: true, force: true });
});

describe('(integration) loop import lands as candidate', () => {
  it('when a valid bundle is imported with --as into a project with .peaks, should rename and land as candidate', async () => {
    // given: a valid loop bundle and a receiver that already has a .peaks directory
    // when: loop import runs with --as loop-renamed
    // then: the release lands as candidate under the new id and the envelope reports it
    const bundle = writeTarball('renamed', makeManifest());
    const receiver = receiverRoot('receiver-renamed');
    mkdirSync(join(receiver, '.peaks'), { recursive: true });

    const run = await runLoopImport([
      '--in',
      bundle,
      '--project',
      receiver,
      '--as',
      'loop-renamed',
      '--json'
    ]);

    expect(run.exitCode).toBe(0);
    expect(run.envelope).toMatchObject({
      ok: true,
      command: 'loop.import',
      data: {
        assetId: 'loop-renamed',
        kind: 'loop',
        importedAs: 'candidate',
        warnings: [],
        evidenceBriefCount: 0
      },
      warnings: [],
      nextActions: [
        'Run an independent evaluation against this release before promoting; peaks loop promote refuses without an evolution_evaluation row.'
      ]
    });
    expect(loopRowExists(receiver, 'loop-renamed')).toEqual({
      id: 'loop-renamed',
      lifecycle_status: 'candidate'
    });
  });

  it('when a minor-version bundle is imported without --as, should create .peaks and flag the minor version', async () => {
    // given: a bundle with format_version_minor 1 and a fresh receiver project
    // when: loop import runs with only --in and --project
    // then: the original id lands and the minor-version warning is forwarded
    const bundle = writeTarball('minor', makeManifest({ format_version_minor: 1 }));
    const receiver = receiverRoot('receiver-minor');

    const run = await runLoopImport(['--in', bundle, '--project', receiver, '--json']);

    expect(run.exitCode).toBe(0);
    expect(run.envelope?.ok).toBe(true);
    expect(run.envelope?.data.assetId).toBe('loop-origin');
    expect(run.envelope?.warnings).toEqual([
      'minor-version=1; supported but flagging for awareness'
    ]);
    expect(run.envelope?.data.warnings).toEqual([
      'minor-version=1; supported but flagging for awareness'
    ]);
    expect(existsSync(join(receiver, '.peaks', 'state.db'))).toBe(true);
    expect(loopRowExists(receiver, 'loop-origin')?.lifecycle_status).toBe('candidate');
  });
});

describe('(behavior) loop import named refusals', () => {
  it('when the bundle major version is unsupported, should refuse SHARE_BUNDLE_MAJOR_VERSION_MISMATCH', async () => {
    // given: a bundle manifest declaring format_version_major 2
    // when: loop import runs with --json
    // then: the refusal carries the received major and the matching-reader hint
    const bundle = writeTarball('major', makeManifest({ format_version_major: 2 }));
    const receiver = receiverRoot('receiver-major');

    const run = await runLoopImport(['--in', bundle, '--project', receiver, '--json']);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'loop.import',
      code: 'SHARE_BUNDLE_MAJOR_VERSION_MISMATCH',
      data: { ok: false, receivedMajor: 2 },
      nextActions: [
        'Use the matching peaks.bundle/<major> reader; this peaks build only supports major=1.'
      ]
    });
  });

  it('when schema_versions is not a mapping, should refuse SHARE_BUNDLE_SCHEMA_VERSIONS_MISMATCH', async () => {
    // given: a bundle manifest whose schema_versions is null
    // when: loop import runs
    // then: the refusal names the schema-version mismatch
    const bundle = writeTarball('schema', makeManifest({ schema_versions: null }));
    const receiver = receiverRoot('receiver-schema');

    const run = await runLoopImport(['--in', bundle, '--project', receiver, '--json']);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'loop.import',
      code: 'SHARE_BUNDLE_SCHEMA_VERSIONS_MISMATCH',
      data: { ok: false },
      nextActions: [
        'Source bundle did not declare the canonical schema versions; refuse the bundle.'
      ]
    });
  });

  it('when the source release is stable, should refuse SHARE_BUNDLE_IMPORT_TO_STABLE_FORBIDDEN', async () => {
    // given: a bundle whose loop_release carries lifecycle_status stable
    // when: loop import runs
    // then: the refusal explains candidate-only landing
    const bundle = writeTarball(
      'stable',
      makeManifest({ loop_release: makeLoopRelease({ lifecycle_status: 'stable' }) })
    );
    const receiver = receiverRoot('receiver-stable');

    const run = await runLoopImport(['--in', bundle, '--project', receiver, '--json']);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'loop.import',
      code: 'SHARE_BUNDLE_IMPORT_TO_STABLE_FORBIDDEN',
      data: { ok: false },
      nextActions: [
        'Bundles always land as candidate; promotion to stable requires an evolution_evaluation row (AC-26).'
      ]
    });
  });

  it('when the bundle file does not exist, should refuse SHARE_BUNDLE_MALFORMED with the input path', async () => {
    // given: a missing bundle path inside a temp receiver
    // when: loop import runs against it
    // then: the malformed refusal reports the path and sets exit code 1
    const receiver = receiverRoot('receiver-malformed');
    const missing = join(ws, 'absent.tar.gz');

    const run = await runLoopImport(['--in', missing, '--project', receiver, '--json']);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'loop.import',
      code: 'SHARE_BUNDLE_MALFORMED',
      data: { ok: false, inPath: missing },
      nextActions: ['Re-export from the source via `peaks loop export`.']
    });
    expect(run.envelope?.message).toContain('bundle file not found');
  });

  it('when the import throws an unexpected error, should fail LOOP_IMPORT_FAILED', async () => {
    // given: a project root path that is actually a regular file
    // when: loop import tries to create .peaks under it
    // then: the generic failure envelope carries the input path
    const fileProject = join(ws, 'not-a-directory');
    writeFileSync(fileProject, 'plain file', 'utf8');
    const bundlePath = join(ws, 'whatever.tar.gz');

    const run = await runLoopImport(['--in', bundlePath, '--project', fileProject, '--json']);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'loop.import',
      code: 'LOOP_IMPORT_FAILED',
      data: { ok: false, inPath: bundlePath },
      nextActions: ['Verify the bundle path and integrity.']
    });
  });
});

describe('(render) loop import human-readable refusal', () => {
  it('when a refusal runs without --json, should print code, message and hint to stderr', async () => {
    // given: a bundle with an unsupported major version
    // when: loop import runs without --json
    // then: stderr carries the code line and hint and stdout stays empty
    const bundle = writeTarball('major-text', makeManifest({ format_version_major: 2 }));
    const receiver = receiverRoot('receiver-text');

    process.exitCode = 0;
    const { io, captured } = makeCapturedIo();
    const loop = new Command('loop');
    registerLoopImportCommand(loop, io);
    await loop.parseAsync(['import', '--in', bundle, '--project', receiver], { from: 'user' });

    expect(typeof process.exitCode === 'number' ? process.exitCode : 0).toBe(1);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain('SHARE_BUNDLE_MAJOR_VERSION_MISMATCH:');
    expect(captured.stderrText()).toContain(
      '- Use the matching peaks.bundle/<major> reader; this peaks build only supports major=1.'
    );
  });
});

describe('(a11y) loop import next-action guidance', () => {
  it('when an import succeeds, should tell the caller to evaluate before promoting', async () => {
    // given: a valid loop bundle and a fresh receiver
    // when: loop import runs with --json
    // then: the next action explains evaluation before promotion
    const bundle = writeTarball('a11y', makeManifest());
    const receiver = receiverRoot('receiver-a11y');

    const run = await runLoopImport(['--in', bundle, '--project', receiver, '--json']);

    expect(run.exitCode).toBe(0);
    expect(run.envelope?.nextActions[0]).toContain(
      'Run an independent evaluation against this release before promoting'
    );
  });
});
