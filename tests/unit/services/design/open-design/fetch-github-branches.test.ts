// tests/unit/services/design/open-design/fetch-github-branches.test.ts
//
// Branch coverage for the GitHub OpenDesign fetcher: cached reads, remote
// writes, manifest/id/token validation failures, template listings (parse,
// unsafe entries, 404-as-empty, hard failures), with-assets opt-in, and the
// default fetch seam when no fetch function is injected.
//
// Dimensions covered:
//   - behavior:    validation and listing branches
//   - integration: runtime files under a temp project root, injected fetch seam
//   - render:      the fetch result envelope shape
//   - a11y:        stable refusal codes with messages

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../../_setup/4dim-template.js';
import {
  openDesignRuntimeDir,
  systemPackageDir,
  templatePackageDir
} from '../../../../../src/services/design/open-design/cache.js';
import {
  fetchGithubSystem,
  fetchGithubTemplate
} from '../../../../../src/services/design/open-design/fetch-github.js';
import type {
  FetchInput,
  FetchResult
} from '../../../../../src/services/design/open-design/fetch-model.js';
import {
  REMOTE_CODES,
  openDesignContentsUrl,
  openDesignRawUrl,
  type FetchLike
} from '../../../../../src/services/design/open-design/remote.js';

declareDimensions('tests/unit/services/design/open-design/fetch-github-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SESSION = 'sid-github';
const roots: string[] = [];

afterEach(() => {
  vi.unstubAllGlobals();
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function workspace(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-od-github-'));
  roots.push(root);
  return root;
}

function writeFile(path: string, body: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, body, 'utf8');
}

type Reply = { status?: number; body?: string; contentType?: string };

function fakeFetch(routes: Record<string, Reply>, calls: string[] = []): FetchLike {
  return (url) => {
    calls.push(url);
    const reply = routes[url] ?? { status: 404, body: 'not found' };
    return Promise.resolve({
      status: reply.status ?? 200,
      headers: {
        get: (name: string) =>
          name.toLowerCase() === 'content-type' ? (reply.contentType ?? 'text/plain') : null
      },
      text: () => Promise.resolve(reply.body ?? '')
    });
  };
}

function manifestJson(id: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    schemaVersion: 'od-design-system-project/v1',
    id,
    name: 'Alpha',
    category: 'Brand',
    source: { type: 'official' },
    files: { design: 'DESIGN.md', tokens: 'tokens.css' },
    ...extra
  });
}

const DESIGN_MD = '# Alpha\n\n> Alpha summary.\n\n## Theme\n';
const TOKENS_CSS = ':root { --bg: #fff; --fg: #111; }\n';
const SKILL_MD = '# Beta\n\n> A calm reference.\n';

function systemRoutes(slug: string, manifest = manifestJson(slug)): Record<string, Reply> {
  return {
    [openDesignRawUrl('system', slug, 'manifest.json')]: { body: manifest },
    [openDesignRawUrl('system', slug, 'DESIGN.md')]: { body: DESIGN_MD },
    [openDesignRawUrl('system', slug, 'tokens.css')]: { body: TOKENS_CSS }
  };
}

function inputFor(overrides: Partial<FetchInput>): FetchInput {
  return {
    kind: 'system',
    slug: 'alpha',
    projectRoot: workspace(),
    sessionId: SESSION,
    ...overrides
  };
}

function okResult(result: FetchResult): Extract<FetchResult, { ok: true }> {
  if (!result.ok) throw new Error(`expected success, got ${result.code}: ${result.message}`);
  return result;
}

describe('Scenario: integration — fetched, cached and validated system packages', () => {
  it('when the GitHub fetch succeeds without a description, should write the trio and return provenance', async () => {
    // given: a manifest without description and the three canonical raw files
    // when: fetchGithubSystem runs
    // then: files are written under the runtime dir and the envelope has empty description
    const projectRoot = workspace();
    const calls: string[] = [];
    const result = okResult(
      await fetchGithubSystem(
        inputFor({
          projectRoot,
          fetch: fakeFetch(systemRoutes('alpha'), calls)
        })
      )
    );
    const target = systemPackageDir(openDesignRuntimeDir(projectRoot, SESSION), 'alpha');

    expect(result).toMatchObject({
      ok: true,
      kind: 'system',
      slug: 'alpha',
      source: 'github',
      files: ['manifest.json', 'DESIGN.md', 'tokens.css'],
      name: 'Alpha',
      category: 'Brand',
      description: ''
    });
    expect(result.provenance.source).toBe('github');
    expect(result.provenance.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(result.provenance.license).toBeNull();
    expect(result.provenance.manifestSource).toEqual({ type: 'official' });
    expect(readFileSync(join(target, 'tokens.css'), 'utf8')).toBe(TOKENS_CSS);
    expect(calls).toHaveLength(3);
  });

  it('when the runtime package is already cached, should reuse it and record a license file', async () => {
    // given: a cached system package with a LICENSE file and a fetch seam that must not run
    // when: fetchGithubSystem runs
    // then: no request is made and the license name is recorded
    const projectRoot = workspace();
    const target = systemPackageDir(openDesignRuntimeDir(projectRoot, SESSION), 'alpha');
    writeFile(join(target, 'manifest.json'), manifestJson('alpha'));
    writeFile(join(target, 'DESIGN.md'), DESIGN_MD);
    writeFile(join(target, 'tokens.css'), TOKENS_CSS);
    writeFile(join(target, 'LICENSE'), 'MIT');
    const calls: string[] = [];

    const result = okResult(
      await fetchGithubSystem(inputFor({ projectRoot, fetch: fakeFetch({}, calls) }))
    );

    expect(calls).toEqual([]);
    expect(result.provenance.license).toBe('LICENSE');
    expect(existsSync(join(target, 'manifest.json'))).toBe(true);
  });

  it('when the manifest, id or tokens are invalid, should refuse with the named validation code', async () => {
    // given: four remote packages with malformed JSON, wrong id, empty tokens and a server error
    // when: fetchGithubSystem runs on each
    // then: each failure carries the expected stable code and message
    const projectRoot = workspace();
    const cases: Array<{
      slug: string;
      routes: Record<string, Reply>;
      code: string;
      message: string;
    }> = [
      {
        slug: 'bad-json',
        routes: systemRoutes('bad-json', '{not json'),
        code: 'DESIGN_SYSTEM_MANIFEST_INVALID',
        message: 'manifest.json is invalid'
      },
      {
        slug: 'wrong-id',
        routes: systemRoutes('wrong-id', manifestJson('other')),
        code: 'DESIGN_SYSTEM_MANIFEST_INVALID',
        message: 'does not match the slug wrong-id'
      },
      {
        slug: 'no-tokens',
        routes: {
          ...systemRoutes('no-tokens'),
          [openDesignRawUrl('system', 'no-tokens', 'tokens.css')]: { body: '' }
        },
        code: 'DESIGN_SYSTEM_FILE_MISSING',
        message: 'tokens.css defines no root tokens'
      },
      {
        slug: 'fetch-fail',
        routes: {
          [openDesignRawUrl('system', 'fetch-fail', 'manifest.json')]: {
            body: manifestJson('fetch-fail')
          },
          [openDesignRawUrl('system', 'fetch-fail', 'DESIGN.md')]: { status: 500, body: 'oops' }
        },
        code: REMOTE_CODES.http,
        message: 'GitHub answered 500'
      }
    ];

    for (const testCase of cases) {
      const result = await fetchGithubSystem(
        inputFor({
          projectRoot,
          slug: testCase.slug,
          fetch: fakeFetch(testCase.routes)
        })
      );
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe(testCase.code);
        expect(result.message).toContain(testCase.message);
      }
    }
  });
});

describe('Scenario: behavior — template listings and asset opt-in', () => {
  it('when a template listing contains unsafe and non-file entries, should keep only safe files', async () => {
    // given: a references listing with valid files, a directory, traversal names and non-object entries
    // when: fetchGithubTemplate runs without assets
    // then: only the safe files are fetched and assets are never requested
    const projectRoot = workspace();
    const calls: string[] = [];
    const routes: Record<string, Reply> = {
      [openDesignContentsUrl('design-templates/beta/references')]: {
        body: JSON.stringify([
          { name: 'b.md', type: 'file' },
          { name: 'a.md', type: 'file' },
          { name: 'sub', type: 'dir' },
          { name: '../escape.md', type: 'file' },
          { name: 7, type: 'file' },
          null,
          ['a'],
          'text',
          { type: 'file' }
        ])
      },
      [openDesignRawUrl('template', 'beta', 'SKILL.md')]: { body: SKILL_MD },
      [openDesignRawUrl('template', 'beta', 'references/a.md')]: { body: '# A\n' },
      [openDesignRawUrl('template', 'beta', 'references/b.md')]: { body: '# B\n' }
    };

    const result = okResult(
      await fetchGithubTemplate(
        inputFor({
          kind: 'template',
          slug: 'beta',
          projectRoot,
          fetch: fakeFetch(routes, calls)
        })
      )
    );
    const target = templatePackageDir(openDesignRuntimeDir(projectRoot, SESSION), 'beta');

    expect(result).toMatchObject({
      kind: 'template',
      slug: 'beta',
      source: 'github',
      files: ['SKILL.md', 'references/a.md', 'references/b.md'],
      name: 'Beta',
      category: 'Template'
    });
    expect(result.provenance.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(result.provenance.manifestSource).toEqual({});
    expect(readFileSync(join(target, 'references/a.md'), 'utf8')).toBe('# A\n');
    expect(calls.some((url) => url.includes('/assets'))).toBe(false);
  });

  it('when assets are requested, should also list and fetch the assets subtree', async () => {
    // given: a references listing and an assets listing with one file
    // when: fetchGithubTemplate runs with withAssets true
    // then: both subtrees contribute files to the result
    const calls: string[] = [];
    const routes: Record<string, Reply> = {
      [openDesignContentsUrl('design-templates/beta/references')]: { body: '[]' },
      [openDesignContentsUrl('design-templates/beta/assets')]: {
        body: JSON.stringify([{ name: 'logo.txt', type: 'file' }])
      },
      [openDesignRawUrl('template', 'beta', 'SKILL.md')]: { body: SKILL_MD },
      [openDesignRawUrl('template', 'beta', 'assets/logo.txt')]: { body: 'logo' }
    };

    const result = okResult(
      await fetchGithubTemplate(
        inputFor({
          kind: 'template',
          slug: 'beta',
          withAssets: true,
          fetch: fakeFetch(routes, calls)
        })
      )
    );

    expect(result.files).toEqual(['SKILL.md', 'assets/logo.txt']);
    expect(calls.some((url) => url.includes('/assets'))).toBe(true);
  });

  it('when the references listing is missing, should treat it as an empty list and fetch SKILL.md', async () => {
    // given: a 404 references listing and a SKILL.md route
    // when: fetchGithubTemplate runs
    // then: the template succeeds with only SKILL.md
    const routes: Record<string, Reply> = {
      [openDesignRawUrl('template', 'beta', 'SKILL.md')]: { body: SKILL_MD }
    };
    const result = okResult(
      await fetchGithubTemplate(
        inputFor({ kind: 'template', slug: 'beta', fetch: fakeFetch(routes) })
      )
    );

    expect(result.files).toEqual(['SKILL.md']);
  });

  it('when the listing read fails or is malformed, should refuse with the matching code', async () => {
    // given: three reference listings — HTTP 500, invalid JSON and a JSON object instead of an array
    // when: fetchGithubTemplate runs on each
    // then: each refusal names the failure family
    const listingUrl = openDesignContentsUrl('design-templates/beta/references');
    const cases: Array<{ reply: Reply; code: string; message: string }> = [
      {
        reply: { status: 500, body: 'boom' },
        code: REMOTE_CODES.http,
        message: 'GitHub answered 500'
      },
      {
        reply: { body: 'not json' },
        code: 'DESIGN_FETCH_TEMPLATE_INVALID',
        message: 'the references listing is not valid JSON'
      },
      {
        reply: { body: '{"a":1}' },
        code: 'DESIGN_FETCH_TEMPLATE_INVALID',
        message: 'the references listing is not an array'
      }
    ];

    for (const testCase of cases) {
      const result = await fetchGithubTemplate(
        inputFor({
          kind: 'template',
          slug: 'beta',
          fetch: fakeFetch({ [listingUrl]: testCase.reply })
        })
      );
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe(testCase.code);
        expect(result.message).toContain(testCase.message);
      }
    }
  });

  it('when template files exceed the total cap, should refuse with the too-large code', async () => {
    // given: four 800 KiB references under the per-file cap but over the 3 MiB total cap
    // when: fetchGithubTemplate runs
    // then: the package is refused as too large
    const names = ['a.md', 'b.md', 'c.md', 'd.md'];
    const routes: Record<string, Reply> = {
      [openDesignContentsUrl('design-templates/beta/references')]: {
        body: JSON.stringify(names.map((name) => ({ name, type: 'file' })))
      },
      [openDesignRawUrl('template', 'beta', 'SKILL.md')]: { body: SKILL_MD }
    };
    for (const name of names) {
      routes[openDesignRawUrl('template', 'beta', `references/${name}`)] = {
        body: 'y'.repeat(800 * 1024)
      };
    }
    const result = await fetchGithubTemplate(
      inputFor({ kind: 'template', slug: 'beta', fetch: fakeFetch(routes) })
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe(REMOTE_CODES.tooLarge);
      expect(result.message).toContain('3 MiB cap');
    }
  });

  it('when a template file fetch fails after listing, should propagate the remote failure', async () => {
    // given: an empty references listing and a SKILL.md served with HTTP 500
    // when: fetchGithubTemplate runs
    // then: the remote HTTP failure is returned
    const routes: Record<string, Reply> = {
      [openDesignContentsUrl('design-templates/beta/references')]: { body: '[]' },
      [openDesignRawUrl('template', 'beta', 'SKILL.md')]: { status: 500, body: 'nope' }
    };
    const result = await fetchGithubTemplate(
      inputFor({ kind: 'template', slug: 'beta', fetch: fakeFetch(routes) })
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe(REMOTE_CODES.http);
      expect(result.message).toContain('GitHub answered 500');
    }
  });
});

describe('Scenario: render — default fetch seam and result fields', () => {
  it('when no fetch function is injected, should route system and template reads through global fetch', async () => {
    // given: a stubbed global fetch serving both a system package and a template listing
    // when: fetchGithubSystem and fetchGithubTemplate run without an injected fetch
    // then: both succeed and every request went through the global fetch stub
    const root = workspace();
    const systemMap: Record<string, string> = {
      [openDesignRawUrl('system', 'alpha', 'manifest.json')]: manifestJson('alpha', {
        description: 'Alpha summary'
      }),
      [openDesignRawUrl('system', 'alpha', 'DESIGN.md')]: DESIGN_MD,
      [openDesignRawUrl('system', 'alpha', 'tokens.css')]: TOKENS_CSS,
      [openDesignContentsUrl('design-templates/beta/references')]: '[]',
      [openDesignRawUrl('template', 'beta', 'SKILL.md')]: SKILL_MD
    };
    const globalCalls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        globalCalls.push(url);
        const body = systemMap[url] ?? '';
        return Promise.resolve({
          status: systemMap[url] === undefined ? 404 : 200,
          headers: {
            get: (name: string) => (name.toLowerCase() === 'content-type' ? 'text/plain' : null)
          },
          text: () => Promise.resolve(body)
        });
      })
    );

    const system = okResult(
      await fetchGithubSystem({
        kind: 'system',
        slug: 'alpha',
        projectRoot: root,
        sessionId: SESSION
      })
    );
    const template = okResult(
      await fetchGithubTemplate({
        kind: 'template',
        slug: 'beta',
        projectRoot: root,
        sessionId: SESSION
      })
    );

    expect(system.description).toBe('Alpha summary');
    expect(system.provenance.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(template.files).toEqual(['SKILL.md']);
    expect(globalCalls).toContain(openDesignRawUrl('system', 'alpha', 'tokens.css'));
    expect(globalCalls).toContain(openDesignContentsUrl('design-templates/beta/references'));
  });
});
