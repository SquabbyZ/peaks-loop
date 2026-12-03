// tests/unit/cli/sediment-surface.test.ts
//
// The core `peaks skill sediment` surface, driven through the REAL registered
// program. These cases exist because each one was broken at the surface while
// the verb bodies themselves worked:
//
//   - `add-bee bee-x --segment s1` died at Commander with
//     `unknown option '--segment'` before the handler ran, because the
//     variadic command did not allow unknown options. Only `--` as a
//     separator worked.
//   - `add-bee` / `refine-bee` had no `--from`, so a bee body could not be
//     seeded from a directory.
//   - `dispose --decision retain` defaulted its scratch dir to
//     `<home>/scratch`, which usually does not exist, so a default retain
//     failed with SCRATCH_NOT_FOUND instead of capturing the bee dir.
//
// The safety concerns (symlink refusal, the explicit `--scratch` walk, and
// nested-manifest preservation) live in the sibling
// `sediment-surface-safety.test.ts` so each file stays inside the max-lines
// ratchet.
//
// The population is the CLI boundary: `createProgram()` + `parseAsync`, with a
// temp PEAKS_HOME per case (restored by `withEnv`) so nothing touches the real
// `~/.peaks`.
//
// Dimensions covered:
//   - behavior:    verb routing, manifest creation, --from copy
//   - render:      the JSON envelope and the --help text
//   - integration: the real pool/filesystem/state.db round trip
// Omitted:
//   - a11y: the CLI's human-visible failure text is not this file's surface;
//           the envelope shape under `render` covers the machine-readable one.

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo, withEnv, type CapturedIo } from '../_setup/io.js';

declareDimensions(
  'tests/unit/cli/sediment-surface.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'the envelope shape is asserted under render; no distinct a11y surface' }]
);

import { createProgram, __resetBootstrapForTests } from '~/src/cli/program';

/** Directories created by a case; removed in `afterEach`. */
const TEMP_DIRS: string[] = [];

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
  const home = makeTempDir('peaks-sediment-surface-');
  withEnv('PEAKS_HOME', home);
  // The JSONL logger resolves `homedir()`, not PEAKS_HOME; keep its writes
  // inside the temp tree too.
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

/** A bee body directory with the file kinds a retained release must capture. */
function makeBeeBody(): string {
  const dir = makeTempDir('peaks-bee-body-');
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  mkdirSync(join(dir, 'references'), { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), '# demo bee\n', 'utf8');
  writeFileSync(join(dir, 'scripts', 'score.mjs'), 'export const score = 1;\n', 'utf8');
  writeFileSync(join(dir, 'references', 'x.md'), '# reference\n', 'utf8');
  // A source manifest must never replace the pool's generated one.
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ name: 'source-should-lose' }), 'utf8');
  return dir;
}

/** Create bee-y from a body directory and retain version 0.1.0. */
async function addAndRetain(
  program: Command,
  captured: CapturedIo,
  version = '0.1.0',
  changelog?: string
): Promise<void> {
  const body = makeBeeBody();
  await program.parseAsync([
    'node',
    'peaks',
    'skill',
    'sediment',
    'add-bee',
    'bee-y',
    '--segment',
    's1',
    '--description',
    'demo bee',
    '--from',
    body
  ]);
  captured.stdout.length = 0;
  const retainArgs = [
    'node',
    'peaks',
    'skill',
    'sediment',
    'dispose',
    'bee-y',
    '--decision',
    'retain',
    '--version',
    version
  ];
  if (changelog !== undefined) retainArgs.push('--changelog', changelog);
  await program.parseAsync(retainArgs);
}

describe('Scenario: behavior — verb routing and bee creation', () => {
  it('should create the manifest when flags follow add-bee with no -- separator', async () => {
    // given: an isolated PEAKS_HOME and a generated-manifest request
    // when: add-bee runs with --segment and --description and no `--`
    // then: the manifest exists with the requested name, segment and description
    const { home, program, captured } = makeFixture();

    await program.parseAsync([
      'node',
      'peaks',
      'skill',
      'sediment',
      'add-bee',
      'bee-x',
      '--segment',
      's1',
      '--description',
      'demo bee'
    ]);

    expect(envelope(captured)).toEqual({ ok: true, data: null });
    const manifestPath = join(beeDir(home, 'bee-x'), 'manifest.json');
    expect(existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      name: string;
      description: string;
      segments: Array<{ name: string }>;
    };
    expect(manifest.name).toBe('bee-x');
    expect(manifest.description).toBe('demo bee');
    expect(manifest.segments.map((segment) => segment.name)).toEqual(['s1']);
  });

  it('should copy SKILL.md, scripts and references from --from without overwriting the manifest', async () => {
    // given: a bee body directory holding a SKILL.md, a script, a reference and a decoy manifest
    // when: add-bee receives that directory through --from
    // then: the body files land in the bee dir and the generated manifest wins
    const { home, program, captured } = makeFixture();
    const body = makeBeeBody();

    await program.parseAsync([
      'node',
      'peaks',
      'skill',
      'sediment',
      'add-bee',
      'bee-y',
      '--segment',
      's1',
      '--description',
      'demo bee',
      '--from',
      body
    ]);

    expect(envelope(captured).ok).toBe(true);
    const dir = beeDir(home, 'bee-y');
    expect(existsSync(join(dir, 'SKILL.md'))).toBe(true);
    expect(existsSync(join(dir, 'scripts', 'score.mjs'))).toBe(true);
    expect(existsSync(join(dir, 'references', 'x.md'))).toBe(true);
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as {
      name: string;
    };
    expect(manifest.name).toBe('bee-y');
  });

  it('should list the bee that add-bee created', async () => {
    // given: a bee created in the isolated pool
    // when: sediment list reads the pool
    // then: its entries contain that bee
    const { program, captured } = makeFixture();

    await program.parseAsync([
      'node',
      'peaks',
      'skill',
      'sediment',
      'add-bee',
      'bee-y',
      '--segment',
      's1',
      '--description',
      'demo bee'
    ]);
    captured.stdout.length = 0;

    await program.parseAsync(['node', 'peaks', 'skill', 'sediment', 'list']);

    const parsed = envelope(captured);
    expect(parsed.ok).toBe(true);
    const entries = parsed.data as Array<{ name: string }>;
    expect(entries.map((entry) => entry.name)).toContain('bee-y');
  });
});

describe('Scenario: render — help text and release view', () => {
  it('should advertise all 18 verbs and examples when --help runs', async () => {
    // given: the registered program
    // when: `peaks skill sediment --help` is parsed
    // then: the help text lists every verb and at least one example
    const { program, captured } = makeFixture();

    try {
      await program.parseAsync(['node', 'peaks', 'skill', 'sediment', '--help']);
    } catch {
      // Commander exits through `commander.helpDisplayed`; the text is captured.
    }

    const text = captured.text() + '\n' + captured.stderrText();
    for (const verb of [
      'add-segment',
      'add-bee',
      'refine-bee',
      'clone-bee',
      'promote',
      'retire',
      'dispose',
      'releases',
      'release-show',
      'release-diff',
      'export',
      'import',
      'gc-blobs',
      'list',
      'show',
      'search',
      'recent',
      'rebuild-index'
    ]) {
      expect(text).toContain(verb);
    }
    expect(text).toContain('Examples:');
  });

  it('should report scripts/score.mjs among the release files on release-show', async () => {
    // given: bee-y retained with a body that includes scripts/score.mjs
    // when: release-show asks for version 0.1.0
    // then: the recorded file paths include the script and exclude the top-level manifest
    const { program, captured } = makeFixture();

    await addAndRetain(program, captured);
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

    const parsed = envelope(captured);
    expect(parsed.ok).toBe(true);
    const data = parsed.data as { files: Array<{ path: string }> };
    const paths = data.files.map((file) => file.path);
    expect(paths).toContain('scripts/score.mjs');
    expect(paths).not.toContain('manifest.json');
  });
});

describe('Scenario: integration — retained release round trip', () => {
  it('should retain release 0.1.0 from the bee dir when --scratch is absent', async () => {
    // given: a bee with a body and no `<home>/scratch` directory
    // when: dispose --decision retain runs without --scratch
    // then: the release 0.1.0 exists and is readable through release-show
    const { program, captured } = makeFixture();

    await addAndRetain(program, captured);
    expect(envelope(captured)).toEqual({
      ok: true,
      data: { retained: true, version: '0.1.0' }
    });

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
    expect(envelope(captured).ok).toBe(true);
    const noChangelog = (envelope(captured).data as { release: { changelog: string | null } })
      .release;
    expect(noChangelog.changelog).toBeNull();
  });

  it('should honor a non-default --version when retaining', async () => {
    // given: a bee with a body and a request to retain version 0.2.0
    // when: dispose runs with --version 0.2.0 (the root --version option consumes the flag)
    // then: the retained release is 0.2.0, not the 0.1.0 default
    const { program, captured } = makeFixture();

    await addAndRetain(program, captured, '0.2.0');
    expect(envelope(captured)).toEqual({
      ok: true,
      data: { retained: true, version: '0.2.0' }
    });

    captured.stdout.length = 0;
    await program.parseAsync([
      'node',
      'peaks',
      'skill',
      'sediment',
      'release-show',
      'bee-y',
      '--version',
      '0.2.0'
    ]);
    expect(envelope(captured).ok).toBe(true);
  });

  it('should round-trip an explicit --changelog through release-show', async () => {
    // given: a bee-y release retained with a skill-quality changelog line
    // when: dispose retain carries --changelog and release-show reads that version
    // then: release.changelog is the exact string, spaces and parentheses intact
    const { program, captured } = makeFixture();
    const changelog = 'skill-quality 83.5 (rubric 2026-12-03)';

    await addAndRetain(program, captured, '0.1.0', changelog);
    expect(envelope(captured)).toEqual({
      ok: true,
      data: { retained: true, version: '0.1.0' }
    });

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
    const release = (envelope(captured).data as { release: { changelog: string | null } }).release;
    expect(release.changelog).toBe(changelog);
  });

  it('should export a retained release and import it as candidate', async () => {
    // given: a retained bee-y release and a project whose state.db mirrors the pool's
    // when: bee export writes a bundle, then bee import --as bee-copy reads it
    // then: the tarball exists and the import lands as candidate
    const { home, program, captured } = makeFixture();

    await addAndRetain(program, captured);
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
    const shown = envelope(captured).data as { release: { id: number } };
    const releaseId = shown.release.id;

    // `peaks bee export` reads `<project>/.peaks/state.db`; the sediment pool
    // keeps its db under `<home>/.peaks/skills/`. Mirror it into a project so
    // the exported release is the one retained above.
    const project = makeTempDir('peaks-sediment-project-');
    const projectPeaks = join(project, '.peaks');
    mkdirSync(projectPeaks, { recursive: true });
    const poolDir = join(home, '.peaks', 'skills');
    for (const suffix of ['', '-wal', '-shm']) {
      const source = join(poolDir, `state.db${suffix}`);
      if (existsSync(source)) cpSync(source, join(projectPeaks, `state.db${suffix}`));
    }
    cpSync(join(poolDir, 'blobs'), join(projectPeaks, 'blobs'), { recursive: true });

    const outPath = join(project, 'bee-y.tar.gz');
    captured.stdout.length = 0;
    await program.parseAsync([
      'node',
      'peaks',
      'bee',
      'export',
      '--bee',
      String(releaseId),
      '--out',
      outPath,
      '--project',
      project
    ]);
    expect(existsSync(outPath)).toBe(true);

    captured.stdout.length = 0;
    await program.parseAsync([
      'node',
      'peaks',
      'bee',
      'import',
      '--in',
      outPath,
      '--as',
      'bee-copy',
      '--project',
      project,
      '--json'
    ]);
    const imported = envelope(captured);
    expect(imported.ok).toBe(true);
    expect((imported.data as { importedAs: string }).importedAs).toBe('candidate');
  });
});
