// tests/unit/hooks/session-start-concurrency-block.test.ts
//
// SessionStart concurrency-block upsert by `peaks session primer`:
//   1. Target resolution follows the CLAUDE.md / @AGENTS.md pointer contract.
//   2. Marker-bounded upsert is idempotent and never rewrites bytes outside
//      the markers; stale wording is replaced in place.
//   3. The same hooks consent gates the write; non-consenting projects are
//      untouched and no instruction file is created.
//   4. Malformed markers and fs errors are fail-soft warnings on exit 0.
//
// Dimensions covered: behavior, render, integration, a11y.

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import { runPrimerAction } from '~/src/cli/commands/primer-command';
import { HOOKS_DECISION_REL_PATH } from '~/src/cli/commands/workspace/helpers';
import { applyHookInstall } from '~/src/services/skills/hooks-settings-service';
import {
  CONCURRENCY_BLOCK_END,
  CONCURRENCY_BLOCK_START,
  renderConcurrencyBlock
} from '~/src/services/standards/concurrency-block';
import { CLAUDE_MD_POINTER_LINE } from '~/src/services/standards/standards-pointer';

declareDimensions('tests/unit/hooks/session-start-concurrency-block.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  warnings: string[];
  data: {
    sessionId: string;
    rotationOccurred: boolean;
    hooksReconcile: { action: string };
    concurrencyBlock: { action: string; file?: string; warning?: string };
  };
};

const roots: string[] = [];

function makeProject(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'peaks-concurrency-block-')));
  roots.push(root);
  return root;
}

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

const markerPath = (root: string): string => join(root, HOOKS_DECISION_REL_PATH);

function writeMarker(root: string, decision: 'installed' | 'skipped'): void {
  mkdirSync(dirname(markerPath(root)), { recursive: true });
  writeFileSync(
    markerPath(root),
    `${JSON.stringify(
      {
        version: 1,
        decision,
        decidedAt: '2026-01-01T00:00:00.000Z',
        scope: 'project'
      },
      null,
      2
    )}\n`,
    'utf8'
  );
}

function writeFile(root: string, name: string, content: string): string {
  const path = join(root, name);
  writeFileSync(path, content, 'utf8');
  return path;
}

async function runPrimerJson(root: string): Promise<Envelope> {
  const { io, captured } = makeCapturedIo();
  const result = await runPrimerAction({ project: root, json: true }, io);
  expect(result.exitCode).toBe(0);
  return JSON.parse(captured.text()) as Envelope;
}

describe('Scenario: integration — target resolution follows the pointer contract', () => {
  it('when CLAUDE.md points at AGENTS.md, should append the block to AGENTS.md only', async () => {
    // given: an installed project with an @AGENTS.md pointer and user content in both files
    // when: the session-start primer runs
    // then: the block lands in AGENTS.md, CLAUDE.md is byte-identical, and a rerun is current
    const root = makeProject();
    writeMarker(root, 'installed');
    const claude = writeFile(root, 'CLAUDE.md', `# Project\n\n${CLAUDE_MD_POINTER_LINE}\n`);
    const agents = writeFile(root, 'AGENTS.md', '# Project Instructions\n\nuser rule\n');
    const claudeBefore = readFileSync(claude);
    const envelope = await runPrimerJson(root);
    expect(envelope.data.concurrencyBlock).toEqual({ action: 'added', file: 'AGENTS.md' });
    expect(readFileSync(claude).equals(claudeBefore)).toBe(true);
    const after = readFileSync(agents, 'utf8');
    expect(after.startsWith('# Project Instructions\n\nuser rule\n\n')).toBe(true);
    expect(after).toContain(renderConcurrencyBlock());
    const mtimeBefore = statSync(agents).mtimeMs;
    const rerun = await runPrimerJson(root);
    expect(rerun.data.concurrencyBlock).toEqual({ action: 'current', file: 'AGENTS.md' });
    expect(readFileSync(agents).equals(Buffer.from(after))).toBe(true);
    expect(statSync(agents).mtimeMs).toBe(mtimeBefore);
  });

  it('when only CLAUDE.md exists, should append the block to CLAUDE.md', async () => {
    // given: an installed project whose only instruction file is CLAUDE.md
    // when: the session-start primer runs
    // then: CLAUDE.md carries the block and no AGENTS.md is created
    const root = makeProject();
    writeMarker(root, 'installed');
    const claude = writeFile(root, 'CLAUDE.md', '# Project\n\nuser rule\n');
    const envelope = await runPrimerJson(root);
    expect(envelope.data.concurrencyBlock).toEqual({ action: 'added', file: 'CLAUDE.md' });
    expect(readFileSync(claude, 'utf8')).toContain(renderConcurrencyBlock());
    expect(() => readFileSync(join(root, 'AGENTS.md'))).toThrow();
  });

  it('when both files exist without the pointer, should append the block to CLAUDE.md', async () => {
    // given: an installed project with both files and no @AGENTS.md pointer
    // when: the session-start primer runs
    // then: the block goes to CLAUDE.md and AGENTS.md stays untouched
    const root = makeProject();
    writeMarker(root, 'installed');
    const claude = writeFile(root, 'CLAUDE.md', '# Project\n\nuser rule\n');
    const agents = writeFile(root, 'AGENTS.md', '# Agents\n\nother rule\n');
    const agentsBefore = readFileSync(agents);
    const envelope = await runPrimerJson(root);
    expect(envelope.data.concurrencyBlock).toEqual({ action: 'added', file: 'CLAUDE.md' });
    expect(readFileSync(claude, 'utf8')).toContain(renderConcurrencyBlock());
    expect(readFileSync(agents).equals(agentsBefore)).toBe(true);
  });

  it('when only AGENTS.md exists, should append the block to AGENTS.md', async () => {
    // given: an installed project whose only instruction file is AGENTS.md
    // when: the session-start primer runs
    // then: AGENTS.md carries the block
    const root = makeProject();
    writeMarker(root, 'installed');
    const agents = writeFile(root, 'AGENTS.md', '# Agents\n');
    const envelope = await runPrimerJson(root);
    expect(envelope.data.concurrencyBlock).toEqual({ action: 'added', file: 'AGENTS.md' });
    expect(readFileSync(agents, 'utf8')).toContain(renderConcurrencyBlock());
  });

  it('when no instruction file exists, should skip and create nothing', async () => {
    // given: an installed project with neither CLAUDE.md nor AGENTS.md
    // when: the session-start primer runs
    // then: the outcome is skipped and no instruction file appears
    const root = makeProject();
    writeMarker(root, 'installed');
    const envelope = await runPrimerJson(root);
    expect(envelope.data.concurrencyBlock).toEqual({ action: 'skipped' });
    expect(() => readFileSync(join(root, 'CLAUDE.md'))).toThrow();
    expect(() => readFileSync(join(root, 'AGENTS.md'))).toThrow();
  });
});

describe('Scenario: behavior — consent gate and marker-bounded upsert', () => {
  it('when the project consented via existing peaks hooks, should append the block', async () => {
    // given: no decision marker but peaks-managed hooks already installed
    // when: the session-start primer runs
    // then: consent is recognised from the hooks and the block is added
    const root = makeProject();
    applyHookInstall('project', root, { ide: 'claude-code' });
    const agents = writeFile(root, 'AGENTS.md', '# Agents\n');
    const envelope = await runPrimerJson(root);
    expect(envelope.data.concurrencyBlock).toEqual({ action: 'added', file: 'AGENTS.md' });
    expect(readFileSync(agents, 'utf8')).toContain(renderConcurrencyBlock());
  });

  it('when the marker says skipped, should leave instruction files untouched', async () => {
    // given: a skipped marker and an existing AGENTS.md
    // when: the session-start primer runs
    // then: the outcome is skipped and the file is byte-identical
    const root = makeProject();
    writeMarker(root, 'skipped');
    const agents = writeFile(root, 'AGENTS.md', '# Agents\n');
    const before = readFileSync(agents);
    const envelope = await runPrimerJson(root);
    expect(envelope.data.concurrencyBlock).toEqual({ action: 'skipped' });
    expect(readFileSync(agents).equals(before)).toBe(true);
  });

  it('when there is no marker and no peaks hook, should leave instruction files untouched', async () => {
    // given: a first-time project with an AGENTS.md and no consent signal
    // when: the session-start primer runs
    // then: the outcome is skipped and the file is byte-identical
    const root = makeProject();
    const agents = writeFile(root, 'AGENTS.md', '# Agents\n');
    const before = readFileSync(agents);
    const envelope = await runPrimerJson(root);
    expect(envelope.data.concurrencyBlock).toEqual({ action: 'skipped' });
    expect(readFileSync(agents).equals(before)).toBe(true);
  });

  it('when a stale block sits between the markers, should replace only the markers region', async () => {
    // given: an AGENTS.md with stale block text flanked by user content on both sides
    // when: the session-start primer runs
    // then: only the marker-bounded block changes and the surrounding bytes survive
    const root = makeProject();
    writeMarker(root, 'installed');
    const stale = [
      'before text',
      '',
      CONCURRENCY_BLOCK_START,
      '## old wording',
      CONCURRENCY_BLOCK_END,
      '',
      'after text',
      ''
    ].join('\n');
    const agents = writeFile(root, 'AGENTS.md', stale);
    const envelope = await runPrimerJson(root);
    expect(envelope.data.concurrencyBlock).toEqual({ action: 'updated', file: 'AGENTS.md' });
    expect(readFileSync(agents, 'utf8')).toBe(
      `before text\n\n${renderConcurrencyBlock()}\n\nafter text\n`
    );
  });

  it('when the canonical block is already present, should report current without writing', async () => {
    // given: an AGENTS.md already carrying the canonical marker-bounded block
    // when: the session-start primer runs
    // then: the block matches, so the outcome is current and the bytes are unchanged
    const root = makeProject();
    writeMarker(root, 'installed');
    const agents = writeFile(root, 'AGENTS.md', renderConcurrencyBlock());
    const before = readFileSync(agents);
    const envelope = await runPrimerJson(root);
    expect(envelope.data.concurrencyBlock).toEqual({ action: 'current', file: 'AGENTS.md' });
    expect(readFileSync(agents).equals(before)).toBe(true);
  });
});

describe('Scenario: a11y — malformed markers and fs errors stay fail-soft', () => {
  it('when only the start marker is present, should warn and exit 0 without writing', async () => {
    // given: an AGENTS.md carrying a lone start marker
    // when: the session-start primer runs
    // then: the outcome is an error with a warning, the file is unchanged and exit is 0
    const root = makeProject();
    writeMarker(root, 'installed');
    const agents = writeFile(root, 'AGENTS.md', `# Agents\n\n${CONCURRENCY_BLOCK_START}\n`);
    const before = readFileSync(agents);
    const envelope = await runPrimerJson(root);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.concurrencyBlock.action).toBe('error');
    expect(envelope.data.concurrencyBlock.warning).toContain('malformed');
    expect(envelope.warnings).toContain(envelope.data.concurrencyBlock.warning);
    expect(readFileSync(agents).equals(before)).toBe(true);
    expect(typeof envelope.data.sessionId).toBe('string');
    expect(envelope.data.rotationOccurred).toBe(false);
  });

  it('when markers are duplicated, should warn and exit 0 without writing', async () => {
    // given: an AGENTS.md carrying the block twice
    // when: the session-start primer runs
    // then: the outcome is an error and the file keeps its original bytes
    const root = makeProject();
    writeMarker(root, 'installed');
    const duplicated = `${renderConcurrencyBlock()}\n\n${renderConcurrencyBlock()}\n`;
    const agents = writeFile(root, 'AGENTS.md', duplicated);
    const envelope = await runPrimerJson(root);
    expect(envelope.data.concurrencyBlock.action).toBe('error');
    expect(envelope.data.concurrencyBlock.warning).toContain('malformed');
    expect(readFileSync(agents, 'utf8')).toBe(duplicated);
  });

  it('when the end marker precedes the start marker, should warn and exit 0 without writing', async () => {
    // given: an AGENTS.md with the end marker before the start marker
    // when: the session-start primer runs
    // then: the outcome is an error and the file is unchanged
    const root = makeProject();
    writeMarker(root, 'installed');
    const reversed = `# Agents\n\n${CONCURRENCY_BLOCK_END}\n${CONCURRENCY_BLOCK_START}\n`;
    const agents = writeFile(root, 'AGENTS.md', reversed);
    const envelope = await runPrimerJson(root);
    expect(envelope.data.concurrencyBlock.action).toBe('error');
    expect(envelope.data.concurrencyBlock.warning).toContain('precedes');
    expect(readFileSync(agents, 'utf8')).toBe(reversed);
  });

  it('when the instruction file escapes the project root, should warn and exit 0', async () => {
    // given: a CLAUDE.md symlinked to a file outside the project root
    // when: the session-start primer runs
    // then: the write-target guard fails soft with a warning and the outside file is unchanged
    const root = makeProject();
    writeMarker(root, 'installed');
    const outsideDir = makeProject();
    const outside = writeFile(outsideDir, 'CLAUDE.md', '# Outside\n');
    symlinkSync(outside, join(root, 'CLAUDE.md'));
    const envelope = await runPrimerJson(root);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.concurrencyBlock.action).toBe('error');
    expect(envelope.data.concurrencyBlock.warning).toContain('concurrency block upsert failed');
    expect(readFileSync(outside, 'utf8')).toBe('# Outside\n');
  });
});

describe('Scenario: render — envelope and compact non-JSON line', () => {
  it('when the block is added without --json, should print the compact concurrency line', async () => {
    // given: an installed project with an AGENTS.md and no prior block
    // when: the session-start primer runs without --json
    // then: the data carries concurrencyBlock and stdout prints the compact line
    const root = makeProject();
    writeMarker(root, 'installed');
    writeFile(root, 'AGENTS.md', '# Agents\n');
    const { io, captured } = makeCapturedIo();
    const result = await runPrimerAction({ project: root }, io);
    expect(result.exitCode).toBe(0);
    const text = captured.text();
    expect(text).toContain('"concurrencyBlock"');
    expect(text).toContain('concurrency block added to AGENTS.md');
    expect(captured.stderr).toEqual([]);
  });

  it('when the block is already current without --json, should omit the compact line', async () => {
    // given: an installed project that already carries the canonical block
    // when: the session-start primer runs without --json
    // then: no concurrency compact line is printed
    const root = makeProject();
    writeMarker(root, 'installed');
    writeFile(root, 'AGENTS.md', renderConcurrencyBlock());
    const { io, captured } = makeCapturedIo();
    const result = await runPrimerAction({ project: root }, io);
    expect(result.exitCode).toBe(0);
    expect(captured.text()).not.toContain('concurrency block');
  });
});
