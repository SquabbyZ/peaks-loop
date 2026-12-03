// tests/unit/cli/sediment-surface-safety.test.ts
//
// Safety guards of the `peaks skill sediment` surface, driven through the REAL
// registered program. They exist because a bee body is untrusted input:
//
//   - `--from` copies a caller-supplied tree. A symlink in it would let
//     `cpSync` (and the later release walk) read/archive bytes outside the bee,
//     so `copyBeeBody` refuses the whole tree with
//     `FROM_CONTAINS_SYMLINK: <relative path>`.
//   - An explicit `--scratch` dir is walked by `retainRelease`. The walk skips
//     symlink entries so an archived release never points outside its body.
//   - Only the TOP-LEVEL `manifest.json` is pool metadata. A nested
//     `references/manifest.json` is legitimate body content and must survive
//     both the copy and the retained release.
//
// The core surface lives in the sibling `sediment-surface.test.ts` so each file
// stays inside the max-lines ratchet.
//
// Dimensions covered:
//   - behavior:    refusal/copy outcomes of the guarded paths
//   - integration: the real pool/filesystem/state.db round trip
// Omitted:
//   - render: the release envelope is asserted inside `integration`
//   - a11y: the refusal text is asserted as an envelope field, not a human surface

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo, withEnv, type CapturedIo } from '../_setup/io.js';

declareDimensions(
  'tests/unit/cli/sediment-surface-safety.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the release envelope is asserted inside the integration case' },
    { dim: 'a11y', reason: 'the refusal is asserted as an envelope field, not a human surface' }
  ]
);

import { createProgram, __resetBootstrapForTests } from '~/src/cli/program';

/** Directories created by a case; removed in `afterEach`. */
const TEMP_DIRS: string[] = [];

/** Windows can create symlinks only with Developer Mode / elevation. Probe it. */
const canSymlink = ((): boolean => {
  const probe = mkdtempSync(join(tmpdir(), 'peaks-sediment-symlink-'));
  try {
    writeFileSync(join(probe, 'target.txt'), 'x', 'utf8');
    symlinkSync(join(probe, 'target.txt'), join(probe, 'link.txt'), 'file');
    return true;
  } catch {
    return false;
  } finally {
    rmSync(probe, { recursive: true, force: true });
  }
})();

afterEach(() => {
  for (const dir of TEMP_DIRS.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
  process.exitCode = 0;
});

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  TEMP_DIRS.push(dir);
  return dir;
}

/** A fresh PEAKS_HOME + program + captured IO, isolated to this test. */
function makeFixture(): { home: string; program: Command; captured: CapturedIo } {
  const home = makeTempDir('peaks-sediment-safety-');
  withEnv('PEAKS_HOME', home);
  withEnv('HOME', home);
  withEnv('USERPROFILE', home);
  withEnv('PEAKS_LOG_DATE_OVERRIDE', '2026-12-03');
  __resetBootstrapForTests();
  const { io, captured } = makeCapturedIo();
  return { home, program: createProgram(io), captured };
}

/** The pool's bee directory: `<home>/.peaks/skills/bees/<name>`. */
function beeDir(home: string, name: string): string {
  return join(home, '.peaks', 'skills', 'bees', name);
}

/** Parse the single-line JSON envelope the sediment command printed. */
function envelope(captured: CapturedIo): Record<string, unknown> {
  return JSON.parse(captured.text().trim()) as Record<string, unknown>;
}

/**
 * A body with BOTH a nested `references/manifest.json` (body content) and a
 * top-level `manifest.json` (pool metadata decoy).
 */
function makeSafetyBeeBody(): string {
  const dir = makeTempDir('peaks-safety-body-');
  mkdirSync(join(dir, 'references'), { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), '# safety bee\n', 'utf8');
  writeFileSync(
    join(dir, 'references', 'manifest.json'),
    JSON.stringify({ name: 'nested-body-file' }),
    'utf8'
  );
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ name: 'source-should-lose' }), 'utf8');
  return dir;
}

/** Create a bee from `body` through the real CLI. */
async function addBeeFrom(program: Command, name: string, body: string): Promise<void> {
  await program.parseAsync([
    'node',
    'peaks',
    'skill',
    'sediment',
    'add-bee',
    name,
    '--segment',
    's1',
    '--description',
    'safety bee',
    '--from',
    body
  ]);
}

describe('Scenario: behavior — symlink and manifest guards', () => {
  it.skipIf(!canSymlink)('should refuse a --from body that contains a symlink', async () => {
    // given: a body dir holding a symlink that points outside it
    // when: add-bee receives that directory through --from
    // then: the verb refuses with FROM_CONTAINS_SYMLINK and creates no bee
    const { home, program, captured } = makeFixture();
    const body = makeSafetyBeeBody();
    const outside = join(makeTempDir('peaks-outside-'), 'outside.md');
    writeFileSync(outside, 'outside the bee\n', 'utf8');
    symlinkSync(outside, join(body, 'linked.md'));

    await addBeeFrom(program, 'bee-z', body);

    const parsed = envelope(captured);
    expect(parsed.ok).toBe(false);
    expect(String(parsed.error)).toContain('FROM_CONTAINS_SYMLINK: linked.md');
    expect(existsSync(beeDir(home, 'bee-z'))).toBe(false);
  });

  it('should keep a nested references/manifest.json when --from copies a body', async () => {
    // given: a body dir with a nested references/manifest.json and a decoy top-level manifest
    // when: add-bee copies that directory through --from
    // then: the nested file survives and the generated manifest is the pool's
    const { home, program, captured } = makeFixture();
    const body = makeSafetyBeeBody();

    await addBeeFrom(program, 'bee-safe', body);

    expect(envelope(captured).ok).toBe(true);
    const dir = beeDir(home, 'bee-safe');
    expect(existsSync(join(dir, 'references', 'manifest.json'))).toBe(true);
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as {
      name: string;
    };
    expect(manifest.name).toBe('bee-safe');
  });
});

describe('Scenario: integration — release body guards', () => {
  it.skipIf(!canSymlink)(
    'should skip a symlink in an explicit --scratch dir when retaining',
    async () => {
      // given: a bee plus an explicit scratch dir with a real file and a symlink outside it
      // when: dispose retains with --scratch
      // then: the real file is recorded and the symlink is neither followed nor recorded
      const { program, captured } = makeFixture();
      const scratch = makeTempDir('peaks-scratch-');
      const outside = join(makeTempDir('peaks-outside-'), 'outside.md');
      writeFileSync(join(scratch, 'body.md'), '# body\n', 'utf8');
      writeFileSync(outside, 'outside the release\n', 'utf8');
      symlinkSync(outside, join(scratch, 'link.md'));

      await addBeeFrom(program, 'bee-y', makeSafetyBeeBody());
      captured.stdout.length = 0;
      await program.parseAsync([
        'node',
        'peaks',
        'skill',
        'sediment',
        'dispose',
        'bee-y',
        '--decision',
        'retain',
        '--version',
        '0.1.0',
        '--scratch',
        scratch
      ]);
      expect(envelope(captured).ok).toBe(true);

      captured.stdout.length = 0;
      await program.parseAsync([
        'node',
        'peaks',
        'skill',
        'sediment',
        'release-show',
        'bee-y',
        '--version',
        '0.1.0'
      ]);
      const data = envelope(captured).data as { files: Array<{ path: string }> };
      const paths = data.files.map((file) => file.path);
      expect(paths).toContain('body.md');
      expect(paths).not.toContain('link.md');
    }
  );

  it('should record a nested references/manifest.json in the retained release', async () => {
    // given: a bee created from a body with a nested references/manifest.json
    // when: it is retained from its own dir and release-show reads it
    // then: the nested manifest is a release file and the top-level one is not
    const { program, captured } = makeFixture();

    await addBeeFrom(program, 'bee-safe', makeSafetyBeeBody());
    captured.stdout.length = 0;
    await program.parseAsync([
      'node',
      'peaks',
      'skill',
      'sediment',
      'dispose',
      'bee-safe',
      '--decision',
      'retain',
      '--version',
      '0.1.0'
    ]);
    expect(envelope(captured).ok).toBe(true);

    captured.stdout.length = 0;
    await program.parseAsync([
      'node',
      'peaks',
      'skill',
      'sediment',
      'release-show',
      'bee-safe',
      '--version',
      '0.1.0'
    ]);
    const data = envelope(captured).data as { files: Array<{ path: string }> };
    const paths = data.files.map((file) => file.path);
    expect(paths).toContain('references/manifest.json');
    expect(paths).not.toContain('manifest.json');
  });
});
