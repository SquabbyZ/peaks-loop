// tests/unit/cli/commands/sediment-pool-commands.test.ts
// `peaks skill sediment` pool verbs: validation, manifest writes, `--from`
// copy guards, gate outcomes and index rebuilds against temp pool homes.
// Dimensions covered: behavior, render, integration, a11y.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/sediment-pool-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

import {
  addBee,
  addSegment,
  cloneBee,
  listPool,
  promote,
  rebuildIndex,
  refineBee,
  retire
} from '../../../../src/cli/commands/sediment-pool-commands.js';
import { parseFlags } from '../../../../src/cli/commands/sediment-argv-flags.js';
import type { SedimentContext } from '../../../../src/cli/commands/sediment-command-shared.js';
import type { BeeManifest } from '../../../../src/services/sediment/types.js';

const canSymlink = ((): boolean => {
  const probe = mkdtempSync(join(tmpdir(), 'peaks-sediment-pool-symlink-'));
  try {
    writeFileSync(join(probe, 'target.txt'), 'x', 'utf8');
    symlinkSync(join(probe, 'target.txt'), join(probe, 'link.txt'), 'file');
    return true;
  } catch {
    return false;
  } finally {
    rmSync(probe, { recursive: true, force: true });
  }
})();

let ws: TmpWorkspace;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-sediment-pool-');
});

afterEach(() => {
  cleanupTmpWorkspace();
});

function ctx(home: string, argv: string[]): SedimentContext {
  const { positional, flags } = parseFlags(argv);
  return { home, positional, flags };
}

function beeDir(home: string, name: string): string {
  return join(home, '.peaks', 'skills', 'bees', name);
}

function manifestPath(home: string, name: string): string {
  return join(beeDir(home, name), 'manifest.json');
}

function readManifest(home: string, name: string): BeeManifest {
  return JSON.parse(readFileSync(manifestPath(home, name), 'utf8')) as BeeManifest;
}

function baseManifest(name: string, overrides: Partial<BeeManifest> = {}): BeeManifest {
  return {
    schemaVersion: 'peaks.bee/1',
    name,
    source: 'user',
    promotion_status: 'candidate',
    description: 'base description',
    segments: [],
    entrypoint: { preamble: `## ${name}`, refs: [] },
    promotion: { minCycles: 1, requiresHumanApproval: true, requiresSmokeTest: true },
    createdBy: 'llm',
    lastTouchedAt: new Date().toISOString(),
    ...overrides
  };
}

function writeManifest(home: string, name: string, manifest: BeeManifest): void {
  const dir = beeDir(home, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
}

function addBody(home: string, dirName: string, files: Record<string, string>): string {
  const dir = join(home, dirName);
  mkdirSync(dir, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    const file = join(dir, rel);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, content, 'utf8');
  }
  return dir;
}

describe('(behavior) add-segment and add-bee validation and manifests', () => {
  it('when add-segment has no name, should return MISSING_ARG', () => {
    // given: an argv with the verb but no segment name
    // when: addSegment runs
    // then: it returns the missing-name error envelope
    expect(addSegment(ctx(ws.path, ['add-segment']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: name'
    });
  });

  it('when add-segment has a name, should write SKILL.md and rebuild the index', () => {
    // given: a named segment with a description and one without --describe
    // when: addSegment runs for both
    // then: both SKILL.md files are written and the pool lists the segments
    expect(addSegment(ctx(ws.path, ['add-segment', 'seg-a', '--describe', 'my seg']))).toEqual({
      ok: true
    });
    const file = join(ws.path, '.peaks', 'skills', 'segments', 'seg-a', 'SKILL.md');
    expect(readFileSync(file, 'utf8')).toBe('---\nname: seg-a\ndescription: my seg\n---\n');
    expect(addSegment(ctx(ws.path, ['add-segment', 'seg-b']))).toEqual({ ok: true });
    expect(readFileSync(file.replace('seg-a', 'seg-b'), 'utf8')).toBe(
      '---\nname: seg-b\ndescription: \n---\n'
    );
    const listed = listPool(ctx(ws.path, ['list']));
    expect(listed.ok).toBe(true);
    const entries = listed.data as Array<{ name: string; kind: string }>;
    expect(entries).toContainEqual(expect.objectContaining({ name: 'seg-a', kind: 'segment' }));
    expect(entries).toContainEqual(expect.objectContaining({ name: 'seg-b', kind: 'segment' }));
  });

  it('when add-segment targets the .system segment, should refuse with SYSTEM_PATH_FORBIDDEN', () => {
    // given: the reserved .system segment name
    // when: addSegment runs
    // then: the system-path guard throws
    expect(() => addSegment(ctx(ws.path, ['add-segment', '.system']))).toThrow(
      /SYSTEM_PATH_FORBIDDEN/
    );
  });

  it('when add-bee has no name, should return MISSING_ARG', () => {
    // given: an argv with the verb but no bee name
    // when: addBee runs
    // then: it returns the missing-name error envelope
    expect(addBee(ctx(ws.path, ['add-bee']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: name'
    });
  });

  it('when add-bee has segments and a description, should write a candidate manifest', () => {
    // given: a valid bee name, two segments and a description
    // when: addBee runs
    // then: the manifest is candidate/user with the segments and the pool lists it
    const result = addBee(
      ctx(ws.path, [
        'add-bee',
        'bee-alpha',
        '--segment',
        's1',
        '--segment',
        's2',
        '--description',
        'does things'
      ])
    );
    expect(result).toEqual({ ok: true });
    const manifest = readManifest(ws.path, 'bee-alpha');
    expect(manifest).toMatchObject({
      schemaVersion: 'peaks.bee/1',
      name: 'bee-alpha',
      source: 'user',
      promotion_status: 'candidate',
      description: 'does things',
      createdBy: 'llm'
    });
    expect(manifest.segments.map((s) => s.name)).toEqual(['s1', 's2']);
    expect(manifest.entrypoint.preamble).toBe('## bee-alpha');
    const entries = listPool(ctx(ws.path, ['list'])).data as Array<{
      name: string;
      segments?: string[];
    }>;
    expect(entries).toContainEqual(
      expect.objectContaining({ name: 'bee-alpha', segments: ['s1', 's2'] })
    );
  });

  it('when add-bee manifest inputs are invalid, should fail schema validation', () => {
    // given: one bee with no description and one with an invalid name prefix
    // when: addBee runs for each
    // then: both throw validation errors and no bee directory is created
    expect(() => addBee(ctx(ws.path, ['add-bee', 'bee-nodesc', '--segment', 's1']))).toThrow();
    expect(() => addBee(ctx(ws.path, ['add-bee', 'badname', '--description', 'd']))).toThrow();
    expect(existsSync(beeDir(ws.path, 'bee-nodesc'))).toBe(false);
    expect(existsSync(beeDir(ws.path, 'badname'))).toBe(false);
  });
});

describe('(integration) --from body copy guards and pool index verbs', () => {
  it('when --from points at a missing directory, should return FROM_NOT_FOUND', () => {
    // given: a --from path that does not exist
    // when: addBee runs
    // then: the failure names FROM_NOT_FOUND with the path
    const missing = join(ws.path, 'no-such-body');
    expect(
      addBee(ctx(ws.path, ['add-bee', 'bee-miss', '--description', 'd', '--from', missing]))
    ).toEqual({ ok: false, error: `FROM_NOT_FOUND: ${missing}` });
  });

  it('when --from copies a body, should keep nested manifests and replace the top one', () => {
    // given: a body with SKILL.md, a nested manifest and a decoy top manifest
    // when: addBee runs with --from
    // then: body files copy, nested manifest survives and the pool manifest wins
    const body = addBody(ws.path, 'body-src', {
      'SKILL.md': '# body\n',
      'manifest.json': JSON.stringify({ name: 'source-decoy' }),
      'references/manifest.json': JSON.stringify({ name: 'nested-body' })
    });
    const result = addBee(
      ctx(ws.path, ['add-bee', 'bee-copy', '--description', 'copied', '--from', body])
    );
    expect(result).toEqual({ ok: true });
    expect(readFileSync(join(beeDir(ws.path, 'bee-copy'), 'SKILL.md'), 'utf8')).toBe('# body\n');
    expect(
      readFileSync(join(beeDir(ws.path, 'bee-copy'), 'references', 'manifest.json'), 'utf8')
    ).toBe(JSON.stringify({ name: 'nested-body' }));
    expect(readManifest(ws.path, 'bee-copy').name).toBe('bee-copy');
  });

  it.skipIf(!canSymlink)(
    'when --from is itself a symlink, should refuse with FROM_CONTAINS_SYMLINK dot',
    () => {
      // given: a --from path that is a symlink
      // when: addBee runs
      // then: the copy is refused with the root symlink message and no bee is created
      const target = join(ws.path, 'symlink-target.txt');
      writeFileSync(target, 'x', 'utf8');
      const link = join(ws.path, 'symlink-from');
      symlinkSync(target, link, 'file');
      expect(
        addBee(ctx(ws.path, ['add-bee', 'bee-link', '--description', 'd', '--from', link]))
      ).toEqual({ ok: false, error: 'FROM_CONTAINS_SYMLINK: .' });
      expect(existsSync(beeDir(ws.path, 'bee-link'))).toBe(false);
    }
  );

  it.skipIf(!canSymlink)(
    'when --from contains a nested symlink, should name the relative symlink path',
    () => {
      // given: a body directory holding a symlink under its references dir
      // when: addBee runs with --from
      // then: the copy refuses with FROM_CONTAINS_SYMLINK naming the relative path
      const body = addBody(ws.path, 'body-link', { 'SKILL.md': '# body\n' });
      const outside = join(ws.path, 'outside.md');
      writeFileSync(outside, 'outside\n', 'utf8');
      mkdirSync(join(body, 'references'), { recursive: true });
      symlinkSync(outside, join(body, 'references', 'link.md'), 'file');
      expect(
        addBee(ctx(ws.path, ['add-bee', 'bee-nested', '--description', 'd', '--from', body]))
      ).toEqual({ ok: false, error: 'FROM_CONTAINS_SYMLINK: references/link.md' });
      expect(existsSync(beeDir(ws.path, 'bee-nested'))).toBe(false);
    }
  );

  it('when rebuild-index runs on an empty pool, should return the rebuilt index', () => {
    // given: a pool home with no entries yet
    // when: listPool and rebuildIndex run
    // then: list is empty, the index is returned and index.json is written
    expect(listPool(ctx(ws.path, ['list']))).toEqual({ ok: true, data: [] });
    const result = rebuildIndex(ctx(ws.path, ['rebuild-index']));
    expect(result).toMatchObject({ ok: true, data: { schemaVersion: 'peaks.pool/1' } });
    expect(existsSync(join(ws.path, '.peaks', 'skills', 'index.json'))).toBe(true);
  });
});

describe('(render) refine, clone, promote and retire envelopes', () => {
  it('when refine-bee lacks a name, patch or from, should return the matching MISSING_ARG errors', () => {
    // given: refine-bee with no name, no patch/from and an unknown bee name
    // when: refineBee runs for each
    // then: each returns its specific MISSING_ARG or BEE_NOT_FOUND error
    expect(refineBee(ctx(ws.path, ['refine-bee']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: refine-bee requires <name>'
    });
    expect(refineBee(ctx(ws.path, ['refine-bee', 'bee-x']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: refine-bee requires --patch or --from'
    });
    expect(refineBee(ctx(ws.path, ['refine-bee', 'bee-missing', '--patch', 'x']))).toEqual({
      ok: false,
      error: 'BEE_NOT_FOUND'
    });
  });

  it('when refine-bee gets a patch, should append the tagged note to the description', () => {
    // given: an existing bee and a --patch value
    // when: refineBee runs
    // then: the description receives a newline-separated refine note and stays candidate
    addBee(ctx(ws.path, ['add-bee', 'bee-p', '--description', 'base']));
    expect(refineBee(ctx(ws.path, ['refine-bee', 'bee-p', '--patch', 'add note']))).toEqual({
      ok: true
    });
    const manifest = readManifest(ws.path, 'bee-p');
    expect(manifest.description).toMatch(/^base\n\[refine [0-9T:.\-Z]+\] add note$/);
    expect(manifest.promotion_status).toBe('candidate');
  });

  it('when refine-bee patches a bee with an empty description, should omit the leading newline', () => {
    // given: a raw manifest whose description is empty
    // when: refineBee runs with --patch
    // then: the new note starts at the beginning without a newline
    writeManifest(ws.path, 'bee-empty', baseManifest('bee-empty', { description: '' }));
    expect(refineBee(ctx(ws.path, ['refine-bee', 'bee-empty', '--patch', 'note']))).toEqual({
      ok: true
    });
    const manifest = readManifest(ws.path, 'bee-empty');
    expect(manifest.description).toMatch(/^\[refine [0-9T:.\-Z]+\] note$/);
  });

  it('when refine-bee only receives --from, should copy body files without touching the manifest', () => {
    // given: an existing bee and a replacement body directory
    // when: refineBee runs with --from only
    // then: the body SKILL.md is replaced and the description is unchanged
    addBee(ctx(ws.path, ['add-bee', 'bee-f', '--description', 'keep me']));
    writeFileSync(join(beeDir(ws.path, 'bee-f'), 'SKILL.md'), 'old body\n', 'utf8');
    const body = addBody(ws.path, 'body-new', { 'SKILL.md': 'new body\n' });
    expect(refineBee(ctx(ws.path, ['refine-bee', 'bee-f', '--from', body]))).toEqual({
      ok: true
    });
    expect(readFileSync(join(beeDir(ws.path, 'bee-f'), 'SKILL.md'), 'utf8')).toBe('new body\n');
    expect(readManifest(ws.path, 'bee-f').description).toBe('keep me');
  });

  it('when refine-bee receives both --from and --patch, should apply both changes', () => {
    // given: an existing bee plus a body and patch flag
    // when: refineBee runs
    // then: the body is copied and the description is patched
    addBee(ctx(ws.path, ['add-bee', 'bee-both', '--description', 'base']));
    const body = addBody(ws.path, 'body-both', { 'SKILL.md': 'both body\n' });
    expect(
      refineBee(ctx(ws.path, ['refine-bee', 'bee-both', '--from', body, '--patch', 'p']))
    ).toEqual({ ok: true });
    expect(readFileSync(join(beeDir(ws.path, 'bee-both'), 'SKILL.md'), 'utf8')).toBe('both body\n');
    expect(readManifest(ws.path, 'bee-both').description).toContain('] p');
  });

  it('when clone-bee lacks a name, --as or a source, should refuse', () => {
    // given: clone-bee without name, without --as and for an unknown source
    // when: cloneBee runs for each
    // then: each returns its specific MISSING_ARG or BEE_NOT_FOUND error
    expect(cloneBee(ctx(ws.path, ['clone-bee']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: clone-bee requires <name>'
    });
    expect(cloneBee(ctx(ws.path, ['clone-bee', 'bee-x', '--as']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: clone-bee requires --as <new-name>'
    });
    expect(cloneBee(ctx(ws.path, ['clone-bee', 'bee-missing', '--as', 'bee-new']))).toEqual({
      ok: false,
      error: 'BEE_NOT_FOUND'
    });
  });

  it('when clone-bee copies a stable bee, should reset the clone to candidate', () => {
    // given: a source bee that first fails the gate and then passes it
    // when: promote runs before and after run-state and cloneBee runs with --as
    // then: the gate rejects minCycles, promote succeeds and the clone is candidate
    addBee(ctx(ws.path, ['add-bee', 'bee-src', '--description', 'source']));
    expect(promote(ctx(ws.path, ['promote', 'bee-src']))).toEqual({
      ok: false,
      error: 'PROMOTION_GATE_FAILED: minCycles'
    });
    writeFileSync(
      join(beeDir(ws.path, 'bee-src'), 'run-state.json'),
      JSON.stringify({ cycles: 1, lastOutcome: 'success' }),
      'utf8'
    );
    expect(promote(ctx(ws.path, ['promote', 'bee-src']))).toEqual({ ok: true });
    expect(cloneBee(ctx(ws.path, ['clone-bee', 'bee-src', '--as', 'bee-clone']))).toEqual({
      ok: true
    });
    const clone = readManifest(ws.path, 'bee-clone');
    expect(clone).toMatchObject({ name: 'bee-clone', promotion_status: 'candidate' });
    expect(readManifest(ws.path, 'bee-src').promotion_status).toBe('stable');
  });

  it('when promote lacks a name, targets a missing bee or a system bee, should refuse', () => {
    // given: missing name, unknown bee and a system-sourced bee
    // when: promote runs for each
    // then: each returns its specific refusal or not-found error
    writeManifest(
      ws.path,
      'bee-sys',
      baseManifest('bee-sys', {
        source: 'system',
        promotion_status: 'system-stable',
        name: 'bee-sys'
      })
    );
    expect(promote(ctx(ws.path, ['promote']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: promote requires <name>'
    });
    expect(promote(ctx(ws.path, ['promote', 'bee-nope']))).toEqual({
      ok: false,
      error: 'BEE_NOT_FOUND'
    });
    expect(promote(ctx(ws.path, ['promote', 'bee-sys']))).toEqual({
      ok: false,
      error: 'PROMOTION_SYSTEM_REFUSED'
    });
  });

  it('when retire targets a missing or system bee, should refuse', () => {
    // given: no name, an unknown bee and a system bee
    // when: retire runs for each
    // then: each returns its specific refusal or not-found error
    writeManifest(
      ws.path,
      'bee-sys-retire',
      baseManifest('bee-sys-retire', {
        source: 'system',
        promotion_status: 'system-stable'
      })
    );
    expect(retire(ctx(ws.path, ['retire']))).toEqual({
      ok: false,
      error: 'MISSING_ARG: retire requires <name>'
    });
    expect(retire(ctx(ws.path, ['retire', 'bee-nope']))).toEqual({
      ok: false,
      error: 'BEE_NOT_FOUND'
    });
    expect(retire(ctx(ws.path, ['retire', 'bee-sys-retire']))).toEqual({
      ok: false,
      error: 'RETIRE_SYSTEM_REFUSED'
    });
  });

  it('when retire receives a reason, should mark retired and append the note', () => {
    // given: a candidate bee and a retire reason
    // when: retire runs
    // then: the manifest is retired with a retire note in the description
    addBee(ctx(ws.path, ['add-bee', 'bee-ret', '--description', 'base']));
    expect(retire(ctx(ws.path, ['retire', 'bee-ret', '--reason', 'done']))).toEqual({
      ok: true
    });
    const manifest = readManifest(ws.path, 'bee-ret');
    expect(manifest.promotion_status).toBe('retired');
    expect(manifest.description).toMatch(/^base\n\[retire [0-9T:.\-Z]+\] done$/);
  });

  it('when retire has no reason, should mark retired without changing the description', () => {
    // given: a candidate bee and no --reason flag
    // when: retire runs
    // then: the manifest is retired and the description is preserved
    addBee(ctx(ws.path, ['add-bee', 'bee-ret2', '--description', 'unchanged']));
    expect(retire(ctx(ws.path, ['retire', 'bee-ret2']))).toEqual({ ok: true });
    const manifest = readManifest(ws.path, 'bee-ret2');
    expect(manifest.promotion_status).toBe('retired');
    expect(manifest.description).toBe('unchanged');
  });
});

describe('(a11y) validation error strings', () => {
  it('when refine-bee --from points at a missing directory, should report FROM_NOT_FOUND', () => {
    // given: an existing bee and a nonexistent --from path
    // when: refineBee runs
    // then: the error names FROM_NOT_FOUND with the supplied path
    addBee(ctx(ws.path, ['add-bee', 'bee-ref', '--description', 'base']));
    const missing = join(ws.path, 'missing-body');
    expect(refineBee(ctx(ws.path, ['refine-bee', 'bee-ref', '--from', missing]))).toEqual({
      ok: false,
      error: `FROM_NOT_FOUND: ${missing}`
    });
  });
});
