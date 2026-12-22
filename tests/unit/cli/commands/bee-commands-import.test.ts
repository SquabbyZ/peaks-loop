// tests/unit/cli/commands/bee-commands-import.test.ts
//
// `peaks bee import`: valid bundle round-trips (with and without --as),
// every reader error branch (malformed, major mismatch, schema-version
// mismatch, import-to-stable forbidden, generic failure) and project-root
// fallbacks. Export coverage lives in bee-commands.test.ts.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import { openStateDb } from '../../../../src/services/skillhub/sqlite-store.js';
import { buildManifest, makeBundle, runBee } from './_bee-commands-fixture.js';

declareDimensions('tests/unit/cli/commands/bee-commands-import.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-bee-import-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

describe('Scenario: behavior — bee import', () => {
  it('when a valid bee bundle is imported, should land it as candidate with the evidence count', async () => {
    // given: a valid peaks.bundle/1 bee tarball
    // when: bee import runs with --json
    // then: the envelope reports candidate import and the db holds the bee row
    const bundle = makeBundle(ws.path, buildManifest());
    const { exitCode, envelope } = await runBee([
      'import',
      '--in',
      bundle,
      '--project',
      ws.path,
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'bee.import',
      data: {
        kind: 'bee',
        importedAs: 'candidate',
        warnings: [],
        evidenceBriefCount: 0
      }
    });
    const db = openStateDb(join(ws.path, '.peaks', 'state.db'));
    try {
      const row = db
        .prepare('SELECT bee_name FROM bee_release WHERE id = ?')
        .get(Number(envelope.data?.['assetId'])) as { bee_name?: string } | undefined;
      expect(row?.bee_name).toBe('fixture-bee');
    } finally {
      db.close();
    }
  });

  it('when --as is supplied, should rename the landed bee and surface minor-version warnings', async () => {
    // given: a bundle with format_version_minor 1, --as renamed-bee and an existing .peaks dir
    // when: bee import runs with --json
    // then: the db row uses the new name and the warning list flags the minor version
    mkdirSync(join(ws.path, '.peaks'), { recursive: true });
    const bundle = makeBundle(ws.path, buildManifest({ format_version_minor: 1 }));
    const { exitCode, envelope } = await runBee([
      'import',
      '--in',
      bundle,
      '--as',
      'renamed-bee',
      '--project',
      ws.path,
      '--json'
    ]);
    expect(exitCode).toBe(0);
    const warnings = envelope.data?.['warnings'] as string[];
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('minor-version=1');
    const db = openStateDb(join(ws.path, '.peaks', 'state.db'));
    try {
      const row = db
        .prepare('SELECT bee_name FROM bee_release WHERE id = ?')
        .get(Number(envelope.data?.['assetId'])) as { bee_name?: string } | undefined;
      expect(row?.bee_name).toBe('renamed-bee');
    } finally {
      db.close();
    }
  });

  it('when the input tarball is missing, should fail SHARE_BUNDLE_MALFORMED', async () => {
    // given: a nonexistent bundle path
    // when: bee import runs with --json
    // then: the failure envelope is SHARE_BUNDLE_MALFORMED with exit 1
    const missing = join(ws.path, 'does-not-exist.tar.gz');
    const { exitCode, envelope } = await runBee([
      'import',
      '--in',
      missing,
      '--project',
      ws.path,
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'SHARE_BUNDLE_MALFORMED',
      data: { inPath: missing }
    });
    expect(envelope.nextActions?.[0]).toContain('peaks bee export');
  });

  it('when the bundle declares a different major version, should fail SHARE_BUNDLE_MAJOR_VERSION_MISMATCH', async () => {
    // given: a manifest whose format_version_major is 2
    // when: bee import runs with --json
    // then: the failure envelope carries receivedMajor 2
    const bundle = makeBundle(ws.path, buildManifest({ format_version_major: 2 }));
    const { exitCode, envelope } = await runBee([
      'import',
      '--in',
      bundle,
      '--project',
      ws.path,
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'SHARE_BUNDLE_MAJOR_VERSION_MISMATCH',
      data: { receivedMajor: 2 }
    });
  });

  it('when the bundle schema versions are non-canonical, should fail SHARE_BUNDLE_SCHEMA_VERSIONS_MISMATCH', async () => {
    // given: a manifest with an empty schema_versions mapping
    // when: bee import runs with --json
    // then: the failure envelope carries the schema-versions mismatch code
    const bundle = makeBundle(ws.path, buildManifest({ schema_versions: {} }));
    const { exitCode, envelope } = await runBee([
      'import',
      '--in',
      bundle,
      '--project',
      ws.path,
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'SHARE_BUNDLE_SCHEMA_VERSIONS_MISMATCH'
    });
  });

  it('when the source bee lifecycle is not candidate, should fail SHARE_BUNDLE_IMPORT_TO_STABLE_FORBIDDEN', async () => {
    // given: a manifest whose bee_release carries lifecycle_status stable
    // when: bee import runs with --json
    // then: the failure envelope refuses the non-candidate import
    const manifest = buildManifest();
    const entry = manifest['bee_release'] as { bee_release: Record<string, unknown> };
    entry.bee_release['lifecycle_status'] = 'stable';
    const bundle = makeBundle(ws.path, manifest);
    const { exitCode, envelope } = await runBee([
      'import',
      '--in',
      bundle,
      '--project',
      ws.path,
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'SHARE_BUNDLE_IMPORT_TO_STABLE_FORBIDDEN'
    });
    expect(envelope.nextActions?.[0]).toContain('candidate');
  });

  it('when --project points at a file, should report the generic BEE_IMPORT_FAILED failure', async () => {
    // given: --project pointing at a regular file
    // when: bee import runs with --json
    // then: the import catches the filesystem error as BEE_IMPORT_FAILED
    const file = join(ws.path, 'not-a-dir');
    writeFileSync(file, 'file', 'utf8');
    const { exitCode, envelope } = await runBee([
      'import',
      '--in',
      join(ws.path, 'any.tar.gz'),
      '--project',
      file,
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'BEE_IMPORT_FAILED' });
  });

  it('when --project is omitted without a marker, should fall back to process.cwd() and fail cleanly', async () => {
    // given: no project marker and no --project flag
    // when: bee import runs for a missing bundle
    // then: cwd is used for the store and the malformed envelope is emitted
    const { exitCode, envelope } = await runBee([
      'import',
      '--in',
      join(ws.path, 'missing-cwd.tar.gz'),
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'SHARE_BUNDLE_MALFORMED' });
  });

  it('when --project is omitted inside a git root, should resolve the project via findProjectRoot', async () => {
    // given: a git marker in cwd and no --project flag
    // when: bee import runs for a missing bundle
    // then: findProjectRoot supplies the root and the malformed envelope is emitted
    mkdirSync(join(ws.path, '.git'));
    const { exitCode, envelope } = await runBee([
      'import',
      '--in',
      join(ws.path, 'missing-git.tar.gz'),
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'SHARE_BUNDLE_MALFORMED' });
  });
});

describe('Scenario: render — import without --json', () => {
  it('when import succeeds without --json, should print the data object and the next-action line', async () => {
    // given: a valid bee bundle and no --json flag
    // when: bee import runs
    // then: stdout carries the data JSON followed by the promotion next action
    const bundle = makeBundle(ws.path, buildManifest());
    const { stdout, stderr, exitCode } = await runBee([
      'import',
      '--in',
      bundle,
      '--project',
      ws.path
    ]);
    expect(exitCode).toBe(0);
    expect(stderr).toEqual([]);
    const text = stdout.join('\n');
    expect(text).toContain('"importedAs": "candidate"');
    expect(text).toContain('next: Run an independent evaluation');
  });
});
