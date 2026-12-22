// Shared fixtures for the bee-commands test files: a temp-workspace state db
// with a seeded bee_release row, peaks.bundle/1 manifest/tarball builders,
// and a Commander runner that captures IO.

import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';

import { makeCapturedIo } from '../../_setup/io.js';
import { registerBeeCommands } from '../../../../src/cli/commands/bee-commands.js';
import { openStateDb } from '../../../../src/services/skillhub/sqlite-store.js';
import { runTar } from '../../../../src/services/skillhub/tar-runtime.js';

export const SCHEMA_VERSIONS = {
  loop: 'peaks.loop/1',
  bee: 'peaks.bee/1',
  loop_bee_relation: 'peaks.loop-bee-relation/1',
  crystallization: 'peaks.crystallization/1'
};

export const EXCLUSION_MANIFEST = {
  private_run_state: 'excluded',
  personal_memory: 'excluded',
  state_db_rows: 'excluded'
};

export type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data?: Record<string, unknown>;
  warnings?: string[];
  nextActions?: string[];
};

export function seedBee(wsPath: string, id: number, shareable: 0 | 1 = 1): void {
  const db = openStateDb(join(wsPath, '.peaks', 'state.db'));
  try {
    db.prepare(
      `INSERT INTO bee_release
       (id, bee_name, version, source, archived_at, archived_by, shareable, desktop_visible)
       VALUES (?, ?, '0.1.0', 'user', '2026-01-01T00:00:00.000Z', 'user', ?, 1)`
    ).run(id, `bee-${id}`, shareable);
  } finally {
    db.close();
  }
}

export function buildManifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const beeEntry = {
    bee_release: {
      bee_name: 'fixture-bee',
      version: '0.1.0',
      shareable: 1,
      desktop_visible: 1,
      lifecycle_status: 'candidate'
    },
    manifest: {
      schema_version: 'peaks.bee/1',
      description: 'fixture',
      segments_json: ['scan'],
      promotion: 'manual',
      requires_human: 1,
      requires_smoke: 1
    },
    segments: [
      {
        segment_name: 'scan',
        inputs_json: '[]',
        outputs_json: '[]',
        side_effects: 'none'
      }
    ],
    files: [],
    changes: []
  };
  return {
    format_constant: 'peaks.bundle/1',
    format_version_major: 1,
    format_version_minor: 0,
    schema_versions: SCHEMA_VERSIONS,
    kind: 'bee',
    bee_release: beeEntry,
    related_bee_releases: [],
    loop_bee_relations: [],
    evidence_briefs: [],
    exclusion_manifest: EXCLUSION_MANIFEST,
    ...overrides
  };
}

export function makeBundle(wsPath: string, manifest: Record<string, unknown>): string {
  const stage = mkdtempSync(join(wsPath, 'stage-'));
  const outDir = mkdtempSync(join(wsPath, 'bundle-'));
  const out = join(outDir, 'bundle.tar.gz');
  writeFileSync(join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  runTar(['-czf', out, '-C', stage, '.']);
  return out;
}

export async function runBee(
  args: readonly string[],
  options: { existingParent?: boolean } = {}
): Promise<{
  stdout: string[];
  stderr: string[];
  exitCode: number;
  envelope: Envelope;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  if (options.existingParent === true) program.command('bee');
  registerBeeCommands(program, io);
  await program.parseAsync(['bee', ...args], { from: 'user' });
  const text = captured.stdout.join('\n');
  let envelope: Envelope = { ok: false, command: '' };
  try {
    envelope = JSON.parse(text) as Envelope;
  } catch {
    envelope = { ok: false, command: '' };
  }
  return {
    stdout: captured.stdout,
    stderr: captured.stderr,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0,
    envelope
  };
}
