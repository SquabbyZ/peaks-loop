// tests/unit/cli/commands/sediment-query-commands.test.ts
// The read-only `peaks skill sediment` verbs: search, recent and show, driven
// against a temp pool home. Covers query sources, case-insensitive matching,
// manifest skipping/warnings, --since filtering, corrupt manifests and error
// envelopes.
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import { parseFlags } from '../../../../src/cli/commands/sediment-argv-flags.js';
import type { SedimentContext } from '../../../../src/cli/commands/sediment-command-shared.js';
import { recent, search, show } from '../../../../src/cli/commands/sediment-query-commands.js';

declareDimensions('tests/unit/cli/commands/sediment-query-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const DAY_MS = 86_400_000;

let ws: TmpWorkspace;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-sediment-query-');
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

function writeBee(home: string, name: string, manifest: unknown): void {
  const dir = beeDir(home, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest), 'utf8');
}

function writeRawManifest(home: string, name: string, content: string): void {
  const dir = beeDir(home, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'manifest.json'), content, 'utf8');
}

describe('(behavior) search query sources and matching', () => {
  it('when search has no query, should return the missing-arg error', () => {
    // given: a search verb with no positional query and no --q flag
    // when: search runs
    // then: it returns MISSING_ARG
    expect(search(ctx(ws.path, ['search']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: search requires <query>'
    });
  });

  it('when the bees directory is absent, should return empty matches and warnings', () => {
    // given: a home with no pool bees directory
    // when: search runs with a query
    // then: the data carries empty arrays
    expect(search(ctx(ws.path, ['search', 'anything']))).toEqual({
      ok: true,
      data: { matches: [], warnings: [] }
    });
  });

  it('when a positional query matches name or description case-insensitively, should report the match', () => {
    // given: bees whose name and description contain a mixed-case term
    // when: search runs with the lowercase positional query
    // then: the matching bee fields are returned
    writeBee(ws.path, 'bee-a', {
      name: 'AlphaBee',
      description: 'Lint helper',
      source: 'user',
      promotion_status: 'candidate'
    });
    writeBee(ws.path, 'bee-b', {
      name: 'beta',
      description: 'FORMATTER thing',
      source: 'system',
      promotion_status: 'stable'
    });
    const result = search(ctx(ws.path, ['search', 'lint']));
    expect(result).toEqual({
      ok: true,
      data: {
        matches: [
          {
            name: 'AlphaBee',
            description: 'Lint helper',
            source: 'user',
            promotion_status: 'candidate'
          }
        ],
        warnings: []
      }
    });
  });

  it('when the query is supplied through the --q flag, should match descriptions and names', () => {
    // given: a bee matched only through its uppercase description
    // when: search runs with --q in different casing
    // then: the bee is found through the flag value
    writeBee(ws.path, 'bee-b', { name: 'beta', description: 'FORMATTER thing' });
    const result = search(ctx(ws.path, ['search', '--q', 'formatter']));
    expect(result.ok).toBe(true);
    const data = result.data as { matches: Array<Record<string, unknown>> };
    expect(data.matches).toHaveLength(1);
    expect(data.matches[0]?.['name']).toBe('beta');
  });

  it('when a manifest lacks name or description fields, should treat them as empty strings', () => {
    // given: one bee with only a description and one with only a name
    // when: search runs for a term in each field
    // then: matching uses the missing field as an empty string
    writeBee(ws.path, 'bee-desc', { description: 'solo-description-token' });
    writeBee(ws.path, 'bee-name', { name: 'solo-name-token' });
    const byDesc = search(ctx(ws.path, ['search', 'solo-description-token'])).data as {
      matches: Array<Record<string, unknown>>;
    };
    expect(byDesc.matches).toEqual([
      {
        name: undefined,
        description: 'solo-description-token',
        source: undefined,
        promotion_status: undefined
      }
    ]);
    const byName = search(ctx(ws.path, ['search', 'solo-name-token'])).data as {
      matches: Array<Record<string, unknown>>;
    };
    expect(byName.matches[0]?.['name']).toBe('solo-name-token');
  });
});

describe('(integration) manifest walking and pool filesystem', () => {
  it('when a bee directory has no manifest or an unreadable manifest, should skip or warn', () => {
    // given: a directory without manifest.json and one with malformed JSON
    // when: search walks the bees directory
    // then: the missing manifest is skipped and the malformed one produces a warning
    mkdirSync(beeDir(ws.path, 'bee-no-manifest'), { recursive: true });
    writeRawManifest(ws.path, 'bee-bad', '{not-json');
    writeBee(ws.path, 'bee-ok', { name: 'good-one' });
    const result = search(ctx(ws.path, ['search', 'good']));
    expect(result.ok).toBe(true);
    const data = result.data as { matches: unknown[]; warnings: string[] };
    expect(data.matches).toHaveLength(1);
    expect(data.warnings).toHaveLength(1);
    expect(data.warnings[0]).toMatch(/^skipped bee-bad: /);
  });

  it('when a manifest read throws a non-Error value, should stringify it in the warning', () => {
    // given: a malformed manifest and JSON.parse throwing a raw string
    // when: search walks the bees directory
    // then: the warning carries String(error)
    writeRawManifest(ws.path, 'bee-raw', '{bad');
    vi.spyOn(JSON, 'parse').mockImplementationOnce(() => {
      throw 'raw-failure';
    });
    const result = search(ctx(ws.path, ['search', 'anything']));
    const data = result.data as { warnings: string[] };
    expect(data.warnings).toEqual(['skipped bee-raw: raw-failure']);
  });

  it('when recent uses the default window, should include only manifests touched in the last 7 days', () => {
    // given: a fresh bee, an 8-day-old bee and one without a timestamp
    // when: recent runs with no --since flag
    // then: only the fresh bee is returned
    writeBee(ws.path, 'bee-fresh', {
      name: 'fresh',
      lastTouchedAt: new Date(Date.now() - DAY_MS).toISOString(),
      promotion_status: 'candidate'
    });
    writeBee(ws.path, 'bee-old', {
      name: 'old',
      lastTouchedAt: new Date(Date.now() - 8 * DAY_MS).toISOString()
    });
    writeBee(ws.path, 'bee-none', { name: 'none', lastTouchedAt: 42 });
    const result = recent(ctx(ws.path, ['recent']));
    expect(result).toEqual({
      ok: true,
      data: {
        matches: [
          {
            name: 'fresh',
            lastTouchedAt: expect.any(String),
            promotion_status: 'candidate'
          }
        ],
        warnings: []
      }
    });
  });

  it('when recent receives a custom --since window, should honor the cutoff', () => {
    // given: a 10-day-old bee and a 40-day-old bee
    // when: recent runs with --since 30d
    // then: the 10-day-old bee is included and the 40-day-old one is not
    const tenDays = new Date(Date.now() - 10 * DAY_MS).toISOString();
    const fortyDays = new Date(Date.now() - 40 * DAY_MS).toISOString();
    writeBee(ws.path, 'bee-10', { name: 'ten', lastTouchedAt: tenDays });
    writeBee(ws.path, 'bee-40', { name: 'forty', lastTouchedAt: fortyDays });
    const result = recent(ctx(ws.path, ['recent', '--since', '30d']));
    expect(result.ok).toBe(true);
    const data = result.data as { matches: Array<{ name: string }> };
    expect(data.matches.map((entry) => entry.name)).toEqual(['ten']);
  });

  it('when recent has an empty pool, should return empty matches without warnings', () => {
    // given: a home with no bees directory
    // when: recent runs with a valid window
    // then: the result is ok with empty matches
    expect(recent(ctx(ws.path, ['recent', '--since', '1d']))).toEqual({
      ok: true,
      data: { matches: [], warnings: [] }
    });
  });

  it('when show finds a bee manifest, should return its parsed JSON data', () => {
    // given: a bee with a manifest
    // when: show runs for its name
    // then: the parsed manifest is returned as data
    const manifest = { name: 'bee-show', description: 'shown' };
    writeBee(ws.path, 'bee-show', manifest);
    expect(show(ctx(ws.path, ['show', 'bee-show']))).toEqual({ ok: true, data: manifest });
  });
});

describe('(render) recent and search envelope shapes', () => {
  it('when search matches nothing, should still return ok with empty matches', () => {
    // given: one bee that does not contain the query
    // when: search runs
    // then: the data envelope has an empty matches array
    writeBee(ws.path, 'bee-a', { name: 'alpha', description: 'first' });
    expect(search(ctx(ws.path, ['search', 'zzz']))).toEqual({
      ok: true,
      data: { matches: [], warnings: [] }
    });
  });

  it('when recent scans a malformed manifest, should include the warning alongside matches', () => {
    // given: a fresh bee and a corrupt manifest
    // when: recent runs
    // then: the warning is reported in the data envelope
    writeBee(ws.path, 'bee-fresh', {
      name: 'fresh',
      lastTouchedAt: new Date().toISOString()
    });
    writeRawManifest(ws.path, 'bee-bad', '{oops');
    const result = recent(ctx(ws.path, ['recent', '--since', '7d']));
    expect(result.ok).toBe(true);
    const data = result.data as { matches: Array<{ name: string }>; warnings: string[] };
    expect(data.matches).toHaveLength(1);
    expect(data.warnings[0]).toMatch(/^skipped bee-bad: /);
  });
});

describe('(a11y) validation and corrupt-manifest errors', () => {
  it('when recent receives a malformed --since value, should return the missing-arg error', () => {
    // given: --since values without the Nd shape
    // when: recent runs for each
    // then: each returns the same MISSING_ARG text
    for (const since of ['7', 'week', '-3d', '7days']) {
      expect(recent(ctx(ws.path, ['recent', '--since', since]))).toEqual({
        ok: false,
        error: 'MISSING_ARG: recent requires --since Nd (e.g. 7d)'
      });
    }
  });

  it('when show has no name, should return MISSING_ARG', () => {
    // given: a show verb with no bee name
    // when: show runs
    // then: it returns the missing-name error
    expect(show(ctx(ws.path, ['show']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: show requires <name>'
    });
  });

  it('when show targets a missing bee, should return BEE_NOT_FOUND', () => {
    // given: a bee name with no manifest on disk
    // when: show runs
    // then: BEE_NOT_FOUND is returned
    expect(show(ctx(ws.path, ['show', 'bee-missing']))).toEqual({
      ok: false,
      error: 'BEE_NOT_FOUND'
    });
  });

  it('when show reads a corrupt manifest, should report MANIFEST_CORRUPT with the error text', () => {
    // given: a bee with malformed JSON
    // when: show runs
    // then: the error starts with MANIFEST_CORRUPT
    writeRawManifest(ws.path, 'bee-corrupt', '{broken');
    const result = show(ctx(ws.path, ['show', 'bee-corrupt']));
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/^MANIFEST_CORRUPT: /);
  });

  it('when show catches a non-Error parse failure, should stringify the thrown value', () => {
    // given: a readable manifest and JSON.parse throwing a raw string
    // when: show runs
    // then: the error carries the stringified value
    writeRawManifest(ws.path, 'bee-raw-show', '{}');
    vi.spyOn(JSON, 'parse').mockImplementationOnce(() => {
      throw 'string-boom';
    });
    expect(show(ctx(ws.path, ['show', 'bee-raw-show']))).toEqual({
      ok: false,
      error: 'MANIFEST_CORRUPT: string-boom'
    });
  });
});
