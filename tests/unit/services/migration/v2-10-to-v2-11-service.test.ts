// tests/unit/services/migration/v2-10-to-v2-11-service.test.ts
//
// v2.10 → v2.11 migration: session enumeration, classification, banner
// application, idempotence, dry-run and error collection. Dimensions
// covered: render, behavior, integration; a11y omitted — the service emits
// no human-facing text of its own and the CLI envelope is tested elsewhere.

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  applyV2ToV11Migration,
  dryRunV2ToV11Migration,
  enumerateTechDocs,
  planV2ToV11Migration
} from '../../../../src/services/migration/v2-10-to-v2-11-service.js';
import {
  DEPRECATION_BANNER,
  type MigrationEntry,
  type MigrationPlan
} from '../../../../src/services/migration/v2-10-to-v2-11-types.js';

declareDimensions(
  'tests/unit/services/migration/v2-10-to-v2-11-service.test.ts',
  ['render', 'behavior', 'integration'],
  [{ dim: 'a11y', reason: 'no human-facing text or exit code in this service' }]
);

const roots: string[] = [];
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-migrate-v211-'));
  roots.push(root);
});

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function write(relativePath: string, content: string): string {
  const full = join(root, relativePath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, 'utf8');
  return full;
}

function sha256(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

const SID_A = '2024-01-01-session-aaa';
const SID_B = '2024-02-02-session-bbb';
const SID_C = '2024-03-03-session-ccc';
const SID_D = '2024-04-04-session-ddd';

function techDocPath(sid: string): string {
  return join('.peaks', sid, 'rd', 'tech-doc.md');
}

describe('(behavior) enumeration and classification', () => {
  it('when .peaks does not exist, should return an empty tech-doc list', () => {
    // given: a fresh project root with no .peaks directory
    // when: tech docs are enumerated
    // then: the result is empty rather than an error
    expect(enumerateTechDocs(root)).toEqual([]);
  });

  it('when session folders are mixed with skip and non-session dirs, should list only tech docs', () => {
    // given: four session-like dirs plus skip dirs, hidden dirs and non-session dirs
    // when: tech docs are enumerated
    // then: only matching session dirs containing rd/tech-doc.md are returned
    write(techDocPath(SID_A), '## Architecture\nA\n');
    write(techDocPath(SID_B), '## API\nB\n');
    write(join('.peaks', SID_C, 'prd', 'handoff.md'), 'no tech doc here');
    write(techDocPath(SID_D), '## Dependencies\nD\n');
    write(techDocPath(join('memory', SID_A)), '## Architecture\nskipped');
    write(techDocPath('.hidden'), '## Architecture\nskipped');
    write(techDocPath('notes'), '## Architecture\nskipped');
    const found = enumerateTechDocs(root);
    expect(found.map((entry) => entry.sessionId).sort()).toEqual([SID_A, SID_B, SID_D].sort());
    for (const entry of found) {
      expect(entry.filePath).toBe(join(root, '.peaks', entry.sessionId, 'rd', 'tech-doc.md'));
    }
  });

  it('when a body has no frontmatter and a tech marker, should plan will-deprecate', () => {
    // given: a tech doc starting with ## Architecture and no frontmatter
    // when: the migration plan is built
    // then: the entry is will-deprecate with distinct from/to hashes
    const body = '# Legacy doc\n\n## Architecture\ndetails\n';
    const filePath = write(techDocPath(SID_A), body);
    const plan = planV2ToV11Migration(root);
    expect(plan.projectRoot).toBe(root);
    expect(plan.willDeprecateCount).toBe(1);
    expect(plan.alreadyDeprecatedCount).toBe(0);
    expect(plan.notTechDocCount).toBe(0);
    const entry = plan.entries[0];
    expect(entry).toMatchObject({
      sessionId: SID_A,
      filePath,
      reason: 'will-deprecate',
      skippedBytes: 0
    });
    expect(entry?.fromHash).toBe(sha256(body));
    expect(entry?.toHash).toBe(sha256(DEPRECATION_BANNER + body));
    expect(entry?.fromHash).not.toBe(entry?.toHash);
  });

  it('when a body already starts with the banner, should classify already-deprecated', () => {
    // given: a tech doc that already carries the deprecation banner
    // when: the migration plan is built
    // then: the entry is already-deprecated with equal hashes
    const body = DEPRECATION_BANNER + '## API\nold\n';
    write(techDocPath(SID_B), body);
    const plan = planV2ToV11Migration(root);
    expect(plan.alreadyDeprecatedCount).toBe(1);
    expect(plan.willDeprecateCount).toBe(0);
    const entry = plan.entries[0];
    expect(entry?.reason).toBe('already-deprecated');
    expect(entry?.fromHash).toBe(sha256(body));
    expect(entry?.toHash).toBe(entry?.fromHash);
    expect(entry?.skippedBytes).toBe(0);
  });

  it('when existing frontmatter or no tech marker is present, should skip as not-a-tech-doc', () => {
    // given: one doc with a --- line in the first ten lines and one prose doc
    // when: the migration plan is built
    // then: both are not-a-tech-doc with unchanged hashes
    const frontmatterBody = '---\nname: notes\n---\n## Architecture\n';
    const proseBody = '# Notes\nno markers here\n';
    write(techDocPath(SID_C), frontmatterBody);
    write(techDocPath(SID_D), proseBody);
    const plan = planV2ToV11Migration(root);
    expect(plan.notTechDocCount).toBe(2);
    expect(plan.entries.map((e) => e.reason)).toEqual(['not-a-tech-doc', 'not-a-tech-doc']);
    for (const entry of plan.entries) {
      expect(entry.fromHash).toBe(entry.toHash);
    }
  });

  it('when any of the four tech markers appears, should classify the doc as tech', () => {
    // given: four sessions each with one distinct marker and no frontmatter
    // when: the migration plan is built
    // then: all four entries are will-deprecate
    const markers = ['## Architecture', '## Component', '## API', '## Dependencies'];
    markers.forEach((marker, index) => {
      write(techDocPath(`2024-05-0${index + 1}-session-marker`), `intro\n${marker}\n`);
    });
    const plan = planV2ToV11Migration(root);
    expect(plan.willDeprecateCount).toBe(4);
    expect(plan.entries.every((e) => e.reason === 'will-deprecate')).toBe(true);
  });

  it('when a --- line appears after the first ten lines, should still plan will-deprecate', () => {
    // given: a tech doc whose only --- line sits on line eleven
    // when: the migration plan is built
    // then: frontmatter detection ignores it and the doc is deprecated
    const body = 'filler\n'.repeat(10) + '---\n## Architecture\n';
    write(techDocPath(SID_A), body);
    const plan = planV2ToV11Migration(root);
    expect(plan.entries[0]?.reason).toBe('will-deprecate');
    expect(plan.willDeprecateCount).toBe(1);
  });
});

describe('(integration) banner application', () => {
  it('when the plan is applied, should prepend the banner and be idempotent', () => {
    // given: one tech doc, one prose doc and one already-bannered doc
    // when: the plan is applied twice with a re-plan in between
    // then: only the tech doc changes once and a second apply writes nothing
    const body = '## Component\nbody\n';
    const techPath = write(techDocPath(SID_A), body);
    const prosePath = write(techDocPath(SID_B), '# notes\nplain\n');
    const oldPath = write(techDocPath(SID_C), DEPRECATION_BANNER + '## API\nold\n');
    const plan = planV2ToV11Migration(root);
    const result = applyV2ToV11Migration(plan);
    expect(result.applied).toBe(true);
    expect(result.writtenCount).toBe(1);
    expect(result.errors).toEqual([]);
    expect(result.plan).toBe(plan);
    expect(readFileSync(techPath, 'utf8')).toBe(DEPRECATION_BANNER + body);
    expect(readFileSync(prosePath, 'utf8')).toBe('# notes\nplain\n');
    expect(readFileSync(oldPath, 'utf8')).toBe(DEPRECATION_BANNER + '## API\nold\n');
    const secondPlan = planV2ToV11Migration(root);
    expect(secondPlan.willDeprecateCount).toBe(0);
    expect(secondPlan.alreadyDeprecatedCount).toBe(2);
    const secondResult = applyV2ToV11Migration(secondPlan);
    expect(secondResult.writtenCount).toBe(0);
    expect(readFileSync(techPath, 'utf8')).toBe(DEPRECATION_BANNER + body);
  });

  it('when an entry file cannot be read, should collect errors and keep writing others', () => {
    // given: a hand-built plan with a missing file, a directory and a skipped entry
    // when: the migration is applied
    // then: two errors are recorded while the skipped entry is ignored
    const missingPath = join(root, 'missing.md');
    const directoryPath = join(root, 'directory-entry');
    mkdirSync(directoryPath, { recursive: true });
    const skippedPath = write(techDocPath(SID_D), '## API\nkeep\n');
    const makeEntry = (filePath: string, reason: MigrationEntry['reason']): MigrationEntry => ({
      sessionId: SID_A,
      filePath,
      fromHash: 'from',
      toHash: 'to',
      reason,
      skippedBytes: 0
    });
    const plan: MigrationPlan = {
      projectRoot: root,
      entries: [
        makeEntry(missingPath, 'will-deprecate'),
        makeEntry(directoryPath, 'will-deprecate'),
        makeEntry(skippedPath, 'not-a-tech-doc')
      ],
      willDeprecateCount: 2,
      alreadyDeprecatedCount: 0,
      notTechDocCount: 1
    };
    const result = applyV2ToV11Migration(plan);
    expect(result.writtenCount).toBe(0);
    expect(result.errors).toHaveLength(2);
    expect(result.errors.map((e) => e.path)).toEqual([missingPath, directoryPath]);
    for (const error of result.errors) {
      expect(error.message.length).toBeGreaterThan(0);
    }
    expect(readFileSync(skippedPath, 'utf8')).toBe('## API\nkeep\n');
  });
});

describe('(render) plan and dry-run envelopes', () => {
  it('when a dry run runs, should return the plan without touching files', () => {
    // given: one tech doc that would be deprecated
    // when: the dry run is executed
    // then: the envelope reports no writes and the file is untouched
    const body = '## Architecture\nunchanged\n';
    const techPath = write(techDocPath(SID_A), body);
    const before = dryRunV2ToV11Migration(root);
    expect(before.applied).toBe(false);
    expect(before.writtenCount).toBe(0);
    expect(before.errors).toEqual([]);
    expect(before.plan).toEqual(planV2ToV11Migration(root));
    expect(before.plan.willDeprecateCount).toBe(1);
    expect(readFileSync(techPath, 'utf8')).toBe(body);
  });

  it('when no sessions exist, should return zeroed plan counts', () => {
    // given: an empty project root
    // when: the migration plan is built
    // then: entries and all three counters are empty or zero
    const plan = planV2ToV11Migration(root);
    expect(plan.entries).toEqual([]);
    expect(plan.willDeprecateCount).toBe(0);
    expect(plan.alreadyDeprecatedCount).toBe(0);
    expect(plan.notTechDocCount).toBe(0);
  });
});
