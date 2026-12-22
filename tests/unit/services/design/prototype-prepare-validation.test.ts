// tests/unit/services/design/prototype-prepare-validation.test.ts
//
// Pre-flight validation for `design prototype capture`: implementation URL
// trust, storage-state shape checks, session resolution, filesystem effects and
// the prepared snapshot path shape.
//
// Dimensions: behavior, integration, render, a11y.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  prepare,
  type PrepareResult
} from '../../../../src/services/design/prototype/prototype-prepare.js';
import {
  RUN_CODES,
  type DesignPrototypeCaptureOptions,
  type PrototypeRunDeps
} from '../../../../src/services/design/prototype/prototype-run-model.js';
import {
  PROTOTYPE_SOURCE_CODES,
  classifyPrototypeSource,
  type PrototypeSourceOk
} from '../../../../src/services/design/prototype/prototype-source.js';

declareDimensions('tests/unit/services/design/prototype-prepare-validation.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SID = '2026-01-01-prototype-prep';
const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-prototype-prep-'));
  roots.push(root);
  return root;
}

function writeSession(root: string): void {
  const runtime = join(root, '.peaks', '_runtime');
  mkdirSync(runtime, { recursive: true });
  writeFileSync(
    join(runtime, 'session.json'),
    JSON.stringify({ sessionId: SID, projectRoot: root }),
    'utf8'
  );
}

function makeDeps(classify: PrototypeRunDeps['classify']): PrototypeRunDeps {
  const unused = (() => {
    throw new Error('unused dependency');
  }) as unknown;
  return {
    classify,
    capture: unused as PrototypeRunDeps['capture'],
    serve: unused as PrototypeRunDeps['serve'],
    diff: unused as PrototypeRunDeps['diff'],
    now: () => new Date('2026-01-01T00:00:00.000Z')
  };
}

function stubDeps(source: PrototypeSourceOk): PrototypeRunDeps {
  return makeDeps((() => source) as PrototypeRunDeps['classify']);
}

function htmlSource(root: string): PrototypeSourceOk {
  return {
    ok: true,
    kind: 'html',
    ref: 'pages/home.html',
    absolutePath: join(root, 'pages', 'home.html'),
    bytes: Buffer.from('<h1>Home</h1>'),
    sha256: 'a'.repeat(64)
  };
}

function prepareWith(
  source: PrototypeSourceOk,
  root: string,
  overrides: Partial<DesignPrototypeCaptureOptions> = {}
): PrepareResult {
  return prepare({ project: root, prototype: 'ignored', ...overrides }, stubDeps(source));
}

function prepareOk(result: PrepareResult): Extract<PrepareResult, { ok: true }>['prepared'] {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error('expected prepared result');
  return result.prepared;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('(behavior) implementation URL and storage state validation', () => {
  it('when implementation is absent or blank, should resolve to null', () => {
    // given: an HTML source with no implementation and another with spaces
    // when: prepare runs for each
    // then: both prepared results report a null implementation URL
    const root = tempRoot();
    writeSession(root);
    expect(prepareOk(prepareWith(htmlSource(root), root)).implementation).toBeNull();
    expect(
      prepareOk(prepareWith(htmlSource(root), root, { implementation: '   ', slug: 'b' }))
        .implementation
    ).toBeNull();
  });

  it('when implementation is a loopback URL, should keep its trimmed value', () => {
    // given: a loopback implementation URL with surrounding spaces
    // when: prepare runs
    // then: the prepared implementation is the trimmed URL
    const root = tempRoot();
    writeSession(root);
    const prepared = prepareOk(
      prepareWith(htmlSource(root), root, { implementation: '  http://127.0.0.1:4311/page  ' })
    );
    expect(prepared.implementation).toBe('http://127.0.0.1:4311/page');
  });

  it('when implementation is malformed, credentialed, non-http or outside trust, should fail with urlUnsafe', () => {
    // given: four unacceptable implementation URLs
    // when: prepare runs for each
    // then: each returns the URL_UNSAFE code with the checkedUrl reason
    const root = tempRoot();
    writeSession(root);
    const cases: Array<[string, RegExp]> = [
      ['not a url', /neither an absolute http\(s\) URL nor a local file/],
      ['file:///tmp/page.html', /must use http or https/],
      ['https://user@localhost:3000/page', /must not carry credentials/],
      ['https://example.com/page', /outside the trust boundary/]
    ];
    for (const [implementation, reason] of cases) {
      const result = prepareWith(htmlSource(root), root, { implementation });
      expect(result.ok).toBe(false);
      if (result.ok) throw new Error('expected refusal');
      expect(result.code).toBe(PROTOTYPE_SOURCE_CODES.urlUnsafe);
      expect(result.message).toMatch(reason);
      expect(result.actions).toEqual([]);
    }
  });

  it('when storage state is outside the project, missing, a directory or oversized, should refuse it', () => {
    // given: an escaping path, an absent file, a directory and an oversized file
    // when: prepare runs for each
    // then: escaping paths report PATH_UNSAFE and the others STORAGE_STATE_INVALID
    const root = tempRoot();
    writeSession(root);
    const outside = prepareWith(htmlSource(root), root, { storageState: '../outside.json' });
    expect(outside).toMatchObject({
      ok: false,
      code: PROTOTYPE_SOURCE_CODES.pathUnsafe,
      message: '--storage-state must name a file inside the project'
    });
    for (const name of ['missing.json', 'folder']) {
      if (name === 'folder') mkdirSync(join(root, name));
      const result = prepareWith(htmlSource(root), root, { storageState: name });
      expect(result).toMatchObject({
        ok: false,
        code: RUN_CODES.storageStateInvalid,
        message: 'the storage state must be a readable file under the 2 MiB cap'
      });
    }
    const big = join(root, 'big.json');
    writeFileSync(big, `{"cookies":[]}${' '.repeat(2 * 1024 * 1024)}`, 'utf8');
    const oversized = prepareWith(htmlSource(root), root, { storageState: 'big.json' });
    expect(oversized).toMatchObject({
      ok: false,
      code: RUN_CODES.storageStateInvalid,
      message: 'the storage state must be a readable file under the 2 MiB cap'
    });
  });

  it('when storage state is not valid JSON or lacks cookies and origins arrays, should refuse it', () => {
    // given: a malformed JSON file, a JSON array, an empty object and a null document
    // when: prepare runs for each
    // then: invalid JSON is named separately from the required array shape
    const root = tempRoot();
    writeSession(root);
    writeFileSync(join(root, 'bad.json'), '{not json', 'utf8');
    const bad = prepareWith(htmlSource(root), root, { storageState: 'bad.json' });
    expect(bad).toMatchObject({
      ok: false,
      code: RUN_CODES.storageStateInvalid,
      message: 'the storage state is not valid JSON'
    });
    for (const [name, body] of [
      ['array.json', '[]'],
      ['empty.json', '{}'],
      ['null.json', 'null']
    ] as const) {
      writeFileSync(join(root, name), body, 'utf8');
      const result = prepareWith(htmlSource(root), root, { storageState: name });
      expect(result).toMatchObject({
        ok: false,
        code: RUN_CODES.storageStateInvalid,
        message: 'the storage state must carry a cookies or origins array'
      });
    }
  });

  it('when storage state carries a cookies or origins array, should resolve its absolute path', () => {
    // given: valid cookies-only and origins-only storage state files
    // when: prepare runs for each
    // then: both are accepted and the prepared storage path is absolute
    const root = tempRoot();
    writeSession(root);
    writeFileSync(join(root, 'cookies.json'), JSON.stringify({ cookies: [] }), 'utf8');
    const cookies = prepareOk(
      prepareWith(htmlSource(root), root, { storageState: 'cookies.json' })
    );
    expect(cookies.storageStatePath).toBe(join(root, 'cookies.json'));
    writeFileSync(join(root, 'origins.json'), JSON.stringify({ origins: [] }), 'utf8');
    const origins = prepareOk(
      prepareWith(htmlSource(root), root, { storageState: 'origins.json', slug: 'o' })
    );
    expect(origins.storageStatePath).toBe(join(root, 'origins.json'));
  });
});

describe('(integration) session resolution and filesystem effects', () => {
  it('when no session exists and no out is given, should refuse with requiresSession', () => {
    // given: a fresh project without a session binding or --out
    // when: prepare runs
    // then: the refusal explains how to provide a session or out directory
    const root = tempRoot();
    const result = prepareWith(htmlSource(root), root);
    expect(result).toEqual({
      ok: false,
      code: RUN_CODES.requiresSession,
      message: 'the snapshot needs a session; run inside an active session or pass --out',
      actions: []
    });
  });

  it('when no session exists but out is valid, should resolve the snapshot under that out path', () => {
    // given: a fresh project without a session and a valid relative out path
    // when: prepare runs
    // then: the prepared directory is the resolved out path and its subdirectories exist
    const root = tempRoot();
    const prepared = prepareOk(prepareWith(htmlSource(root), root, { out: 'snapshots/out' }));
    expect(prepared.paths.dir).toBe(resolve(root, 'snapshots', 'out'));
    expect(existsSync(prepared.paths.screenshotsDir)).toBe(true);
    expect(existsSync(prepared.paths.implementationDir)).toBe(true);
    expect(existsSync(prepared.paths.diffDir)).toBe(true);
  });

  it('when out escapes the project, should refuse with pathUnsafe', () => {
    // given: a fresh project and an out path climbing above the project root
    // when: prepare runs
    // then: the snapshot directory cannot be resolved and the refusal is PATH_UNSAFE
    const root = tempRoot();
    const result = prepareWith(htmlSource(root), root, { out: '../escape' });
    expect(result).toEqual({
      ok: false,
      code: PROTOTYPE_SOURCE_CODES.pathUnsafe,
      message: 'the snapshot directory could not be resolved inside the project',
      actions: []
    });
  });

  it('when a real HTML prototype and active session are present, should classify the file and create snapshot dirs', () => {
    // given: a temporary project containing an HTML file and a session binding
    // when: prepare runs through the real classifier
    // then: the file is hashed, default viewports are used and snapshot directories exist
    const root = tempRoot();
    const htmlPath = join(root, 'pages', 'home.html');
    mkdirSync(join(root, 'pages'), { recursive: true });
    writeFileSync(htmlPath, '<main><h1>Home</h1></main>', 'utf8');
    writeSession(root);
    const result = prepare(
      { project: root, prototype: 'pages/home.html' },
      makeDeps(classifyPrototypeSource)
    );
    const prepared = prepareOk(result);
    expect(prepared.source.kind).toBe('html');
    if (prepared.source.kind !== 'html') throw new Error('expected html source');
    expect(prepared.source.sha256).toHaveLength(64);
    expect(readFileSync(prepared.source.absolutePath, 'utf8')).toContain('Home');
    expect(prepared.viewports).toHaveLength(3);
    expect(prepared.paths.dir.split(/[\\/]/).pop()).toBe('home');
    expect(existsSync(prepared.paths.screenshotsDir)).toBe(true);
  });
});

describe('(render) prepared and snapshot path shapes', () => {
  it('when prepare succeeds, should expose the documented prepared and path fields', () => {
    // given: an HTML source and an active session
    // when: prepare succeeds
    // then: both prepared and paths objects carry exactly their documented keys
    const root = tempRoot();
    writeSession(root);
    const prepared = prepareOk(prepareWith(htmlSource(root), root));
    expect(Object.keys(prepared).sort()).toEqual([
      'allowPrivateHosts',
      'implementation',
      'paths',
      'projectRoot',
      'source',
      'storageStatePath',
      'viewports'
    ]);
    expect(Object.keys(prepared.paths).sort()).toEqual([
      'diffDir',
      'dir',
      'implementationDir',
      'indexPath',
      'metaPath',
      'screenshotsDir'
    ]);
    expect(prepared.paths.indexPath).toBe(join(prepared.paths.dir, 'index.html'));
    expect(prepared.paths.metaPath).toBe(join(prepared.paths.dir, 'meta.json'));
  });
});

describe('(a11y) refusal messages', () => {
  it('when a viewport is malformed, should say the value must be a comma-separated WxH list', () => {
    // given: an HTML source with an invalid viewport string
    // when: prepare refuses it
    // then: the message names the flag and the expected list shape
    const root = tempRoot();
    const result = prepareWith(htmlSource(root), root, { out: 'o', viewport: 'tiny' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toBe('--viewport must be a comma-separated WxH list');
  });

  it('when storage state is invalid JSON, should say so in plain words', () => {
    // given: a storage state file containing malformed JSON
    // when: prepare refuses it
    // then: the message states the storage state is not valid JSON
    const root = tempRoot();
    writeFileSync(join(root, 'state.json'), '{', 'utf8');
    const result = prepareWith(htmlSource(root), root, {
      out: 'o',
      storageState: 'state.json'
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toBe('the storage state is not valid JSON');
  });

  it('when the snapshot directory escapes the project, should say it could not be resolved inside the project', () => {
    // given: an escaping out path
    // when: prepare refuses it
    // then: the message explains the snapshot directory must resolve inside the project
    const root = tempRoot();
    const result = prepareWith(htmlSource(root), root, { out: '../outside' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toBe(
        'the snapshot directory could not be resolved inside the project'
      );
    }
  });
});
