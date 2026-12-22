// tests/unit/services/perf/perf-baseline-service.test.ts
//
// Perf baseline scaffolding: session-less refusal shape, dry-run planning,
// apply-time directory/file creation, idempotency when the baseline already
// exists, template content and project-root resolution fallback.
//
// Dimensions: behavior, integration (real temp project roots and files),
// render (plannedWrites/result shape and template content), a11y (the
// human-readable template guidance).

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  executePerfBaselineInit,
  resolveProjectRootFromCwd
} from '../../../../src/services/perf/perf-baseline-service.js';
import { setCurrentSessionBinding } from '../../../../src/services/session/session-manager.js';

declareDimensions('tests/unit/services/perf/perf-baseline-service.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-perf-baseline-'));
  roots.push(root);
  return root;
}

function bindSession(root: string, sessionId: string): void {
  setCurrentSessionBinding(root, sessionId);
}

function rdDirOf(root: string, sessionId = 'sid-1'): string {
  return join(root, '.peaks', '_runtime', sessionId, 'rd');
}

function baselinePathOf(root: string, sessionId = 'sid-1'): string {
  return join(rdDirOf(root, sessionId), 'perf-baseline.md');
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('(behavior) executePerfBaselineInit without a session binding', () => {
  it('when no session binding exists, should return an empty dry-run plan', async () => {
    // given: a fresh project root with no session binding
    // when: perf baseline initialization runs with defaults
    // then: there is no session id, no target path and nothing written
    const root = makeRoot();
    const result = await executePerfBaselineInit({ projectRoot: root });
    expect(result).toEqual({
      apply: false,
      projectRoot: root,
      sessionId: null,
      perfBaselinePath: null,
      plannedWrites: [],
      alreadyInitialized: false,
      existingFiles: [],
      writtenFiles: [],
      createdDirectories: []
    });
    expect(result.reason).toBeUndefined();
  });

  it('when a reason is supplied without a session, should echo the reason', async () => {
    // given: a fresh project root and an explicit reason
    // when: perf baseline initialization runs
    // then: the result carries the reason and still plans nothing
    const root = makeRoot();
    const result = await executePerfBaselineInit({
      projectRoot: root,
      reason: 'rd retry after re-measurement'
    });
    expect(result.reason).toBe('rd retry after re-measurement');
    expect(result.sessionId).toBeNull();
    expect(result.plannedWrites).toEqual([]);
  });

  it('when apply is requested without a session, should still write nothing', async () => {
    // given: a project root with no bound session
    // when: initialization runs with apply true
    // then: no runtime directory or baseline file is created
    const root = makeRoot();
    const result = await executePerfBaselineInit({ projectRoot: root, apply: true });
    expect(result.writtenFiles).toEqual([]);
    expect(result.createdDirectories).toEqual([]);
    expect(existsSync(join(root, '.peaks', '_runtime', 'rd'))).toBe(false);
  });
});

describe('(behavior) executePerfBaselineInit planning and idempotency', () => {
  it('when a session is bound and apply is omitted, should plan without writing', async () => {
    // given: a project root bound to session sid-1
    // when: initialization runs without apply
    // then: two planned writes are returned and neither path exists on disk
    const root = makeRoot();
    bindSession(root, 'sid-1');
    const result = await executePerfBaselineInit({ projectRoot: root });
    expect(result.apply).toBe(false);
    expect(result.sessionId).toBe('sid-1');
    expect(result.perfBaselinePath).toBe(baselinePathOf(root));
    expect(result.plannedWrites).toHaveLength(2);
    expect(result.plannedWrites[0]?.kind).toBe('directory');
    expect(result.plannedWrites[1]?.kind).toBe('file');
    expect(result.writtenFiles).toEqual([]);
    expect(result.createdDirectories).toEqual([]);
    expect(result.alreadyInitialized).toBe(false);
    expect(existsSync(rdDirOf(root))).toBe(false);
    expect(existsSync(baselinePathOf(root))).toBe(false);
  });

  it('when apply is true on a fresh session, should create the directory and write the file', async () => {
    // given: a bound session whose rd directory does not exist yet
    // when: initialization runs with apply true
    // then: both directory creation and file write are reported and exist on disk
    const root = makeRoot();
    bindSession(root, 'sid-1');
    const result = await executePerfBaselineInit({ projectRoot: root, apply: true });
    expect(result.createdDirectories).toEqual([rdDirOf(root)]);
    expect(result.writtenFiles).toEqual([baselinePathOf(root)]);
    expect(existsSync(rdDirOf(root))).toBe(true);
    expect(readFileSync(baselinePathOf(root), 'utf8')).toBe(result.plannedWrites[1]?.content ?? '');
    expect(result.alreadyInitialized).toBe(false);
  });

  it('when the rd directory already exists, should not report it as created', async () => {
    // given: a bound session whose rd directory already exists
    // when: initialization runs with apply true
    // then: only the file is written and createdDirectories stays empty
    const root = makeRoot();
    bindSession(root, 'sid-1');
    mkdirSync(rdDirOf(root), { recursive: true });
    const result = await executePerfBaselineInit({ projectRoot: root, apply: true });
    expect(result.createdDirectories).toEqual([]);
    expect(result.writtenFiles).toEqual([baselinePathOf(root)]);
    expect(existsSync(baselinePathOf(root))).toBe(true);
  });

  it('when the baseline file already exists, should preserve hand-edited content', async () => {
    // given: an existing baseline file with custom content
    // when: initialization runs with apply true and a reason
    // then: the file is untouched and the plan is marked already initialized
    const root = makeRoot();
    bindSession(root, 'sid-1');
    mkdirSync(rdDirOf(root), { recursive: true });
    writeFileSync(baselinePathOf(root), 'hand edited content\n', 'utf8');
    const result = await executePerfBaselineInit({
      projectRoot: root,
      apply: true,
      reason: 'keep existing measurement'
    });
    expect(result.alreadyInitialized).toBe(true);
    expect(result.existingFiles).toEqual([baselinePathOf(root)]);
    expect(result.plannedWrites).toEqual([]);
    expect(result.writtenFiles).toEqual([]);
    expect(result.createdDirectories).toEqual([]);
    expect(result.reason).toBe('keep existing measurement');
    expect(readFileSync(baselinePathOf(root), 'utf8')).toBe('hand edited content\n');
  });
});

describe('(render) plan and template output shape', () => {
  it('when a bound session is planned, should expose byte-counted directory and file writes', async () => {
    // given: a bound project root
    // when: initialization plans the scaffold without applying
    // then: the directory entry is empty and the file entry carries template bytes
    const root = makeRoot();
    bindSession(root, 'sid-1');
    const result = await executePerfBaselineInit({ projectRoot: root });
    const template = result.plannedWrites[1]?.content ?? '';
    expect(result.plannedWrites[0]).toEqual({
      path: rdDirOf(root),
      kind: 'directory',
      bytes: 0,
      content: ''
    });
    expect(result.plannedWrites[1]?.path).toBe(baselinePathOf(root));
    expect(result.plannedWrites[1]?.bytes).toBe(Buffer.byteLength(template, 'utf8'));
    expect(result.plannedWrites[1]?.bytes).toBeGreaterThan(0);
  });

  it('when the template is written, should include every documented section', async () => {
    // given: a bound session
    // when: the baseline is applied and read back
    // then: all guidance headings and the results table are present
    const root = makeRoot();
    bindSession(root, 'sid-1');
    const result = await executePerfBaselineInit({ projectRoot: root, apply: true });
    const content = readFileSync(result.writtenFiles[0] ?? '', 'utf8');
    for (const heading of [
      '# Performance baseline',
      '## Why this exists',
      '## What to capture',
      '## How to fill this in',
      '## Results',
      '## Notes',
      '## Handoff'
    ]) {
      expect(content).toContain(heading);
    }
    expect(content).toContain('| Path / route | Workload | Tool | Metric | Baseline | Threshold |');
    expect(content.endsWith('\n')).toBe(true);
  });
});

describe('(integration) filesystem and project-root resolution', () => {
  it('when apply is true, should persist the file under the runtime session rd directory', async () => {
    // given: a project root bound to session sid-1
    // when: the baseline is applied
    // then: the written path uses the canonical runtime session layout
    const root = makeRoot();
    bindSession(root, 'sid-1');
    const result = await executePerfBaselineInit({ projectRoot: root, apply: true });
    const posixPath = (result.writtenFiles[0] ?? '').replace(/\\/g, '/');
    expect(posixPath).toContain('/.peaks/_runtime/sid-1/rd/perf-baseline.md');
    expect(existsSync(baselinePathOf(root))).toBe(true);
  });

  it('when resolveProjectRootFromCwd is called under a git root, should return that root', () => {
    // given: a temp root carrying a .git directory and a nested working folder
    // when: the project root is resolved from the nested folder
    // then: the git root is returned
    const root = makeRoot();
    mkdirSync(join(root, '.git'));
    const nested = join(root, 'packages', 'app');
    mkdirSync(nested, { recursive: true });
    expect(resolveProjectRootFromCwd(nested)).toBe(root);
  });

  it('when resolveProjectRootFromCwd finds no marker, should fall back to the given cwd', () => {
    // given: a temp root with no project markers, treated as the home boundary
    // when: the project root is resolved from a nested working folder
    // then: the fallback returns the nested folder itself
    const root = makeRoot();
    const nested = join(root, 'workspace');
    mkdirSync(nested, { recursive: true });
    const previousHome = process.env.HOME;
    let resolved: string;
    try {
      process.env.HOME = root;
      resolved = resolveProjectRootFromCwd(nested);
    } finally {
      if (previousHome === undefined) delete process.env.HOME;
      else process.env.HOME = previousHome;
    }
    expect(resolved).toBe(nested);
  });
});

describe('(a11y) human-readable template guidance', () => {
  it('when the template is rendered, should explain how to fill the table in plain language', async () => {
    // given: a bound session
    // when: the baseline file is applied
    // then: the guidance names the fallback threshold text and the re-measure advice
    const root = makeRoot();
    bindSession(root, 'sid-1');
    const result = await executePerfBaselineInit({ projectRoot: root, apply: true });
    const content = readFileSync(result.writtenFiles[0] ?? '', 'utf8');
    expect(content).toContain('TBD (ask PM)');
    expect(content).toContain('do NOT loosen the threshold to make it pass');
    expect(content).toContain('N/A — no perf surface');
  });
});
