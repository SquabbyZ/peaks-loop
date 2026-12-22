// tests/unit/cli/commands/sediment-release-commands.test.ts
//
// The retained-release `peaks skill sediment` verbs (`dispose`, `releases`,
// `release-show`, `release-diff`, `export`, `import`, `gc-blobs`) exercised
// directly against temp pool homes with real state.db / blob storage and the
// real tar binary for bundle round trips.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

import { parseFlags } from '../../../../src/cli/commands/sediment-argv-flags.js';
import type { SedimentContext } from '../../../../src/cli/commands/sediment-command-shared.js';
import {
  dispose,
  exportVerb,
  gcBlobsVerb,
  importVerb,
  releaseDiffVerb,
  releaseShow,
  releases
} from '../../../../src/cli/commands/sediment-release-commands.js';
import type { BeeManifest } from '../../../../src/services/sediment/types.js';

declareDimensions('tests/unit/cli/commands/sediment-release-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let ws: TmpWorkspace;
let stderr: string[];

beforeEach(() => {
  ws = useTmpWorkspace('peaks-sediment-release-');
  stderr = [];
  vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => {
    stderr.push(String(chunk));
    return true;
  }) as typeof process.stderr.write);
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanupTmpWorkspace();
});

function ctx(home: string, argv: string[]): SedimentContext {
  const { positional, flags } = parseFlags(argv);
  return { home, positional, flags };
}

function beeDir(home: string, name: string): string {
  return join(home, '.peaks', 'skills', 'bees', name);
}

function baseManifest(name: string, overrides: Partial<BeeManifest> = {}): BeeManifest {
  return {
    schemaVersion: 'peaks.bee/1',
    name,
    source: 'user',
    promotion_status: 'candidate',
    description: 'release test bee',
    segments: [],
    entrypoint: { preamble: `## ${name}`, refs: [] },
    promotion: { minCycles: 1, requiresHumanApproval: true, requiresSmokeTest: true },
    createdBy: 'llm',
    lastTouchedAt: new Date().toISOString(),
    ...overrides
  };
}

function writeBee(
  home: string,
  name: string,
  files: Record<string, string>,
  overrides: Partial<BeeManifest> = {}
): string {
  const dir = beeDir(home, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(baseManifest(name, overrides)), 'utf8');
  for (const [rel, content] of Object.entries(files)) {
    const file = join(dir, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content, 'utf8');
  }
  return dir;
}

function retainBee(home: string, name: string, version?: string): ReturnType<typeof dispose> {
  const argv = ['dispose', name, '--decision', 'retain'];
  if (version !== undefined) argv.push('--version', version);
  return dispose(ctx(home, argv));
}

describe('(behavior) dispose validation and user/system routing', () => {
  it('when dispose lacks a name or valid decision, should return the missing-argument errors', () => {
    // given: dispose invocations missing the name, decision or a valid decision
    // when: dispose runs for each
    // then: each returns its specific MISSING_ARG error
    expect(dispose(ctx(ws.path, ['dispose']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: dispose requires <name>'
    });
    expect(dispose(ctx(ws.path, ['dispose', 'bee-x']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: dispose requires --decision destroy|retain'
    });
    expect(dispose(ctx(ws.path, ['dispose', 'bee-x', '--decision', 'keep']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: dispose requires --decision destroy|retain'
    });
  });

  it('when dispose targets an unknown bee, should return BEE_NOT_FOUND', () => {
    // given: no manifest exists for bee-missing
    // when: dispose runs with decision destroy
    // then: BEE_NOT_FOUND is returned
    expect(dispose(ctx(ws.path, ['dispose', 'bee-missing', '--decision', 'destroy']))).toEqual({
      ok: false,
      error: 'BEE_NOT_FOUND'
    });
  });

  it('when dispose targets a system bee, should refuse retain but allow destroy', () => {
    // given: a system-sourced bee manifest
    // when: dispose runs with retain and then destroy
    // then: retain is refused and destroy reports systemDestroyed without deleting the dir
    const dir = writeBee(ws.path, 'bee-sys', { 'SKILL.md': '# sys\n' }, { source: 'system' });
    expect(dispose(ctx(ws.path, ['dispose', 'bee-sys', '--decision', 'retain']))).toEqual({
      ok: false,
      error: 'RETAIN_SYSTEM_REFUSED'
    });
    expect(dispose(ctx(ws.path, ['dispose', 'bee-sys', '--decision', 'destroy']))).toEqual({
      ok: true,
      data: { systemDestroyed: true }
    });
    expect(existsSync(dir)).toBe(true);
  });

  it('when dispose destroys a user bee, should remove its directory and rebuild the index', () => {
    // given: a user bee directory with a manifest
    // when: dispose runs with decision destroy
    // then: the directory is removed, the index is rebuilt and the path is reported
    const dir = writeBee(ws.path, 'bee-del', { 'SKILL.md': '# bye\n' });
    const result = dispose(ctx(ws.path, ['dispose', 'bee-del', '--decision', 'destroy']));
    expect(result).toEqual({ ok: true, data: { userDestroyed: true, path: dir } });
    expect(existsSync(dir)).toBe(false);
    expect(existsSync(join(ws.path, '.peaks', 'skills', 'index.json'))).toBe(true);
  });
});

describe('(integration) retain, list, show and diff', () => {
  it('when retain targets a missing scratch dir, should return SCRATCH_NOT_FOUND', () => {
    // given: an existing bee manifest and a nonexistent --scratch path
    // when: dispose retain runs with --scratch
    // then: the error names SCRATCH_NOT_FOUND
    writeBee(ws.path, 'bee-noscratch', { 'SKILL.md': '# x\n' });
    const missing = join(ws.path, 'no-scratch');
    expect(
      dispose(
        ctx(ws.path, ['dispose', 'bee-noscratch', '--decision', 'retain', '--scratch', missing])
      )
    ).toEqual({ ok: false, error: 'SCRATCH_NOT_FOUND' });
  });

  it('when retain runs without version or changelog, should capture the bee dir at 0.1.0', () => {
    // given: a user bee with SKILL.md and a script
    // when: dispose retain runs with defaults
    // then: version 0.1.0 is retained and its release row lists both files
    writeBee(ws.path, 'bee-r', {
      'SKILL.md': '# v1\n',
      'scripts/run.mjs': 'export const x = 1;\n'
    });
    expect(retainBee(ws.path, 'bee-r')).toEqual({
      ok: true,
      data: { retained: true, version: '0.1.0' }
    });
    const listed = releases(ctx(ws.path, ['releases', 'bee-r']));
    expect(listed.ok).toBe(true);
    const rows = listed.data as Array<{ version: string; source: string; archived_by: string }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ version: '0.1.0', source: 'user', archived_by: 'llm' });
  });

  it('when retain receives a positional version token, should resolve it and read a custom scratch dir', () => {
    // given: a bee manifest plus a separate scratch directory holding one markdown file
    // when: dispose retain passes the version as a positional token and --scratch
    // then: the release is retained under that version with only the scratch body
    writeBee(ws.path, 'bee-pos', { 'SKILL.md': '# bee\n' });
    const scratch = join(ws.path, 'scratch-dir');
    mkdirSync(scratch, { recursive: true });
    writeFileSync(join(scratch, 'SKILL.md'), '# from scratch\n', 'utf8');
    const result = dispose(
      ctx(ws.path, [
        'dispose',
        'bee-pos',
        '--decision',
        'retain',
        '--scratch',
        scratch,
        '--changelog',
        'scratch release',
        '0.9.0'
      ])
    );
    expect(result).toEqual({ ok: true, data: { retained: true, version: '0.9.0' } });
    const shown = releaseShow(ctx(ws.path, ['release-show', 'bee-pos', '--version', '0.9.0']));
    expect(shown.ok).toBe(true);
    const data = shown.data as {
      release: { changelog: string | null };
      files: Array<{ path: string; kind: string }>;
    };
    expect(data.release.changelog).toBe('scratch release');
    const files = data.files;
    expect(files.map((f) => f.path)).toEqual(['SKILL.md']);
    expect(files[0]?.kind).toBe('markdown');
  });

  it('when releases lacks a bee name, should return MISSING_ARG', () => {
    // given: a releases call without a bee name
    // when: releases runs
    // then: the missing bee-name error is returned
    expect(releases(ctx(ws.path, ['releases']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: releases requires <bee-name>'
    });
  });

  it('when release-show lacks arguments, should return MISSING_ARG', () => {
    // given: release-show without a name and without a version
    // when: releaseShow runs for each
    // then: both return the missing-argument error
    expect(releaseShow(ctx(ws.path, ['release-show']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: release-show requires <bee-name> and --version'
    });
    expect(releaseShow(ctx(ws.path, ['release-show', 'bee-r']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: release-show requires <bee-name> and --version'
    });
  });

  it('when release-show requests an absent version, should return VERSION_NOT_FOUND', () => {
    // given: an empty pool database
    // when: releaseShow asks for bee-r at version 1.0.0
    // then: VERSION_NOT_FOUND is returned
    expect(releaseShow(ctx(ws.path, ['release-show', 'bee-r', '--version', '1.0.0']))).toEqual({
      ok: false,
      error: 'VERSION_NOT_FOUND'
    });
  });

  it('when release-show uses the positional version fallback, should return the full release', () => {
    // given: a retained bee-r release at 0.1.0
    // when: releaseShow receives the version as a trailing positional token
    // then: it returns release, manifest, segments and files
    writeBee(ws.path, 'bee-r', { 'SKILL.md': '# v1\n' });
    retainBee(ws.path, 'bee-r');
    const shown = releaseShow(ctx(ws.path, ['release-show', 'bee-r', '0.1.0']));
    expect(shown.ok).toBe(true);
    const data = shown.data as {
      release: { version: string };
      manifest: { description: string };
      segments: unknown[];
      files: Array<{ path: string }>;
    };
    expect(data.release.version).toBe('0.1.0');
    expect(data.manifest.description).toBe('release test bee');
    expect(data.segments).toEqual([]);
    expect(data.files.map((f) => f.path)).toEqual(['SKILL.md']);
  });

  it('when release-diff lacks arguments, should return MISSING_ARG', () => {
    // given: release-diff invocations missing name, --from and --to
    // when: releaseDiffVerb runs for each
    // then: each returns the missing-argument error
    expect(releaseDiffVerb(ctx(ws.path, ['release-diff']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: release-diff requires <bee-name> and --from and --to'
    });
    expect(releaseDiffVerb(ctx(ws.path, ['release-diff', 'bee-r', '--to', '2.0.0']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: release-diff requires <bee-name> and --from and --to'
    });
    expect(releaseDiffVerb(ctx(ws.path, ['release-diff', 'bee-r', '--from', '1.0.0']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: release-diff requires <bee-name> and --from and --to'
    });
  });

  it('when release-diff targets a missing version, should return the service error text', () => {
    // given: an empty release database
    // when: releaseDiffVerb diffs 0.1.0 to 0.2.0
    // then: the error text VERSION_NOT_FOUND is returned
    expect(
      releaseDiffVerb(ctx(ws.path, ['release-diff', 'bee-r', '--from', '0.1.0', '--to', '0.2.0']))
    ).toEqual({ ok: false, error: 'VERSION_NOT_FOUND' });
  });

  it('when release-diff compares two retained versions, should report added, removed and modified', () => {
    // given: a bee retained at 0.1.0 and then retained at 0.2.0 with one file each changed
    // when: releaseDiffVerb diffs 0.1.0 to 0.2.0
    // then: the diff lists the added file, removed file and modified file
    writeBee(ws.path, 'bee-r', {
      'SKILL.md': 'v1\n',
      'references/old.md': 'old\n',
      'shared.txt': 'same\n'
    });
    retainBee(ws.path, 'bee-r', '0.1.0');
    const dir = beeDir(ws.path, 'bee-r');
    writeFileSync(join(dir, 'SKILL.md'), 'v2\n', 'utf8');
    rmSync(join(dir, 'references', 'old.md'));
    mkdirSync(join(dir, 'references'), { recursive: true });
    writeFileSync(join(dir, 'references', 'new.md'), 'new\n', 'utf8');
    retainBee(ws.path, 'bee-r', '0.2.0');
    const diff = releaseDiffVerb(
      ctx(ws.path, ['release-diff', 'bee-r', '--from', '0.1.0', '--to', '0.2.0'])
    );
    expect(diff).toEqual({
      ok: true,
      data: {
        added: ['references/new.md'],
        removed: ['references/old.md'],
        modified: ['SKILL.md']
      }
    });
  });
});

describe('(render) export, import and gc-blobs envelopes', () => {
  it('when export lacks arguments, should return MISSING_ARG', () => {
    // given: export invocations lacking name, version or --out
    // when: exportVerb runs for each
    // then: each returns the missing-argument error
    expect(exportVerb(ctx(ws.path, ['export']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: export requires <bee-name>, --version, --out'
    });
    expect(exportVerb(ctx(ws.path, ['export', 'bee-r', '--out', 'x.tar.gz']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: export requires <bee-name>, --version, --out'
    });
    expect(exportVerb(ctx(ws.path, ['export', 'bee-r', '--version', '0.1.0']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: export requires <bee-name>, --version, --out'
    });
  });

  it('when export targets a missing version, should return VERSION_NOT_FOUND', () => {
    // given: an empty pool database
    // when: exportVerb exports a nonexistent release
    // then: the service error VERSION_NOT_FOUND is surfaced
    const out = join(ws.path, 'missing.tar.gz');
    expect(
      exportVerb(ctx(ws.path, ['export', 'bee-r', '--version', '0.1.0', '--out', out]))
    ).toEqual({ ok: false, error: 'VERSION_NOT_FOUND' });
  });

  it('when export and import round-trip a bundle, should warn and land under the requested name', () => {
    // given: a retained release in one home and two fresh homes
    // when: exportVerb writes a bundle and importVerb imports it with and without --as
    // then: both imports land the release and deprecation warnings go to stderr
    writeBee(ws.path, 'bee-r', { 'SKILL.md': '# bundle\n' });
    retainBee(ws.path, 'bee-r', '0.1.0');
    const out = join(ws.path, 'bee-r.tar.gz');
    const exported = exportVerb(
      ctx(ws.path, ['export', 'bee-r', '--version', '0.1.0', '--out', out])
    );
    expect(exported).toEqual({ ok: true, data: { outPath: out } });
    expect(stderr.join('')).toContain("'peaks skill sediment export' is deprecated");

    const home2 = join(ws.path, 'home2');
    const imported = importVerb(ctx(home2, ['import', out, '--as', 'bee-copy']));
    expect(imported).toEqual({ ok: true, data: { asName: 'bee-copy' } });
    expect(stderr.join('')).toContain("'peaks skill sediment import' is deprecated");
    expect(releases(ctx(home2, ['releases', 'bee-copy'])).ok).toBe(true);
    expect(
      (releases(ctx(home2, ['releases', 'bee-copy'])).data as Array<{ version: string }>)[0]
        ?.version
    ).toBe('0.1.0');

    const home3 = join(ws.path, 'home3');
    const importedDefault = importVerb(ctx(home3, ['import', out, '--as', '']));
    expect(importedDefault).toEqual({ ok: true, data: { asName: 'bee-r.tar.gz' } });
    expect(
      (releases(ctx(home3, ['releases', 'bee-r'])).data as Array<{ version: string }>)[0]?.version
    ).toBe('0.1.0');
  });

  it('when import gets a missing argument or bundle, should return the matching errors', () => {
    // given: an import without a path and one pointing at a nonexistent file
    // when: importVerb runs for each
    // then: MISSING_ARG and BUNDLE_NOT_FOUND are returned
    expect(importVerb(ctx(ws.path, ['import']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: import requires <bundle-path>'
    });
    expect(importVerb(ctx(ws.path, ['import', join(ws.path, 'nope.tar.gz')]))).toEqual({
      ok: false,
      error: 'BUNDLE_NOT_FOUND'
    });
  });

  it('when import collides with an existing bee name, should surface IMPORT_NAME_COLLIDES', () => {
    // given: a bundle already imported under bee-copy
    // when: importVerb imports the same bundle twice under the same name
    // then: the second import returns the collision error text
    writeBee(ws.path, 'bee-r', { 'SKILL.md': '# bundle\n' });
    retainBee(ws.path, 'bee-r', '0.1.0');
    const out = join(ws.path, 'collide.tar.gz');
    exportVerb(ctx(ws.path, ['export', 'bee-r', '--version', '0.1.0', '--out', out]));
    const home2 = join(ws.path, 'home-collide');
    expect(importVerb(ctx(home2, ['import', out, '--as', 'bee-copy'])).ok).toBe(true);
    expect(importVerb(ctx(home2, ['import', out, '--as', 'bee-copy']))).toEqual({
      ok: false,
      error: 'IMPORT_NAME_COLLIDES'
    });
  });

  it('when gc-blobs runs on an empty pool, should return no removed blobs', () => {
    // given: a pool home with a state.db and no blobs directory
    // when: gcBlobsVerb runs
    // then: the envelope reports an empty removed list
    expect(gcBlobsVerb(ctx(ws.path, ['gc-blobs']))).toEqual({
      ok: true,
      data: { removed: [] }
    });
  });

  it('when gc-blobs previews then collects unreferenced blobs, should keep referenced and non-directory entries', () => {
    // given: a retained release blob, an orphan blob and a loose file under the blobs dir
    // when: gcBlobsVerb runs with --dry-run and then for real
    // then: only the orphan is reported and deleted, the referenced blob and loose file survive
    writeBee(ws.path, 'bee-gc', { 'SKILL.md': '# kept blob\n' });
    retainBee(ws.path, 'bee-gc', '0.1.0');
    const blobsDir = join(ws.path, '.peaks', 'skills', 'blobs');
    const referencedDirs = readdirSync(blobsDir).filter(
      (entry) => readdirSync(join(blobsDir, entry)).length > 0
    );
    const referencedDir = referencedDirs[0] as string;
    const referencedSha = readdirSync(join(blobsDir, referencedDir))[0] as string;
    const orphan = 'zzdeadbeef';
    mkdirSync(join(blobsDir, 'zz'), { recursive: true });
    writeFileSync(join(blobsDir, 'loose.txt'), 'x', 'utf8');
    writeFileSync(join(blobsDir, 'zz', orphan), 'orphan', 'utf8');
    const dry = gcBlobsVerb(ctx(ws.path, ['gc-blobs', '--dry-run']));
    expect(dry).toEqual({ ok: true, data: { removed: [orphan] } });
    expect(existsSync(join(blobsDir, 'zz', orphan))).toBe(true);
    const real = gcBlobsVerb(ctx(ws.path, ['gc-blobs']));
    expect(real).toEqual({ ok: true, data: { removed: [orphan] } });
    expect(existsSync(join(blobsDir, 'zz', orphan))).toBe(false);
    expect(existsSync(join(blobsDir, referencedDir, referencedSha))).toBe(true);
    expect(existsSync(join(blobsDir, 'loose.txt'))).toBe(true);
  });

  it('when gc-blobs hits an unreadable blobs path, should return the error text', () => {
    // given: a regular file where the blobs directory should be
    // when: gcBlobsVerb runs
    // then: readdir throws and the envelope carries the error text
    const badHome = join(ws.path, 'bad-home');
    const blobsPath = join(badHome, '.peaks', 'skills', 'blobs');
    mkdirSync(join(badHome, '.peaks', 'skills'), { recursive: true });
    writeFileSync(blobsPath, 'not a directory', 'utf8');
    const result = gcBlobsVerb(ctx(badHome, ['gc-blobs']));
    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
  });
});
