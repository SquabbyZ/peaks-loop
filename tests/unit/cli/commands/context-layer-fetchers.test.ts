// tests/unit/cli/commands/context-layer-fetchers.test.ts
//
// `fetchContextLayer` / `isContextLayer`: the four context layers (L0 full
// read, L1 first paragraph, L2 index, L3 fuzzy memory search) against temp
// project roots. Includes unreadable SKILL.md entries (directory collisions),
// dot/non-directory skill entries, and missing/malformed memory indexes.
//
// Dimensions covered: behavior, integration, render.
// Omitted a11y: pure data fetcher; warnings are envelope strings, no
// human-facing rendering in this module.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

import {
  fetchContextLayer,
  isContextLayer,
  type LayerPayload
} from '../../../../src/cli/commands/context-layer-fetchers.js';

declareDimensions(
  'tests/unit/cli/commands/context-layer-fetchers.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'pure data fetcher; warnings are envelope strings, no rendered UI' }]
);

const roots: string[] = [];

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-context-layer-'));
  roots.push(root);
  return root;
}

function writeSkill(root: string, name: string, body: string): void {
  const dir = join(root, 'skills', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), body, 'utf8');
}

function writeMemoryIndex(root: string, raw: string): void {
  const dir = join(root, '.peaks', 'memory');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.json'), raw, 'utf8');
}

function paths(payload: LayerPayload): string[] {
  return payload.files.map((file) => file.path).sort();
}

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('(behavior) isContextLayer and layer dispatch', () => {
  it('when given a valid layer id, should accept only L0 through L3', () => {
    // given: the four canonical layer ids plus several rejects
    // when: isContextLayer judges each value
    // then: only the exact uppercase ids are type-guarded as true
    expect(['L0', 'L1', 'L2', 'L3'].every((value) => isContextLayer(value))).toBe(true);
    expect(isContextLayer('L4')).toBe(false);
    expect(isContextLayer('l0')).toBe(false);
    expect(isContextLayer('')).toBe(false);
    expect(isContextLayer('L01')).toBe(false);
  });

  it('when L0 is requested, should concatenate every SKILL.md body in full', async () => {
    // given: two readable skills in a temp project
    // when: fetchContextLayer runs for L0
    // then: both bodies and headings appear in the payload
    const root = makeProject();
    writeSkill(root, 'alpha', '# Alpha\n\nalpha body\n');
    writeSkill(root, 'beta', '# Beta\n\nbeta body\n');
    const payload = await fetchContextLayer('L0', root, '');
    expect(payload.layer).toBe('L0');
    expect(paths(payload)).toEqual(['skills/alpha/SKILL.md', 'skills/beta/SKILL.md']);
    expect(payload.content).toContain('## skills/alpha/SKILL.md');
    expect(payload.content).toContain('alpha body');
    expect(payload.content).toContain('beta body');
    expect(payload.warnings).toEqual([]);
    expect(payload.byteSize).toBe(payload.files.reduce((sum, file) => sum + file.bytes, 0));
  });

  it('when L1 is requested, should keep only the first blank-line paragraph per skill', async () => {
    // given: one skill with a CRLF paragraph break and one without a blank line
    // when: fetchContextLayer runs for L1
    // then: the first paragraph of each skill is emitted and the second is dropped
    const root = makeProject();
    writeSkill(root, 'paged', 'first line\r\nsecond line\r\n\r\nlater paragraph\r\n');
    writeSkill(root, 'single', 'only paragraph');
    const payload = await fetchContextLayer('L1', root, '');
    expect(payload.layer).toBe('L1');
    expect(payload.content).toContain('first line\r\nsecond line');
    expect(payload.content).not.toContain('later paragraph');
    expect(payload.content).toContain('only paragraph');
    const paged = payload.files.find((f) => f.path === 'skills/paged/SKILL.md');
    expect(paged?.bytes).toBe('first line\r\nsecond line'.length);
    const single = payload.files.find((f) => f.path === 'skills/single/SKILL.md');
    expect(single?.bytes).toBe('only paragraph'.length);
    expect(payload.byteSize).toBe((paged?.bytes ?? 0) + (single?.bytes ?? 0));
  });

  it('when L2 is requested, should list skill paths without bodies', async () => {
    // given: two readable skills
    // when: fetchContextLayer runs for L2
    // then: each path is a bullet with zero body bytes
    const root = makeProject();
    writeSkill(root, 'alpha', 'alpha body');
    writeSkill(root, 'beta', 'beta body');
    const payload = await fetchContextLayer('L2', root, '');
    expect(payload.layer).toBe('L2');
    expect(paths(payload)).toEqual(['skills/alpha/SKILL.md', 'skills/beta/SKILL.md']);
    expect(payload.files.every((file) => file.bytes === 0)).toBe(true);
    expect(payload.content).toContain('- skills/alpha/SKILL.md');
    expect(payload.content).not.toContain('alpha body');
    expect(payload.byteSize).toBe(payload.content.length);
    expect(payload.warnings).toEqual([]);
  });

  it('when L3 is requested with a blank query, should warn instead of searching', async () => {
    // given: a project with no memory index and a whitespace query
    // when: fetchContextLayer runs for L3
    // then: an empty-query warning is returned and no files are read
    const root = makeProject();
    const payload = await fetchContextLayer('L3', root, '   ');
    expect(payload.layer).toBe('L3');
    expect(payload.files).toEqual([]);
    expect(payload.content).toBe('');
    expect(payload.byteSize).toBe(0);
    expect(payload.warnings).toEqual([
      'empty query; L3 requires a --query string for fuzzy search'
    ]);
  });

  it('when L3 is requested with a query, should return memory index hits', async () => {
    // given: a memory index entry whose description exceeds the 120-char echo cap
    // when: fetchContextLayer runs for L3 with the matching query
    // then: the hit path is listed with score and a 120-char description slice
    const root = makeProject();
    const longDescription = `${'terminal discovery '.repeat(10)}`;
    writeMemoryIndex(
      root,
      JSON.stringify({
        version: 1,
        updatedAt: '2026-12-22T00:00:00.000Z',
        hot: {
          project: [
            {
              name: 'terminal-discovery',
              kind: 'project',
              description: longDescription,
              sourcePath: '.peaks/memory/terminal.md',
              sourceArtifact: null,
              updatedAt: '2026-12-22T00:00:00.000Z'
            }
          ]
        },
        cold: []
      })
    );
    const payload = await fetchContextLayer('L3', root, 'terminal');
    expect(payload.layer).toBe('L3');
    expect(payload.warnings).toEqual([]);
    expect(payload.files).toEqual([
      { path: '.peaks/memory/terminal.md', bytes: longDescription.length }
    ]);
    const line = payload.content.split('\n')[0] ?? '';
    expect(line).toContain('[1.00] .peaks/memory/terminal.md: ');
    expect(line).toContain(longDescription.slice(0, 120));
    expect(line).not.toContain(longDescription.slice(0, 121));
    expect(payload.byteSize).toBe(payload.content.length);
  });

  it('when the memory index is missing, should surface an L3 search warning', async () => {
    // given: a project root with no .peaks/memory/index.json
    // when: fetchContextLayer runs for L3 with a non-empty query
    // then: the INDEX_MISSING failure rides warnings and the payload is empty
    const root = makeProject();
    const payload = await fetchContextLayer('L3', root, 'anything');
    expect(payload.layer).toBe('L3');
    expect(payload.files).toEqual([]);
    expect(payload.content).toBe('');
    expect(payload.byteSize).toBe(0);
    expect(payload.warnings).toHaveLength(1);
    expect(payload.warnings[0]).toContain('L3 search failed:');
    expect(payload.warnings[0]).toContain('INDEX_MISSING');
  });

  it('when the memory index holds malformed JSON, should surface an L3 search warning', async () => {
    // given: a malformed .peaks/memory/index.json
    // when: fetchContextLayer runs for L3 with a non-empty query
    // then: INDEX_INVALID is reported in warnings instead of throwing
    const root = makeProject();
    writeMemoryIndex(root, '{not json');
    const payload = await fetchContextLayer('L3', root, 'anything');
    expect(payload.warnings).toHaveLength(1);
    expect(payload.warnings[0]).toContain('INDEX_INVALID');
  });
});

describe('(integration) skills directory walking and read failures', () => {
  it('when the skills directory is absent, should return empty payloads for L0 to L2', async () => {
    // given: an empty project root
    // when: each filesystem layer is fetched
    // then: L0/L1 have no files and L2 has an empty index
    const root = makeProject();
    const l0 = await fetchContextLayer('L0', root, '');
    const l1 = await fetchContextLayer('L1', root, '');
    const l2 = await fetchContextLayer('L2', root, '');
    expect(l0.files).toEqual([]);
    expect(l0.content).toBe('');
    expect(l1.files).toEqual([]);
    expect(l2.files).toEqual([]);
    expect(l2.content).toBe('\n');
  });

  it('when the skills directory holds hidden, non-directory and empty entries, should skip them', async () => {
    // given: a skills dir with a hidden dir, a plain file and a dir without SKILL.md
    // when: L0 is fetched
    // then: only the entry carrying SKILL.md is listed
    const root = makeProject();
    writeSkill(root, 'real', 'real body');
    mkdirSync(join(root, 'skills', '.hidden'), { recursive: true });
    writeFileSync(join(root, 'skills', '.hidden', 'SKILL.md'), 'hidden body', 'utf8');
    writeFileSync(join(root, 'skills', 'notes.txt'), 'not a dir', 'utf8');
    mkdirSync(join(root, 'skills', 'empty-dir'), { recursive: true });
    const payload = await fetchContextLayer('L0', root, '');
    expect(paths(payload)).toEqual(['skills/real/SKILL.md']);
    expect(payload.content).not.toContain('hidden body');
  });

  it('when a SKILL.md cannot be read, should warn for L0 and L1 and skip its bytes', async () => {
    // given: a skill dir whose SKILL.md is a directory (readFileSync throws)
    // when: L0 and L1 are fetched
    // then: both warn failed-to-read and omit the broken file
    const root = makeProject();
    writeSkill(root, 'good', 'good body\n\nsecond');
    mkdirSync(join(root, 'skills', 'broken', 'SKILL.md'), { recursive: true });
    const l0 = await fetchContextLayer('L0', root, '');
    expect(paths(l0)).toEqual(['skills/good/SKILL.md']);
    expect(l0.warnings).toContain('failed to read skills/broken/SKILL.md');
    const l1 = await fetchContextLayer('L1', root, '');
    expect(paths(l1)).toEqual(['skills/good/SKILL.md']);
    expect(l1.warnings).toContain('failed to read skills/broken/SKILL.md');
  });
});

describe('(render) payload metadata and bounds', () => {
  it('when each layer is fetched, should report its layer id and description', async () => {
    // given: an empty project root
    // when: all four layers are fetched
    // then: each payload names its own layer and non-empty description
    const root = makeProject();
    const payloads = [
      await fetchContextLayer('L0', root, ''),
      await fetchContextLayer('L1', root, ''),
      await fetchContextLayer('L2', root, ''),
      await fetchContextLayer('L3', root, '')
    ];
    expect(payloads.map((p) => p.layer)).toEqual(['L0', 'L1', 'L2', 'L3']);
    expect(payloads.every((p) => p.description.length > 0)).toBe(true);
    expect(payloads[2]?.description).toContain('index');
    expect(payloads[3]?.description).toContain('empty query');
  });
});
