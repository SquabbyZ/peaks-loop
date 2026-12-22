// tests/unit/services/share/bundle-reader-related-bees.test.ts
//
// Behavior, integration and render coverage for `materialiseRelatedBees`:
// importable-entry filtering (id/bee_name), candidate-only lifecycle gate,
// default and explicit column values, manifest insertion, receiver-side
// bee_name collision preservation and the source-id -> receiver-id map.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { BundleImportToStableForbiddenError } from '../../../../src/services/share/bundle-reader-errors.js';
import { materialiseRelatedBees } from '../../../../src/services/share/bundle-reader-related-bees.js';
import { openStateDb } from '../../../../src/services/skillhub/sqlite-store.js';
import type {
  SqlInputValue,
  SqliteDatabase
} from '../../../../src/services/sqlite/sqlite-driver.js';

declareDimensions('tests/unit/services/share/bundle-reader-related-bees.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let tempDir: string;
let db: SqliteDatabase;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'peaks-related-bees-'));
  db = openStateDb(join(tempDir, 'state.db'));
});

afterEach(() => {
  db.close();
  rmSync(tempDir, { recursive: true, force: true });
});

function oneRow(sql: string, ...params: SqlInputValue[]): Record<string, unknown> | undefined {
  return db.prepare(sql).get(...params) as unknown as Record<string, unknown> | undefined;
}

function countRows(table: string, where = '1 = 1', ...params: SqlInputValue[]): number {
  const row = oneRow(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`, ...params);
  return Number(row?.['n'] ?? 0);
}

function entry(release: unknown, manifest?: unknown): Record<string, unknown> {
  const value: Record<string, unknown> = { bee_release: release };
  if (manifest !== undefined) value['manifest'] = manifest;
  return value;
}

function receiverId(map: Map<number, number>, srcId: number): number {
  const id = map.get(srcId);
  if (id === undefined) throw new Error(`missing source id ${String(srcId)}`);
  return id;
}

describe('(behavior) entry filtering and lifecycle gate', () => {
  it('when relatedBees is empty, should return an empty map without touching the database', () => {
    // given: no related bee entries
    // when: materialiseRelatedBees runs
    // then: the result is an empty Map and no bee_release row is written
    const result = materialiseRelatedBees(db, []);

    expect(result).toBeInstanceOf(Map);
    expect(result.size).toBe(0);
    expect(countRows('bee_release')).toBe(0);
  });

  it('when entries have invalid ids or missing names, should skip every one of them', () => {
    // given: entries with absent release, missing/zero/negative/fractional/non-numeric ids and missing/empty names
    // when: materialiseRelatedBees runs
    // then: none produces a mapping or insert
    const entries: unknown[] = [
      {},
      { bee_release: null },
      { bee_release: { bee_name: 'no-id' } },
      { bee_release: { id: 0, bee_name: 'zero' } },
      { bee_release: { id: -3, bee_name: 'negative' } },
      { bee_release: { id: 1.5, bee_name: 'float' } },
      { bee_release: { id: 'abc', bee_name: 'nan' } },
      { bee_release: { id: 5 } },
      { bee_release: { id: 6, bee_name: null } },
      { bee_release: { id: 7, bee_name: '' } }
    ];

    const result = materialiseRelatedBees(db, entries);

    expect(result.size).toBe(0);
    expect(countRows('bee_release')).toBe(0);
  });

  it('when raw entries are null or primitive alongside a valid entry, should skip the malformed ones', () => {
    // given: null, undefined, string and number raw entries before one valid entry
    // when: materialiseRelatedBees runs
    // then: the malformed entries are ignored and only the valid entry is materialised
    const entries: unknown[] = [
      null,
      undefined,
      'not-an-entry',
      42,
      entry({ id: 30, bee_name: 'survivor' })
    ];

    const result = materialiseRelatedBees(db, entries);

    expect(result.size).toBe(1);
    expect(result.get(30)).toBeGreaterThan(0);
    expect(oneRow('SELECT bee_name FROM bee_release WHERE id = ?', receiverId(result, 30))).toEqual(
      {
        bee_name: 'survivor'
      }
    );
  });

  it('when an entry lifecycle status is not candidate, should throw before writing any row', () => {
    // given: a related bee release declared stable
    // when: materialiseRelatedBees runs
    // then: the candidate-only gate throws and no row is inserted
    expect(() =>
      materialiseRelatedBees(db, [
        entry({ id: 9, bee_name: 'stable-bee', lifecycle_status: 'stable' })
      ])
    ).toThrow(BundleImportToStableForbiddenError);
    expect(countRows('bee_release')).toBe(0);
  });
});

describe('(integration) inserted release and manifest rows', () => {
  it('when only id and bee_name are supplied, should insert a candidate release with documented defaults', () => {
    // given: a minimal related bee entry with no manifest
    // when: materialiseRelatedBees runs
    // then: the release row carries defaults for version, nullable columns and boolean flags
    const result = materialiseRelatedBees(db, [entry({ id: 10, bee_name: 'fresh-bee' })]);
    const newId = receiverId(result, 10);

    expect(newId).toBeGreaterThan(0);
    const row = oneRow('SELECT * FROM bee_release WHERE id = ?', newId);
    expect(row).toMatchObject({
      bee_name: 'fresh-bee',
      version: '0.0.0',
      source: 'user',
      archived_by: 'user',
      user_intent_raw: null,
      description: null,
      parent_version: null,
      changelog: null,
      shareable: 1,
      desktop_visible: 1
    });
    expect(typeof row?.['archived_at']).toBe('string');
    expect(String(row?.['archived_at']).length).toBeGreaterThan(0);
    expect(countRows('bee_manifest', 'release_id = ?', newId)).toBe(0);
  });

  it('when explicit fields and a manifest are supplied, should persist them verbatim', () => {
    // given: a related bee with explicit release columns and a manifest object
    // when: materialiseRelatedBees runs
    // then: every provided value lands on the release and manifest rows
    const result = materialiseRelatedBees(db, [
      entry(
        {
          id: 11,
          bee_name: 'rich-bee',
          version: '2.3.4',
          user_intent_raw: 'intent',
          description: 'desc',
          parent_version: '2.3.3',
          changelog: 'notes',
          shareable: false,
          desktop_visible: false,
          lifecycle_status: 'candidate'
        },
        {
          schema_version: 'peaks.bee/2',
          description: 'manifest desc',
          segments_json: ['scan'],
          entrypoint_preamble: 'preamble',
          promotion: 'auto',
          min_cycles: 2,
          requires_human: 0,
          requires_smoke: 0,
          retire_on_misses: 4
        }
      )
    ]);
    const newId = receiverId(result, 11);

    expect(newId).toBeGreaterThan(0);
    expect(oneRow('SELECT * FROM bee_release WHERE id = ?', newId)).toMatchObject({
      bee_name: 'rich-bee',
      version: '2.3.4',
      user_intent_raw: 'intent',
      description: 'desc',
      parent_version: '2.3.3',
      changelog: 'notes',
      shareable: 0,
      desktop_visible: 0
    });
    expect(oneRow('SELECT * FROM bee_manifest WHERE release_id = ?', newId)).toMatchObject({
      schema_version: 'peaks.bee/2',
      description: 'manifest desc',
      segments_json: '["scan"]',
      entrypoint_preamble: 'preamble',
      promotion: 'auto',
      min_cycles: 2,
      requires_human: 0,
      requires_smoke: 0,
      retire_on_misses: 4
    });
  });

  it('when a receiver bee already has the same name, should keep its id and leave its data untouched', () => {
    // given: an existing receiver bee and a source entry sharing its bee_name with conflicting fields
    // when: the second entry is materialised
    // then: the map redirects to the existing id and neither the release nor the manifest is overwritten
    const first = materialiseRelatedBees(db, [
      entry({
        id: 1,
        bee_name: 'collision-bee',
        version: '1.0.0',
        description: 'receiver-original'
      })
    ]);
    const existingId = receiverId(first, 1);

    const second = materialiseRelatedBees(db, [
      entry(
        {
          id: 2,
          bee_name: 'collision-bee',
          version: '9.9.9',
          description: 'intruder',
          shareable: false,
          desktop_visible: false
        },
        { description: 'should not be inserted' }
      )
    ]);

    expect(second.get(2)).toBe(existingId);
    expect(countRows('bee_release', 'bee_name = ?', 'collision-bee')).toBe(1);
    expect(oneRow('SELECT * FROM bee_release WHERE id = ?', existingId)).toMatchObject({
      version: '1.0.0',
      description: 'receiver-original',
      shareable: 1,
      desktop_visible: 1
    });
    expect(countRows('bee_manifest', 'release_id = ?', existingId)).toBe(0);
  });

  it('when multiple valid entries are supplied, should map each source id to its new row', () => {
    // given: a numeric string id, a numeric zero bee_name and a named entry
    // when: materialiseRelatedBees runs over all three
    // then: each source id maps to a distinct receiver id and row
    const result = materialiseRelatedBees(db, [
      entry({ id: '3', bee_name: 'numeric-id-bee' }),
      entry({ id: 4, bee_name: 0 }),
      entry({ id: 5, bee_name: 'five' })
    ]);

    expect([...result.keys()]).toEqual([3, 4, 5]);
    expect(new Set(result.values()).size).toBe(3);
    expect(oneRow('SELECT bee_name FROM bee_release WHERE id = ?', receiverId(result, 3))).toEqual({
      bee_name: 'numeric-id-bee'
    });
    expect(oneRow('SELECT bee_name FROM bee_release WHERE id = ?', receiverId(result, 4))).toEqual({
      bee_name: '0'
    });
    expect(oneRow('SELECT bee_name FROM bee_release WHERE id = ?', receiverId(result, 5))).toEqual({
      bee_name: 'five'
    });
  });
});

describe('(render) source-to-receiver id map', () => {
  it('when entries materialise, should return a Map with positive integer receiver ids', () => {
    // given: one related bee entry with a non-candidate lifecycle value coerced to candidate
    // when: materialiseRelatedBees runs
    // then: the Map keys the source id and the value is the inserted integer row id
    const result = materialiseRelatedBees(db, [
      entry({ id: 12, bee_name: 'coerced-lifecycle-bee', lifecycle_status: 99 })
    ]);

    expect(Object.prototype.toString.call(result)).toBe('[object Map]');
    expect([...result.keys()]).toEqual([12]);
    const newId = receiverId(result, 12);
    expect(Number.isInteger(newId)).toBe(true);
    expect(newId).toBeGreaterThan(0);
    expect(oneRow('SELECT id FROM bee_release WHERE id = ?', newId)?.id).toBe(newId);
  });
});

describe('(a11y) readable candidate-only refusal', () => {
  it('when a stable source is refused, should name the received status and the candidate target', () => {
    // given: a related bee with lifecycle_status retired
    // when: materialiseRelatedBees throws
    // then: the error message names retired and the only allowed target
    try {
      materialiseRelatedBees(db, [
        entry({ id: 13, bee_name: 'retired-bee', lifecycle_status: 'retired' })
      ]);
      expect.unreachable('expected materialiseRelatedBees to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(BundleImportToStableForbiddenError);
      expect((error as Error).message).toContain("cannot land as 'retired'");
      expect((error as Error).message).toContain("only allowed target is 'candidate'");
    }
  });
});
