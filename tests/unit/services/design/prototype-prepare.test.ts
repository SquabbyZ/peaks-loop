// tests/unit/services/design/prototype-prepare.test.ts
//
// Pre-flight resolution for `design prototype capture`: source classification
// propagation, snapshot directory resolution, viewport parsing, storage-state
// shape checks and implementation URL trust.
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
  DEFAULT_VIEWPORTS,
  RUN_CODES,
  type DesignPrototypeCaptureOptions,
  type PrototypeRunDeps
} from '../../../../src/services/design/prototype/prototype-run-model.js';
import {
  PROTOTYPE_SOURCE_CODES,
  classifyPrototypeSource,
  type PrototypeSource,
  type PrototypeSourceOk
} from '../../../../src/services/design/prototype/prototype-source.js';

declareDimensions('tests/unit/services/design/prototype-prepare.test.ts', [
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

function imageSource(root: string): PrototypeSourceOk {
  return {
    ok: true,
    kind: 'image',
    ref: 'shots/mock.png',
    absolutePath: join(root, 'shots', 'mock.png'),
    bytes: Buffer.from([1, 2, 3]),
    sha256: 'b'.repeat(64),
    width: 640,
    height: 480,
    format: 'png'
  };
}

function urlSource(): PrototypeSourceOk {
  return {
    ok: true,
    kind: 'url',
    ref: 'http://localhost:3000/app/home?x=1',
    url: 'http://localhost:3000/app/home?x=1',
    host: 'localhost',
    loopback: true,
    allowedPrivate: false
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

describe('(behavior) source classification and refusal propagation', () => {
  it('when classification fails, should return the failure code, message and actions unchanged', () => {
    // given: a classify dependency that refuses the prototype
    // when: prepare runs
    // then: the refusal arrives unchanged with no filesystem side effects
    const root = tempRoot();
    const refusal: PrototypeSource = {
      ok: false,
      code: PROTOTYPE_SOURCE_CODES.usage,
      message: 'a prototype path or URL is required',
      actions: ['pass a prototype']
    };
    const result = prepare(
      { project: root, prototype: '' },
      makeDeps((() => refusal) as PrototypeRunDeps['classify'])
    );
    expect(result).toEqual({
      ok: false,
      code: 'DESIGN_PROTOTYPE_USAGE',
      message: 'a prototype path or URL is required',
      actions: ['pass a prototype']
    });
  });

  it('when prepare calls classify, should default private hosts to empty and forward provided hosts', () => {
    // given: a recording classify dependency and two option sets
    // when: prepare runs without and then with allowPrivateHost
    // then: the classifier receives the resolved root, value and host list
    const root = tempRoot();
    const seen: Array<{
      projectRoot: string;
      value: string;
      allowPrivateHosts?: readonly string[];
    }> = [];
    const classify = ((input: {
      projectRoot: string;
      value: string;
      allowPrivateHosts?: readonly string[];
    }) => {
      seen.push(input);
      return htmlSource(root);
    }) as PrototypeRunDeps['classify'];
    const deps = makeDeps(classify);
    prepare({ project: root, prototype: 'pages/home.html', out: 'snap' }, deps);
    prepare(
      {
        project: root,
        prototype: 'pages/home.html',
        out: 'snap',
        allowPrivateHost: ['10.0.0.5']
      },
      deps
    );
    expect(seen[0]).toEqual({
      projectRoot: resolve(root),
      value: 'pages/home.html',
      allowPrivateHosts: []
    });
    expect(seen[1]?.allowPrivateHosts).toEqual(['10.0.0.5']);
  });

  it('when an image source is supplied, should derive one viewport from its dimensions and ignore --viewport', () => {
    // given: a classified image source and an active session
    // when: prepare runs with a viewport string
    // then: the image dimensions are the only viewport used
    const root = tempRoot();
    writeSession(root);
    const prepared = prepareOk(
      prepareWith(imageSource(root), root, { viewport: '800x600', slug: 'mock-page' })
    );
    expect(prepared.viewports).toEqual([{ width: 640, height: 480 }]);
    expect(prepared.implementation).toBeNull();
    expect(prepared.storageStatePath).toBeUndefined();
    expect(prepared.source.kind).toBe('image');
  });

  it('when an HTML or URL source is supplied, should parse explicit and default viewport lists', () => {
    // given: an HTML source and a URL source in separate projects
    // when: prepare runs with a custom viewport and with no viewport
    // then: the custom pair is parsed and the default list has three entries
    const customRoot = tempRoot();
    writeSession(customRoot);
    const custom = prepareOk(
      prepareWith(htmlSource(customRoot), customRoot, { viewport: '800x600,1024x768' })
    );
    expect(custom.viewports).toEqual([
      { width: 800, height: 600 },
      { width: 1024, height: 768 }
    ]);
    const defaultRoot = tempRoot();
    writeSession(defaultRoot);
    const defaults = prepareOk(prepareWith(urlSource(), defaultRoot));
    expect(DEFAULT_VIEWPORTS).toBe('390x844,834x1112,1280x800');
    expect(defaults.viewports).toEqual([
      { width: 390, height: 844 },
      { width: 834, height: 1112 },
      { width: 1280, height: 800 }
    ]);
  });

  it('when the viewport list is malformed, should fail with a usage error', () => {
    // given: an HTML source and a viewport string that is not WxH
    // when: prepare runs
    // then: the usage refusal names the expected comma-separated format
    const root = tempRoot();
    writeSession(root);
    const result = prepareWith(htmlSource(root), root, { viewport: '390x844,bad' });
    expect(result).toEqual({
      ok: false,
      code: PROTOTYPE_SOURCE_CODES.usage,
      message: '--viewport must be a comma-separated WxH list',
      actions: []
    });
  });
});

describe('(behavior) slug selection for the snapshot directory', () => {
  it('when no slug is given for HTML, should use the file basename', () => {
    // given: an HTML source whose ref is pages/home.html and an active session
    // when: prepare runs without a slug
    // then: the snapshot directory ends in the derived slug home
    const root = tempRoot();
    writeSession(root);
    const prepared = prepareOk(prepareWith(htmlSource(root), root));
    expect(prepared.paths.dir.split(/[\\/]/).pop()).toBe('home');
  });

  it('when a blank slug is given, should fall back to the file basename', () => {
    // given: an HTML source and a whitespace-only slug
    // when: prepare runs
    // then: the blank slug is ignored and the basename slug is used
    const root = tempRoot();
    writeSession(root);
    const prepared = prepareOk(prepareWith(htmlSource(root), root, { slug: '   ' }));
    expect(prepared.paths.dir.split(/[\\/]/).pop()).toBe('home');
  });

  it('when an explicit slug is given or the source is a URL, should derive the matching slug', () => {
    // given: an explicit slug case and a URL source without a slug
    // when: prepare runs in each project
    // then: the explicit slug is used verbatim and the URL becomes host plus pathname
    const slugRoot = tempRoot();
    writeSession(slugRoot);
    const explicit = prepareOk(
      prepareWith(htmlSource(slugRoot), slugRoot, { slug: 'custom-page' })
    );
    expect(explicit.paths.dir.split(/[\\/]/).pop()).toBe('custom-page');
    const urlRoot = tempRoot();
    writeSession(urlRoot);
    const fromUrl = prepareOk(prepareWith(urlSource(), urlRoot));
    expect(fromUrl.paths.dir.split(/[\\/]/).pop()).toBe('localhost-app-home');
  });

  it('when a snapshot directory already exists, should pick the next numeric suffix', () => {
    // given: two prepares with the same slug and session
    // when: both run without --out
    // then: the second directory is suffixed -2 rather than overwriting the first
    const root = tempRoot();
    writeSession(root);
    const first = prepareOk(prepareWith(htmlSource(root), root));
    const second = prepareOk(prepareWith(htmlSource(root), root));
    expect(first.paths.dir).not.toBe(second.paths.dir);
    expect(second.paths.dir).toBe(`${first.paths.dir}-2`);
  });
});
