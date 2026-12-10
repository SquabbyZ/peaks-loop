// tests/unit/design/open-design-catalog.test.ts
//
// The OpenDesign catalog: a local `design-systems/` (or `design-templates/`) tree is
// scanned first; when it is absent or empty the fixed official GitHub directory
// is listed and each manifest (or SKILL.md) is read with bounded concurrency and
// a runtime cache. A malformed package is a named skip; a GitHub failure is a
// blocked result with a next action. Nothing outside the session runtime is
// written.
//
// Dimensions covered:
//   - behavior:    local scan, auto fallback, template scan, skips
//   - integration: real directories on disk and an injected GitHub fetch seam
//   - a11y:        every refusal/skip carries a stable code or a sentence
//   - render:      omitted — the catalog returns a value; the CLI renders it
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  catalogOpenDesign,
  type CatalogResult
} from '../../../src/services/design/open-design/catalog.js';
import { REMOTE_CODES, type FetchLike } from '../../../src/services/design/open-design/remote.js';

declareDimensions(
  'tests/unit/design/open-design-catalog.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the catalog returns a value; the CLI renders the envelope' }]
);

const LIST_URL = 'https://api.github.com/repos/nexu-io/open-design/contents/design-systems';
const TEMPLATE_LIST_URL =
  'https://api.github.com/repos/nexu-io/open-design/contents/design-templates';
const raw = (path: string): string =>
  `https://raw.githubusercontent.com/nexu-io/open-design/main/${path}`;

const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function workspace(): string {
  const created = mkdtempSync(join(tmpdir(), 'peaks-od-catalog-'));
  roots.push(created);
  return created;
}

function manifestJson(id: string, name = id): string {
  return JSON.stringify({
    schemaVersion: 'od-design-system-project/v1',
    id,
    name,
    category: 'Productivity & SaaS',
    description: `${name} summary`,
    source: { type: 'official' },
    files: { design: 'DESIGN.md', tokens: 'tokens.css' }
  });
}

/** Write a local systems package; only the manifest is read by the catalog. */
function writeSystem(root: string, id: string, manifest: string): void {
  const dir = join(root, 'design-systems', id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'manifest.json'), manifest);
}

type Reply = { status?: number; body?: string };

function fakeFetch(routes: Record<string, Reply>, calls: string[] = []): FetchLike {
  return (url) => {
    calls.push(url);
    const reply = routes[url] ?? { status: 404, body: 'not found' };
    return Promise.resolve({
      status: reply.status ?? 200,
      headers: { get: () => 'text/plain' },
      text: () => Promise.resolve(reply.body ?? '')
    });
  };
}

function entriesOf(result: CatalogResult): { id: string; source: string; path: string }[] {
  return result.ok ? result.entries.map(({ id, source, path }) => ({ id, source, path })) : [];
}

describe('Scenario: behavior — the local catalog', () => {
  it('when a local systems tree is scanned, should list valid packages and skip a broken one', async () => {
    // given: one valid package and one malformed manifest
    // when: the catalog runs with --source local
    // then: the valid entry is returned and the broken one is a named skip
    const root = workspace();
    writeSystem(root, 'alpha', manifestJson('alpha', 'Alpha'));
    writeSystem(root, 'broken', '{ not json');
    const result = await catalogOpenDesign({ kind: 'system', dir: root, source: 'local' });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.source).toBe('local');
      expect(result.entries.map((entry) => entry.id)).toEqual(['alpha']);
      expect(result.entries[0]?.name).toBe('Alpha');
      expect(result.skipped.map((skip) => skip.id)).toEqual(['broken']);
      expect(result.skipped[0]?.reason).toContain('JSON');
    }
  });

  it('when a local templates tree is scanned, should read the SKILL.md title and summary', async () => {
    // given: a template with an H1 and a blockquote summary
    // when: the catalog runs for templates
    // then: the title and summary become the name and description
    const root = workspace();
    const dir = join(root, 'design-templates', 'beta');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'SKILL.md'),
      '# Beta Direction\n\n> A calm, typographic reference.\n\n## Use\n'
    );
    const result = await catalogOpenDesign({ kind: 'template', dir: root, source: 'local' });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.entries[0]?.name).toBe('Beta Direction');
      expect(result.entries[0]?.description).toBe('A calm, typographic reference.');
      expect(result.entries[0]?.category).toBe('Template');
    }
  });

  it('when the local tree is empty and the source is local, should refuse rather than fall back', async () => {
    // given: an empty local directory
    // when: the catalog runs with --source local
    // then: it refuses instead of reaching GitHub
    const root = workspace();
    const result = await catalogOpenDesign({ kind: 'system', dir: root, source: 'local' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('DESIGN_CATALOG_LOCAL_EMPTY');
  });
});

describe('Scenario: integration — the GitHub fallback and its cache', () => {
  it('when the local tree is empty and the source is auto, should list GitHub manifests', async () => {
    // given: a listing of two directories, one with a valid manifest
    // when: the catalog runs
    // then: the valid one is returned with source github and the broken one is skipped
    const calls: string[] = [];
    const fetchImpl = fakeFetch(
      {
        [LIST_URL]: {
          body: JSON.stringify([
            { name: 'alpha', type: 'dir' },
            { name: 'broken', type: 'dir' }
          ])
        },
        [raw('design-systems/alpha/manifest.json')]: { body: manifestJson('alpha') },
        [raw('design-systems/broken/manifest.json')]: { body: '{}' }
      },
      calls
    );
    const runtimeDir = join(workspace(), 'runtime');
    const result = await catalogOpenDesign({
      kind: 'system',
      dir: workspace(),
      source: 'auto',
      fetch: fetchImpl,
      runtimeDir
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.source).toBe('github');
      expect(result.entries.map((entry) => entry.id)).toEqual(['alpha']);
      expect(result.skipped.map((skip) => skip.id)).toEqual(['broken']);
    }
    expect(existsSync(join(runtimeDir, 'cache', 'systems', 'alpha', 'manifest.json'))).toBe(true);
  });

  it('when the catalog runs twice, should reuse the cached manifest', async () => {
    // given: a runtime cache seeded by a first GitHub catalog run
    // when: the catalog runs again
    // then: the manifest is not fetched a second time
    const calls: string[] = [];
    const fetchImpl = fakeFetch(
      {
        [LIST_URL]: { body: JSON.stringify([{ name: 'alpha', type: 'dir' }]) },
        [raw('design-systems/alpha/manifest.json')]: { body: manifestJson('alpha') }
      },
      calls
    );
    const runtimeDir = join(workspace(), 'runtime');
    const input = {
      kind: 'system' as const,
      source: 'github' as const,
      fetch: fetchImpl,
      runtimeDir
    };
    await catalogOpenDesign(input);
    const first = calls.filter((url) => url.endsWith('/alpha/manifest.json')).length;
    await catalogOpenDesign(input);
    const second = calls.filter((url) => url.endsWith('/alpha/manifest.json')).length;
    expect(first).toBe(1);
    expect(second).toBe(1);
  });

  it('when GitHub rate-limits the listing, should block with a next action', async () => {
    // given: a 403 listing answer
    // when: the catalog runs
    // then: the refusal is the blocked code and it offers a local fallback
    const result = await catalogOpenDesign({
      kind: 'system',
      source: 'github',
      fetch: fakeFetch({ [LIST_URL]: { status: 403, body: 'rate limited' } })
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe(REMOTE_CODES.rateLimited);
      expect(result.actions.length).toBeGreaterThan(0);
    }
  });

  it('when a GitHub template is listed, should read its SKILL.md for the picker', async () => {
    // given: a template directory whose SKILL.md has a title and summary
    // when: the template catalog runs
    // then: the entry carries the upstream title and summary
    const fetchImpl = fakeFetch({
      [TEMPLATE_LIST_URL]: { body: JSON.stringify([{ name: 'beta', type: 'dir' }]) },
      [raw('design-templates/beta/SKILL.md')]: { body: '# Beta\n\n> Upstream summary.\n' }
    });
    const result = await catalogOpenDesign({
      kind: 'template',
      source: 'github',
      fetch: fetchImpl
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.entries[0]?.id).toBe('beta');
      expect(result.entries[0]?.name).toBe('Beta');
      expect(result.entries[0]?.description).toBe('Upstream summary.');
    }
  });
});

describe('Scenario: a11y — failures name the next step', () => {
  it('when the GitHub listing is not JSON, should block without inventing entries', async () => {
    // given: a listing body that is not an array
    // when: the catalog runs
    // then: no entry is returned and the refusal offers a next action
    const result = await catalogOpenDesign({
      kind: 'system',
      source: 'github',
      fetch: fakeFetch({ [LIST_URL]: { body: '{"message":"not found"}' } })
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(entriesOf(result)).toEqual([]);
      expect(result.actions.length).toBeGreaterThan(0);
    }
  });

  it('when a GitHub manifest is missing, should skip it and keep the valid ones', async () => {
    // given: two listed directories where one manifest 404s
    // when: the catalog runs
    // then: the missing package is a named skip, not a crash and not an entry
    const fetchImpl = fakeFetch({
      [LIST_URL]: {
        body: JSON.stringify([
          { name: 'alpha', type: 'dir' },
          { name: 'gone', type: 'dir' }
        ])
      },
      [raw('design-systems/alpha/manifest.json')]: { body: manifestJson('alpha') }
    });
    const result = await catalogOpenDesign({ kind: 'system', source: 'github', fetch: fetchImpl });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.entries.map((entry) => entry.id)).toEqual(['alpha']);
      expect(result.skipped.map((skip) => skip.id)).toEqual(['gone']);
      expect(result.skipped[0]?.reason.length).toBeGreaterThan(0);
    }
  });
});
