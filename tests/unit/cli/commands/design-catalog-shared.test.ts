// tests/unit/cli/commands/design-catalog-shared.test.ts
//
// Shared OpenDesign catalog/fetch option parsing, session resolution, usage
// refusals and success/failure envelope printing across the four leaves.
//
// Dimensions covered:
//   - behavior:    source parsing, session resolution, refusal and preflight branches
//   - integration: real temp workspace session binding and runtime directory
//   - render:      the JSON and human envelopes and exit-code side effects
//   - a11y:        refusal text states the remedy plainly and asks no question

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  CATALOG_EXIT_CODE,
  finishCatalog,
  finishFetch,
  parseCatalogSource,
  prepareFetch,
  refuseCatalog,
  resolveCatalog
} from '../../../../src/cli/commands/design-catalog-shared.js';
import { openDesignRuntimeDir } from '../../../../src/services/design/open-design/cache.js';
import type { CatalogResult } from '../../../../src/services/design/open-design/catalog.js';
import type { FetchResult } from '../../../../src/services/design/open-design/fetch.js';

declareDimensions('tests/unit/cli/commands/design-catalog-shared.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

interface JsonEnvelope {
  readonly ok: boolean;
  readonly command: string;
  readonly code?: string;
  readonly message?: string;
  readonly data?: Record<string, unknown>;
  readonly nextActions: readonly string[];
}

function parseEnvelope(captured: { text: () => string }): JsonEnvelope {
  return JSON.parse(captured.text()) as JsonEnvelope;
}

function seedSession(root: string, sessionId: string): void {
  const file = join(root, '.peaks', '_runtime', 'session.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    `${JSON.stringify({ sessionId, projectRoot: root, createdAt: '2026-12-22T00:00:00.000Z' })}\n`,
    'utf8'
  );
}

afterEach(() => {
  process.exitCode = undefined;
});

describe('behavior — source option and catalog resolution', () => {
  const ws = withTmpWorkspacePerTest('peaks-design-catalog-');

  it('when raw source is absent or one of three names, should parse it and reject others', () => {
    // given: undefined, each valid literal and invalid spellings
    // when: parseCatalogSource parses each
    // then: omitted means auto, valid literals round-trip, everything else is null
    expect(parseCatalogSource(undefined)).toBe('auto');
    expect(parseCatalogSource('local')).toBe('local');
    expect(parseCatalogSource('github')).toBe('github');
    expect(parseCatalogSource('auto')).toBe('auto');
    for (const raw of ['', 'LOCAL', 'git', ' local']) {
      expect(parseCatalogSource(raw)).toBeNull();
    }
  });

  it('when an explicit valid session is given, should resolve project and runtime dir', () => {
    // given: a relative project path and a single-segment session id
    // when: resolveCatalog runs
    // then: the project root is absolute and the runtime dir sits under that session
    const resolved = resolveCatalog({ project: '.', sessionId: 'sess-1' });
    const projectRoot = resolve(ws().path);
    expect(resolved.projectRoot).toBe(projectRoot);
    expect(resolved.sessionId).toBe('sess-1');
    expect(resolved.runtimeDir).toBe(openDesignRuntimeDir(projectRoot, 'sess-1'));
  });

  it('when the session id is not a single path segment, should drop it', () => {
    // given: traversal, slash, backslash and NUL session ids
    // when: resolveCatalog validates each
    // then: every unsafe id becomes null with no runtime dir
    for (const sessionId of ['a/b', 'a\\b', '../escape', 'a\0b']) {
      const resolved = resolveCatalog({ project: ws().path, sessionId });
      expect(resolved.sessionId).toBeNull();
      expect(resolved.runtimeDir).toBeUndefined();
    }
  });

  it('when no explicit or active session exists, should return null without a runtime dir', () => {
    // given: a fresh workspace with no session binding
    // when: resolveCatalog runs without a session option
    // then: the session is null and the runtime dir is undefined
    const resolved = resolveCatalog({ project: ws().path });
    expect(resolved).toEqual({
      projectRoot: resolve(ws().path),
      sessionId: null,
      runtimeDir: undefined
    });
  });

  it('when an active session exists, should use it unless an explicit session overrides', () => {
    // given: a project session binding and then an explicit session id
    // when: resolveCatalog runs both ways
    // then: the binding is used first and the explicit option wins over it
    const root = ws().path;
    seedSession(root, 'sess-active');
    const fromBinding = resolveCatalog({ project: root });
    expect(fromBinding.sessionId).toBe('sess-active');
    expect(fromBinding.runtimeDir).toBe(openDesignRuntimeDir(resolve(root), 'sess-active'));
    const explicit = resolveCatalog({ project: root, sessionId: 'sess-override' });
    expect(explicit.sessionId).toBe('sess-override');
  });
});

describe('behavior — refusals and fetch preflight', () => {
  const ws = withTmpWorkspacePerTest('peaks-design-preflight-');

  it('when the source is invalid, should refuse with the source code and exit 2', () => {
    // given: an invalid --source value and a JSON-capable io
    // when: prepareFetch runs
    // then: it returns null, sets exit 2 and prints the source refusal
    const { io, captured } = makeCapturedIo();
    const options = {
      project: ws().path,
      slug: 'demo-1',
      source: 'bogus',
      sessionId: 'sess-1',
      json: true
    };
    expect(prepareFetch(options, io, 'design fetch')).toBeNull();
    expect(process.exitCode).toBe(CATALOG_EXIT_CODE);
    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_CATALOG_SOURCE_INVALID');
    expect(envelope.message).toBe('--source must be local, github or auto');
    expect(envelope.data).toEqual({ project: ws().path });
  });

  it('when the slug is invalid, should refuse with the slug code', () => {
    // given: uppercase and slash slugs with a valid source
    // when: prepareFetch runs for each
    // then: each returns null with the slug refusal
    for (const slug of ['Bad_Slug', 'a/b']) {
      const { io, captured } = makeCapturedIo();
      const options = { project: ws().path, slug, sessionId: 'sess-1', json: true };
      expect(prepareFetch(options, io, 'design fetch')).toBeNull();
      const envelope = parseEnvelope(captured);
      expect(envelope.code).toBe('DESIGN_FETCH_SLUG_INVALID');
      expect(envelope.message).toBe('the slug must match /^[a-z0-9-]+$/');
    }
  });

  it('when no usable session resolves, should refuse and name the session remedy', () => {
    // given: a valid source and slug but an unsafe explicit session id
    // when: prepareFetch runs
    // then: it returns null with the session refusal and its action
    const { io, captured } = makeCapturedIo();
    const options = {
      project: ws().path,
      slug: 'demo-1',
      source: 'local',
      sessionId: 'a/b',
      json: true
    };
    expect(prepareFetch(options, io, 'design fetch')).toBeNull();
    expect(process.exitCode).toBe(CATALOG_EXIT_CODE);
    const envelope = parseEnvelope(captured);
    expect(envelope.code).toBe('DESIGN_FETCH_REQUIRES_SESSION');
    expect(envelope.message).toContain('no usable session resolved');
    expect(envelope.nextActions).toEqual(['Run this work inside an active peaks session.']);
  });

  it('when source, slug and session are valid, should return the fetch-ready triple', () => {
    // given: omitted, local and github source options with a valid slug and session
    // when: prepareFetch runs for each
    // then: the source defaults to auto and explicit values pass through
    const { io } = makeCapturedIo();
    const base = { project: ws().path, slug: 'demo-1', sessionId: 'sess-1' };
    expect(prepareFetch(base, io, 'design fetch')).toEqual({
      source: 'auto',
      projectRoot: resolve(ws().path),
      sessionId: 'sess-1'
    });
    expect(prepareFetch({ ...base, source: 'local' }, io, 'design fetch')?.source).toBe('local');
    expect(prepareFetch({ ...base, source: 'github' }, io, 'design fetch')?.source).toBe('github');
  });

  it('when refuseCatalog prints human text, should use stderr and set exit 2', () => {
    // given: a refusal with an action and json disabled
    // when: refuseCatalog prints it
    // then: the code, message and action go to stderr with no stdout and no question
    const { io, captured } = makeCapturedIo();
    refuseCatalog(
      io,
      { project: ws().path, json: false },
      {
        command: 'design catalog',
        code: 'DESIGN_TEST_CODE',
        message: 'something was refused',
        actions: ['Fix the input.']
      }
    );
    expect(process.exitCode).toBe(CATALOG_EXIT_CODE);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain('DESIGN_TEST_CODE: something was refused');
    expect(captured.stderrText()).toContain('- Fix the input.');
    expect(captured.stderrText()).not.toContain('?');
  });

  it('when refuseCatalog prints JSON without actions, should default nextActions empty', () => {
    // given: a refusal with no actions and json enabled
    // when: refuseCatalog prints it
    // then: stdout carries the failure envelope and stderr stays empty
    const { io, captured } = makeCapturedIo();
    refuseCatalog(
      io,
      { project: ws().path, json: true },
      {
        command: 'design catalog',
        code: 'DESIGN_TEST_CODE',
        message: 'refused without actions'
      }
    );
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'design catalog',
      code: 'DESIGN_TEST_CODE',
      message: 'refused without actions',
      data: { project: ws().path },
      nextActions: []
    });
    expect(captured.stderr).toEqual([]);
    expect(process.exitCode).toBe(CATALOG_EXIT_CODE);
  });
});

describe('render — finishCatalog and finishFetch envelopes', () => {
  const ws = withTmpWorkspacePerTest('peaks-design-finish-');

  const CATALOG_OK: CatalogResult = {
    ok: true,
    kind: 'system',
    source: 'local',
    entries: [],
    skipped: []
  };

  const CATALOG_FAIL: CatalogResult = {
    ok: false,
    code: 'DESIGN_CATALOG_LOCAL_EMPTY',
    message: 'the local OpenDesign folder has no usable package',
    actions: ['Provide a local OpenDesign clone or folder and retry.']
  };

  const FETCH_OK: FetchResult = {
    ok: true,
    kind: 'system',
    slug: 'demo-1',
    source: 'local',
    packageDir: 'design-systems/demo-1',
    files: ['manifest.json', 'DESIGN.md'],
    name: 'Demo',
    category: 'system',
    description: 'demo system',
    provenance: {
      source: 'local',
      path: 'design-systems/demo-1',
      sha256: 'sha-1',
      license: null,
      manifestSource: {}
    }
  };

  const FETCH_FAIL: FetchResult = {
    ok: false,
    code: 'DESIGN_FETCH_LOCAL_MISSING',
    message: 'no local system package named demo-1 was found',
    actions: [
      'Provide a local OpenDesign folder that contains this package, or let the command fetch it.'
    ]
  };

  it('when finishCatalog succeeds, should print an ok envelope and exit 0', () => {
    // given: a successful catalog result and json output
    // when: finishCatalog prints it
    // then: stdout carries ok with the result data and exit code is 0
    const { io, captured } = makeCapturedIo();
    finishCatalog(io, { project: ws().path, json: true }, 'design catalog', CATALOG_OK);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({ ok: true, command: 'design catalog', data: CATALOG_OK });
    expect(captured.stderr).toEqual([]);
    expect(process.exitCode).toBe(0);
  });

  it('when finishCatalog fails, should print the project-scoped failure and exit 2', () => {
    // given: a failing catalog result and json output
    // when: finishCatalog prints it
    // then: the envelope carries the code, message, project and actions with exit 2
    const { io, captured } = makeCapturedIo();
    finishCatalog(io, { project: ws().path, json: true }, 'design catalog', CATALOG_FAIL);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'design catalog',
      code: CATALOG_FAIL.ok ? '' : CATALOG_FAIL.code,
      message: CATALOG_FAIL.ok ? '' : CATALOG_FAIL.message,
      data: { project: ws().path },
      nextActions: CATALOG_FAIL.ok ? [] : CATALOG_FAIL.actions
    });
    expect(process.exitCode).toBe(CATALOG_EXIT_CODE);
  });

  it('when finishFetch succeeds in human mode, should print the data and exit 0', () => {
    // given: a successful fetch result and json disabled
    // when: finishFetch prints it
    // then: stdout carries the result data and stderr stays empty
    const { io, captured } = makeCapturedIo();
    finishFetch(io, { project: ws().path, slug: 'demo-1', json: false }, 'design fetch', FETCH_OK);
    expect(captured.stderr).toEqual([]);
    expect(captured.text()).toContain('"slug": "demo-1"');
    expect(captured.text()).toContain('"name": "Demo"');
    expect(process.exitCode).toBe(0);
  });

  it('when finishFetch fails in json mode, should scope the failure to the slug', () => {
    // given: a failing fetch result and json output
    // when: finishFetch prints it
    // then: the envelope carries the slug data and actions with exit 2
    const { io, captured } = makeCapturedIo();
    finishFetch(io, { project: ws().path, slug: 'demo-1', json: true }, 'design fetch', FETCH_FAIL);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'design fetch',
      code: FETCH_FAIL.ok ? '' : FETCH_FAIL.code,
      message: FETCH_FAIL.ok ? '' : FETCH_FAIL.message,
      data: { slug: 'demo-1' },
      nextActions: FETCH_FAIL.ok ? [] : FETCH_FAIL.actions
    });
    expect(process.exitCode).toBe(CATALOG_EXIT_CODE);
  });
});
