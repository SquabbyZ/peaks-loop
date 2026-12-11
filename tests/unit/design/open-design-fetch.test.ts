// tests/unit/design/open-design-fetch.test.ts
//
// The OpenDesign fetch primitive: a local package is used in place; otherwise
// the canonical files are fetched from the fixed official raw URL into the
// session runtime, validated and hashed. Slugs are strict, files are text-only
// and capped, a template fetch takes SKILL.md plus references and assets only
// with the explicit opt-in. No live network runs: the fetch seam is injected.
//
// Dimensions covered:
//   - behavior:    local-first, GitHub fallback, slug refusal, provenance
//   - integration: files written under the session runtime and reused from cache
//   - a11y:        every refusal is a stable code with a next action
//   - render:      omitted — the fetch returns a value; the CLI renders it
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { normalizePath, stableRealPath } from '../../../src/shared/path-utils.js';
import {
  fetchOpenDesign,
  type FetchResult
} from '../../../src/services/design/open-design/fetch.js';
import {
  OPEN_DESIGN_TOTAL_CAP_BYTES,
  REMOTE_CODES,
  type FetchLike
} from '../../../src/services/design/open-design/remote.js';
import { getSessionDir } from '../../../src/services/session/getSessionDir.js';

declareDimensions(
  'tests/unit/design/open-design-fetch.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the fetch returns a value; the CLI renders the envelope' }]
);

const SESSION = 'sid-1';
const raw = (path: string): string =>
  `https://raw.githubusercontent.com/nexu-io/open-design/main/${path}`;
const contents = (path: string): string =>
  `https://api.github.com/repos/nexu-io/open-design/contents/${path}`;

const MANIFEST = JSON.stringify({
  schemaVersion: 'od-design-system-project/v1',
  id: 'alpha',
  name: 'Alpha',
  category: 'Productivity & SaaS',
  description: 'Alpha summary',
  source: { type: 'official' },
  files: { design: 'DESIGN.md', tokens: 'tokens.css' }
});
const DESIGN_MD = '# Alpha\n\n> Alpha summary.\n\n## Visual Theme\n';
const TOKENS_CSS = ':root { --bg: #fff; --fg: #111; --accent: #2f6feb; }\n';

const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function workspace(): string {
  const created = mkdtempSync(join(tmpdir(), 'peaks-od-fetch-'));
  roots.push(created);
  return created;
}

function writeFile(path: string, body: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, body);
}

function writeLocalSystem(root: string, id: string): string {
  const dir = join(root, 'design-systems', id);
  writeFile(join(dir, 'manifest.json'), MANIFEST);
  writeFile(join(dir, 'DESIGN.md'), DESIGN_MD);
  writeFile(join(dir, 'tokens.css'), TOKENS_CSS);
  return dir;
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

function runtimePackage(projectRoot: string, slug: string): string {
  return join(getSessionDir(projectRoot, SESSION), 'design', 'open-design', slug);
}

function githubSystemRoutes(slug: string): Record<string, Reply> {
  return {
    [raw(`design-systems/${slug}/manifest.json`)]: { body: MANIFEST },
    [raw(`design-systems/${slug}/DESIGN.md`)]: { body: DESIGN_MD },
    [raw(`design-systems/${slug}/tokens.css`)]: { body: TOKENS_CSS }
  };
}

function okResult(result: FetchResult): Extract<FetchResult, { ok: true }> {
  if (!result.ok) throw new Error(`expected success, got ${result.code}: ${result.message}`);
  return result;
}

describe('Scenario: behavior — local first', () => {
  it('when a local system package exists, should use it in place and hash it', async () => {
    // given: a complete local package and no network seam
    // when: the fetch runs
    // then: the source is local, nothing is fetched and a sha256 is recorded
    const root = workspace();
    const dir = writeLocalSystem(root, 'alpha');
    const calls: string[] = [];
    const result = okResult(
      await fetchOpenDesign({
        kind: 'system',
        slug: 'alpha',
        dir: root,
        projectRoot: root,
        sessionId: SESSION,
        fetch: fakeFetch({}, calls)
      })
    );
    expect(result.source).toBe('local');
    expect(result.packageDir).toBe(normalizePath(stableRealPath(dir)));
    expect(result.provenance.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(result.name).toBe('Alpha');
    expect(calls).toEqual([]);
  });

  it('when the slug does not match the strict pattern, should refuse before any path join', async () => {
    // given: a traversal-shaped slug
    // when: the fetch runs
    // then: the refusal is the slug code and no request is made
    const calls: string[] = [];
    const result = await fetchOpenDesign({
      kind: 'system',
      slug: '../etc',
      source: 'github',
      projectRoot: workspace(),
      sessionId: SESSION,
      fetch: fakeFetch({}, calls)
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('DESIGN_FETCH_SLUG_INVALID');
    expect(calls).toEqual([]);
  });
});

describe('Scenario: integration — the GitHub fallback and the runtime cache', () => {
  it('when no local package exists, should write the canonical trio under the session runtime', async () => {
    // given: the three canonical raw files
    // when: the fetch runs
    // then: the files are written, validated and hashed with source github
    const root = workspace();
    const result = okResult(
      await fetchOpenDesign({
        kind: 'system',
        slug: 'alpha',
        source: 'github',
        projectRoot: root,
        sessionId: SESSION,
        fetch: fakeFetch(githubSystemRoutes('alpha'))
      })
    );
    const target = runtimePackage(root, 'alpha');
    expect(result.source).toBe('github');
    expect(result.files).toEqual(['manifest.json', 'DESIGN.md', 'tokens.css']);
    expect(readFileSync(join(target, 'tokens.css'), 'utf8')).toBe(TOKENS_CSS);
    expect(result.provenance.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(result.provenance.manifestSource['type']).toBe('official');
  });

  it('when the package was already fetched, should reuse the cache and record a license file', async () => {
    // given: a runtime package that already holds the trio and a LICENSE
    // when: the fetch runs with a seam that must not be called
    // then: no request runs and the license file name is recorded
    const root = workspace();
    const target = runtimePackage(root, 'alpha');
    writeFile(join(target, 'manifest.json'), MANIFEST);
    writeFile(join(target, 'DESIGN.md'), DESIGN_MD);
    writeFile(join(target, 'tokens.css'), TOKENS_CSS);
    writeFile(join(target, 'LICENSE'), 'MIT');
    const calls: string[] = [];
    const result = okResult(
      await fetchOpenDesign({
        kind: 'system',
        slug: 'alpha',
        source: 'github',
        projectRoot: root,
        sessionId: SESSION,
        fetch: fakeFetch({}, calls)
      })
    );
    expect(calls).toEqual([]);
    expect(result.provenance.license).toBe('LICENSE');
  });

  it('when a template is fetched by default, should take SKILL.md and references only', async () => {
    // given: a template with one reference and an assets directory
    // when: the fetch runs without --with-assets
    // then: SKILL.md and the reference are written and assets are never requested
    const root = workspace();
    const calls: string[] = [];
    const fetchImpl = fakeFetch(
      {
        [contents('design-templates/beta/references')]: {
          body: JSON.stringify([{ name: 'guide.md', type: 'file' }])
        },
        [raw('design-templates/beta/SKILL.md')]: { body: '# Beta\n\n> A calm reference.\n' },
        [raw('design-templates/beta/references/guide.md')]: { body: '# Guide\n' }
      },
      calls
    );
    const result = okResult(
      await fetchOpenDesign({
        kind: 'template',
        slug: 'beta',
        source: 'github',
        projectRoot: root,
        sessionId: SESSION,
        fetch: fetchImpl
      })
    );
    expect(result.files).toEqual(['SKILL.md', 'references/guide.md']);
    expect(result.name).toBe('Beta');
    expect(result.source).toBe('github');
    expect(calls.some((url) => url.includes('/assets'))).toBe(false);
    expect(
      existsSync(join(runtimePackage(root, 'templates'), 'beta', 'references', 'guide.md'))
    ).toBe(true);
  });

  it('when --with-assets is set, should also take the assets directory', async () => {
    // given: a template with one asset
    // when: the fetch runs with assets enabled
    // then: the asset is written under the runtime template directory
    const root = workspace();
    const fetchImpl = fakeFetch({
      [contents('design-templates/beta/references')]: {
        body: JSON.stringify([{ name: 'guide.md', type: 'file' }])
      },
      [contents('design-templates/beta/assets')]: {
        body: JSON.stringify([{ name: 'logo.txt', type: 'file' }])
      },
      [raw('design-templates/beta/SKILL.md')]: { body: '# Beta\n' },
      [raw('design-templates/beta/references/guide.md')]: { body: '# Guide\n' },
      [raw('design-templates/beta/assets/logo.txt')]: { body: 'logo' }
    });
    const result = okResult(
      await fetchOpenDesign({
        kind: 'template',
        slug: 'beta',
        source: 'github',
        projectRoot: root,
        sessionId: SESSION,
        withAssets: true,
        fetch: fetchImpl
      })
    );
    expect(result.files).toContain('assets/logo.txt');
  });
});

describe('Scenario: a11y — caps and refusals are actionable', () => {
  it('when one file is over the per-file cap, should refuse it', async () => {
    // given: a manifest one byte over 1 MiB
    // when: the fetch runs
    // then: the refusal is the too-large code
    const result = await fetchOpenDesign({
      kind: 'system',
      slug: 'alpha',
      source: 'github',
      projectRoot: workspace(),
      sessionId: SESSION,
      fetch: fakeFetch({
        ...githubSystemRoutes('alpha'),
        [raw('design-systems/alpha/manifest.json')]: {
          body: 'x'.repeat(1024 * 1024 + 1)
        }
      })
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(REMOTE_CODES.tooLarge);
  });

  it('when the template references exceed the total cap, should refuse the package', async () => {
    // given: four references of 800 KiB each, under the per-file cap
    // when: the fetch runs
    // then: the total cap is reported
    const root = workspace();
    const names = ['a.md', 'b.md', 'c.md', 'd.md'];
    const routes: Record<string, Reply> = {
      [contents('design-templates/beta/references')]: {
        body: JSON.stringify(names.map((name) => ({ name, type: 'file' })))
      },
      [raw('design-templates/beta/SKILL.md')]: { body: '# Beta\n' }
    };
    for (const name of names) {
      routes[raw(`design-templates/beta/references/${name}`)] = { body: 'y'.repeat(800 * 1024) };
    }
    const result = await fetchOpenDesign({
      kind: 'template',
      slug: 'beta',
      source: 'github',
      projectRoot: root,
      sessionId: SESSION,
      fetch: fakeFetch(routes)
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(REMOTE_CODES.tooLarge);
    expect(OPEN_DESIGN_TOTAL_CAP_BYTES).toBe(3 * 1024 * 1024);
  });

  it('when a file is not text, should refuse the body', async () => {
    // given: a SKILL.md served as octet-stream
    // when: the fetch runs
    // then: the content-type refusal is returned
    const result = await fetchOpenDesign({
      kind: 'template',
      slug: 'beta',
      source: 'github',
      projectRoot: workspace(),
      sessionId: SESSION,
      fetch: fakeFetch({
        [contents('design-templates/beta/references')]: { body: '[]' },
        [raw('design-templates/beta/SKILL.md')]: {
          body: '# Beta\n',
          contentType: 'application/octet-stream'
        }
      })
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(REMOTE_CODES.contentType);
  });

  it('when a local package is requested but missing, should refuse with a next action', async () => {
    // given: an empty local directory and --source local
    // when: the fetch runs
    // then: it refuses instead of reaching GitHub
    const result = await fetchOpenDesign({
      kind: 'system',
      slug: 'alpha',
      dir: workspace(),
      source: 'local',
      projectRoot: workspace(),
      sessionId: SESSION,
      fetch: fakeFetch({})
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('DESIGN_FETCH_LOCAL_MISSING');
      expect(result.actions.length).toBeGreaterThan(0);
    }
  });
});
