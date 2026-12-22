// tests/unit/services/design/open-design/catalog-github.test.ts
//
// Behaviour coverage for the GitHub half of the OpenDesign catalog: listing
// parsing, manifest and SKILL.md reads with runtime caching, named skips for
// malformed packages and blocking failures for listing/rate-limit errors.
//
// Dimensions covered: behavior, integration, render, a11y.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../../_setup/4dim-template.js';
import {
  systemCacheDir,
  templateCacheDir
} from '../../../../../src/services/design/open-design/cache.js';
import { scanGithub } from '../../../../../src/services/design/open-design/catalog-github.js';
import type { CatalogInput } from '../../../../../src/services/design/open-design/catalog-model.js';
import {
  REMOTE_CODES,
  openDesignContentsUrl,
  openDesignRawUrl,
  type FetchLike,
  type OpenDesignKind
} from '../../../../../src/services/design/open-design/remote.js';

declareDimensions('tests/unit/services/design/open-design/catalog-github.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function workspace(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-catalog-github-'));
  roots.push(root);
  return root;
}

function writeText(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, 'utf8');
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

function manifest(id: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    schemaVersion: 'od-design-system-project/v1',
    id,
    name: id.toUpperCase(),
    category: 'Brand',
    source: { type: 'official' },
    files: { design: 'DESIGN.md', tokens: 'tokens.css' },
    ...extra
  });
}

function inputFor(kind: OpenDesignKind, runtimeDir?: string): CatalogInput {
  return runtimeDir === undefined ? { kind } : { kind, runtimeDir };
}

const SYSTEM_LIST = openDesignContentsUrl('design-systems');
const TEMPLATE_LIST = openDesignContentsUrl('design-templates');
const manifestUrl = (slug: string): string => openDesignRawUrl('system', slug, 'manifest.json');
const skillUrl = (slug: string): string => openDesignRawUrl('template', slug, 'SKILL.md');

describe('Scenario: behavior — listing validation and parsing', () => {
  it('when a listing mixes valid and invalid entries, should keep only safe dirs sorted', async () => {
    // given: a listing with valid dirs plus files, unsafe slugs, null, arrays, numbers and strings
    // when: scanGithub walks the system directory
    // then: only valid directory slugs survive, sorted, each with a GitHub entry
    const listing = [
      { name: 'zeta', type: 'dir' },
      { name: 'alpha', type: 'dir' },
      { name: 'alpha-two', type: 'dir' },
      { name: 'beta', type: 'file' },
      { name: 'Bad_Slug', type: 'dir' },
      { name: '..', type: 'dir' },
      { name: 7, type: 'dir' },
      { type: 'dir' },
      null,
      ['a'],
      'text',
      3
    ];
    const routes: Record<string, Reply> = {
      [SYSTEM_LIST]: { body: JSON.stringify(listing) },
      [manifestUrl('zeta')]: { body: manifest('zeta') },
      [manifestUrl('alpha')]: { body: manifest('alpha', { description: 'Alpha desc' }) },
      [manifestUrl('alpha-two')]: { body: manifest('alpha-two') }
    };
    const result = await scanGithub('system', inputFor('system'), fakeFetch(routes));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entries.map((entry) => entry.id)).toEqual(['alpha', 'alpha-two', 'zeta']);
    expect(result.skipped).toEqual([]);
    expect(result.entries[0]).toEqual({
      id: 'alpha',
      name: 'ALPHA',
      category: 'Brand',
      description: 'Alpha desc',
      path: 'design-systems/alpha',
      source: 'github'
    });
    expect(result.entries[2]?.description).toBe('');
  });

  it('when the listing JSON is invalid or not an array, should refuse as blocked', async () => {
    // given: two listing bodies — malformed JSON and a JSON object
    // when: scanGithub reads each
    // then: each refusal uses the blocked code with the named parse reason
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['not-json', 'the listing is not valid JSON'],
      ['{"x":1}', 'the listing is not an array']
    ];
    for (const [body, reason] of cases) {
      const result = await scanGithub(
        'system',
        inputFor('system'),
        fakeFetch({ [SYSTEM_LIST]: { body } })
      );
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.code).toBe(REMOTE_CODES.rateLimited);
      expect(result.message).toContain(reason);
      expect(result.actions[0]).toContain('Provide a local OpenDesign clone');
    }
  });

  it('when the listing read fails, should propagate the remote failure', async () => {
    // given: a fetch seam rejecting with a network error
    // when: scanGithub attempts to list the directory
    // then: the network failure is returned unchanged
    const failing: FetchLike = () => Promise.reject(new Error('socket hang up'));
    const result = await scanGithub('system', inputFor('system'), failing);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe(REMOTE_CODES.network);
    expect(result.message).toContain('socket hang up');
  });
});

describe('Scenario: integration — packages, cache reuse and runtime writes', () => {
  it('when a system manifest is malformed or has no description, should skip or default', async () => {
    // given: a listing of three system packages, one malformed and one without a description
    // when: scanGithub runs with a cache directory
    // then: the malformed package is a named skip and the minimal entry has an empty description
    const root = workspace();
    const runtimeDir = join(root, 'runtime');
    const routes: Record<string, Reply> = {
      [SYSTEM_LIST]: {
        body: JSON.stringify(['alpha', 'bad', 'minimal'].map((name) => ({ name, type: 'dir' })))
      },
      [manifestUrl('alpha')]: { body: manifest('alpha', { description: 'Alpha desc' }) },
      [manifestUrl('bad')]: { body: '{not json' },
      [manifestUrl('minimal')]: { body: manifest('minimal') }
    };
    const result = await scanGithub('system', inputFor('system', runtimeDir), fakeFetch(routes));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entries.map((entry) => entry.id)).toEqual(['alpha', 'minimal']);
    expect(result.entries[0]?.description).toBe('Alpha desc');
    expect(result.entries[1]?.description).toBe('');
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0]?.id).toBe('bad');
    expect(result.skipped[0]?.reason).toContain('manifest.json is invalid');
    expect(existsSync(join(systemCacheDir(runtimeDir, 'alpha'), 'manifest.json'))).toBe(true);
  });

  it('when cached manifests are valid or malformed, should reuse or refetch and overwrite', async () => {
    // given: a valid cached manifest and a malformed cached manifest beside a fresh remote
    // when: scanGithub runs with the runtime cache enabled
    // then: the valid cache avoids a request and the malformed cache is refetched and replaced
    const root = workspace();
    const runtimeDir = join(root, 'runtime');
    const cachedText = manifest('cached', { description: 'From cache' });
    writeText(join(systemCacheDir(runtimeDir, 'cached'), 'manifest.json'), cachedText);
    writeText(join(systemCacheDir(runtimeDir, 'stale'), 'manifest.json'), '{broken');
    const remoteText = manifest('stale', { description: 'Fresh' });
    const calls: string[] = [];
    const routes: Record<string, Reply> = {
      [SYSTEM_LIST]: {
        body: JSON.stringify(['cached', 'stale'].map((name) => ({ name, type: 'dir' })))
      },
      [manifestUrl('stale')]: { body: remoteText }
    };
    const result = await scanGithub(
      'system',
      inputFor('system', runtimeDir),
      fakeFetch(routes, calls)
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entries.map((entry) => entry.description)).toEqual(['From cache', 'Fresh']);
    expect(calls).not.toContain(manifestUrl('cached'));
    expect(calls).toContain(manifestUrl('stale'));
    expect(readFileSync(join(systemCacheDir(runtimeDir, 'stale'), 'manifest.json'), 'utf8')).toBe(
      remoteText
    );
  });

  it('when template packages are scanned, should cache SKILL.md and fall back to slug fields', async () => {
    // given: one cached template, one remote template, one 500 failure and one heading-less skill
    // when: scanGithub walks the template directory with a runtime cache
    // then: cached and remote titles appear, the failure is skipped and the bare slug defaults apply
    const root = workspace();
    const runtimeDir = join(root, 'runtime');
    writeText(
      join(templateCacheDir(runtimeDir, 'cached-tpl'), 'SKILL.md'),
      '# Cached Title\n\n> Cached summary.\n'
    );
    const calls: string[] = [];
    const routes: Record<string, Reply> = {
      [TEMPLATE_LIST]: {
        body: JSON.stringify(
          ['cached-tpl', 'remote-tpl', 'missing-tpl', 'bad-tpl'].map((name) => ({
            name,
            type: 'dir'
          }))
        )
      },
      [skillUrl('remote-tpl')]: { body: '# Remote Title\n\n> Remote summary.\n' },
      [skillUrl('missing-tpl')]: { status: 500, body: 'boom' },
      [skillUrl('bad-tpl')]: { body: 'no headings or quote' }
    };
    const result = await scanGithub(
      'template',
      inputFor('template', runtimeDir),
      fakeFetch(routes, calls)
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entries.map((entry) => entry.id)).toEqual([
      'bad-tpl',
      'cached-tpl',
      'remote-tpl'
    ]);
    expect(result.entries[0]).toMatchObject({
      name: 'bad-tpl',
      description: '',
      category: 'Template',
      path: 'design-templates/bad-tpl',
      source: 'github'
    });
    expect(result.entries[1]).toMatchObject({
      name: 'Cached Title',
      description: 'Cached summary.'
    });
    expect(result.entries[2]).toMatchObject({
      name: 'Remote Title',
      description: 'Remote summary.'
    });
    expect(result.skipped).toEqual([
      { id: 'missing-tpl', reason: 'GitHub answered 500 for ' + skillUrl('missing-tpl') }
    ]);
    expect(calls).not.toContain(skillUrl('cached-tpl'));
    expect(existsSync(join(templateCacheDir(runtimeDir, 'remote-tpl'), 'SKILL.md'))).toBe(true);
  });

  it('when runtimeDir is omitted for a template scan, should read remotely without a cache', async () => {
    // given: a template scan input with no runtimeDir
    // when: scanGithub runs
    // then: the SKILL.md is fetched remotely and the parsed title and summary are returned
    const calls: string[] = [];
    const routes: Record<string, Reply> = {
      [TEMPLATE_LIST]: { body: JSON.stringify([{ name: 'tpl', type: 'dir' }]) },
      [skillUrl('tpl')]: { body: '# Tpl\n\n> Sum.\n' }
    };
    const result = await scanGithub('template', inputFor('template'), fakeFetch(routes, calls));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entries[0]).toMatchObject({ name: 'Tpl', description: 'Sum.' });
    expect(calls).toEqual([TEMPLATE_LIST, skillUrl('tpl')]);
  });

  it('when remote reads are blocking or non-blocking, should fail the scan or skip the package', async () => {
    // given: a 403 manifest, a 404 manifest and a rejecting template SKILL.md read
    // when: scanGithub runs each case
    // then: blocking failures end the scan and the 404 is a named skip
    const blocked = await scanGithub(
      'system',
      inputFor('system'),
      fakeFetch({
        [SYSTEM_LIST]: { body: JSON.stringify([{ name: 'alpha', type: 'dir' }]) },
        [manifestUrl('alpha')]: { status: 403 }
      })
    );
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.code).toBe(REMOTE_CODES.rateLimited);
      expect(blocked.message).toContain('rate-limited');
      expect(blocked.actions[0]).toContain('Provide a local OpenDesign clone');
    }

    const missing = await scanGithub(
      'system',
      inputFor('system'),
      fakeFetch({ [SYSTEM_LIST]: { body: JSON.stringify([{ name: 'alpha', type: 'dir' }]) } })
    );
    expect(missing.ok).toBe(true);
    if (missing.ok) {
      expect(missing.entries).toEqual([]);
      expect(missing.skipped[0]?.id).toBe('alpha');
      expect(missing.skipped[0]?.reason).toContain('does not exist');
    }

    const routes: Record<string, Reply> = {
      [TEMPLATE_LIST]: { body: JSON.stringify([{ name: 'tpl', type: 'dir' }]) }
    };
    const rejecting: FetchLike = (url) => {
      if (url === skillUrl('tpl')) return Promise.reject(new Error('reset'));
      return fakeFetch(routes)(url, { signal: new AbortController().signal, redirect: 'manual' });
    };
    const blockedTemplate = await scanGithub('template', inputFor('template'), rejecting);
    expect(blockedTemplate.ok).toBe(false);
    if (!blockedTemplate.ok) {
      expect(blockedTemplate.message).toContain('reset');
      expect(blockedTemplate.code).toBe(REMOTE_CODES.rateLimited);
    }
  });

  it('when more than eight packages are listed, should process every batch', async () => {
    // given: ten valid system slugs in one listing
    // when: scanGithub walks them across two bounded batches
    // then: all ten entries are returned in sorted order
    const names = Array.from({ length: 10 }, (_value, index) => `p${index}`);
    const routes: Record<string, Reply> = {
      [SYSTEM_LIST]: {
        body: JSON.stringify(names.map((name) => ({ name, type: 'dir' })))
      }
    };
    for (const name of names) routes[manifestUrl(name)] = { body: manifest(name) };
    const result = await scanGithub('system', inputFor('system'), fakeFetch(routes));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entries).toHaveLength(10);
    expect(result.entries[9]?.id).toBe('p9');
  });
});

describe('Scenario: render — the catalog result envelope shape', () => {
  it('when a scan succeeds, should include kind, source, entries and skipped keys', async () => {
    // given: a minimal successful system scan
    // when: scanGithub returns
    // then: the envelope carries ok, kind, source, entries and skipped
    const routes: Record<string, Reply> = {
      [SYSTEM_LIST]: { body: JSON.stringify([{ name: 'alpha', type: 'dir' }]) },
      [manifestUrl('alpha')]: { body: manifest('alpha') }
    };
    const result = await scanGithub('system', inputFor('system'), fakeFetch(routes));
    expect(Object.keys(result).sort()).toEqual(['entries', 'kind', 'ok', 'skipped', 'source']);
  });
});

describe('Scenario: a11y — refusal messages name the next action', () => {
  it('when the listing is malformed, should include the actionable clone hint', async () => {
    // given: a listing body that is not JSON
    // when: scanGithub refuses the scan
    // then: the refusal message and actions tell the reader what to do next
    const result = await scanGithub(
      'system',
      inputFor('system'),
      fakeFetch({ [SYSTEM_LIST]: { body: 'oops' } })
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('the GitHub listing could not be read');
    expect(result.actions).toEqual([
      'Provide a local OpenDesign clone or folder and retry; a known slug can still be fetched.'
    ]);
  });
});
