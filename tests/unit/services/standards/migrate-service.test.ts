// tests/unit/services/standards/migrate-service.test.ts
//
// Coverage for the standards migration service: legacy heartbeat block
// detection (opener, closer, fallback markers), rewrite boundary handling,
// dry-run vs apply, AGENTS.md/CLAUDE.md resolution and missing-file results.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  NEW_TEMPLATE_TEXT,
  detectLegacyBlock,
  migrateStandards,
  rewriteLegacyBlock
} from '../../../../src/services/standards/migrate-service.js';

declareDimensions('tests/unit/services/standards/migrate-service.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeProject(): string {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'peaks-migrate-standards-')));
  roots.push(root);
  return root;
}

function writeAt(root: string, rel: string, content: string): string {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
  return abs;
}

const OPENER = 'Peaks-Loop 心跳检测 (heartbeat check)';
const CLOSER = 'External reference: https://github.com/affaan-m/everything-claude-code';
const FALLBACK_MARKER = 'Do NOT skip step 3-5. The CLI heartbeat:touch command';

function legacyAgents(): string {
  return [
    '# Project',
    'Intro line.',
    '<!-- legacy heartbeat block',
    OPENER,
    'step one',
    CLOSER,
    '-->',
    'tail line'
  ].join('\n');
}

describe('Scenario: behavior — detectLegacyBlock boundaries', () => {
  it('when the opener follows an html comment, should start at the comment line and end after the closer', () => {
    // given: a legacy block wrapped in a multi-line html comment
    // when: detectLegacyBlock runs
    // then: it reports found and spans from the comment line through the closer line
    const content = legacyAgents();

    const detection = detectLegacyBlock(content);

    expect(detection.found).toBe(true);
    expect(detection.start).toBe(content.indexOf('<!--'));
    expect(content.slice(detection.start, detection.end)).toContain(OPENER);
    expect(content.slice(detection.start, detection.end)).not.toContain('-->');
    expect(content.slice(detection.end)).toContain('-->');
  });

  it('when the closer ends the file without a newline, should end at content length', () => {
    // given: a block whose closer line is the last line with no trailing newline
    // when: detectLegacyBlock runs
    // then: end equals the content length
    const content = `${OPENER}\n${CLOSER}`;

    const detection = detectLegacyBlock(content);

    expect(detection.found).toBe(true);
    expect(detection.start).toBe(0);
    expect(detection.end).toBe(content.length);
  });

  it('when a comment precedes the opener by more than 200 chars, should start at the opener line', () => {
    // given: a distant html comment far above the opener
    // when: detectLegacyBlock runs
    // then: start is the opener line start rather than the old comment
    const content = `${'<!--'}${'x'.repeat(300)}\n${OPENER}\nrest`;

    const detection = detectLegacyBlock(content);

    expect(detection.found).toBe(true);
    expect(detection.start).toBe(content.indexOf(OPENER));
    expect(detection.end).toBe(content.length);
  });

  it('when the opener has no comment and is not the first line, should start at its own line', () => {
    // given: an opener on line two with no html comment anywhere
    // when: detectLegacyBlock runs
    // then: start points at the opener line and the missing closer/marker ends at content length
    const content = `first line\n${OPENER}\nsecond line`;

    const detection = detectLegacyBlock(content);

    expect(detection.found).toBe(true);
    expect(detection.start).toBe(content.indexOf(OPENER));
    expect(detection.end).toBe(content.length);
  });

  it('when the closer is missing but the fallback marker is present, should end after the marker line', () => {
    // given: a block with the fallback marker line and trailing content
    // when: detectLegacyBlock runs
    // then: detection ends at the newline following the marker line
    const content = `${OPENER}\n${FALLBACK_MARKER}\nmore content`;

    const detection = detectLegacyBlock(content);

    expect(detection.found).toBe(true);
    expect(detection.start).toBe(0);
    expect(content.slice(detection.start, detection.end)).toContain(FALLBACK_MARKER);
    expect(content.slice(detection.end)).toBe('\nmore content');
  });

  it('when the fallback marker ends the file without a newline, should end at content length', () => {
    // given: a block ending with the fallback marker line and no trailing newline
    // when: detectLegacyBlock runs
    // then: detection ends at content length
    const content = `${OPENER}\n${FALLBACK_MARKER}`;

    const detection = detectLegacyBlock(content);

    expect(detection.found).toBe(true);
    expect(detection.end).toBe(content.length);
  });

  it('when the opener is present but neither closer nor marker exists, should span to EOF', () => {
    // given: an opener with only ordinary trailing lines
    // when: detectLegacyBlock runs
    // then: the detection ends at content length and rewrite drops the rest
    const content = `${OPENER}\nordinary trailing line`;

    const detection = detectLegacyBlock(content);
    const { rewritten, replaced } = rewriteLegacyBlock(content);

    expect(detection.found).toBe(true);
    expect(detection.end).toBe(content.length);
    expect(replaced).toBe(true);
    expect(rewritten).toBe(NEW_TEMPLATE_TEXT);
  });

  it('when the opener is stripped but a forbidden legacy string survives, should fall back to line start', () => {
    // given: content without opener containing the presence:clear marker on its own line
    // when: detectLegacyBlock runs
    // then: it finds the block starting at that line and running to EOF
    const content = `header\npresence:clear\ntail`;
    const start = content.indexOf('presence:clear');

    const detection = detectLegacyBlock(content);

    expect(detection.found).toBe(true);
    expect(detection.start).toBe(start);
    expect(detection.end).toBe(content.length);
  });

  it('when a forbidden legacy string sits on the first line, should start at index zero', () => {
    // given: content beginning with heartbeat:touch
    // when: detectLegacyBlock runs
    // then: start is zero and the block runs to EOF
    const content = 'heartbeat:touch\ntail';

    const detection = detectLegacyBlock(content);

    expect(detection.found).toBe(true);
    expect(detection.start).toBe(0);
    expect(detection.end).toBe(content.length);
  });

  it('when no legacy content exists, should report not found with -1 bounds', () => {
    // given: plain content with none of the legacy markers
    // when: detectLegacyBlock runs
    // then: found is false and start/end are -1
    const detection = detectLegacyBlock('# Modern guidance\nrun peaks skill presence');

    expect(detection).toEqual({ found: false, start: -1, end: -1 });
  });
});

describe('Scenario: render — rewrite boundary rendering', () => {
  it('when the legacy block is absent, should return the input unchanged with replaced false', () => {
    // given: content with no legacy block
    // when: rewriteLegacyBlock runs
    // then: the same text comes back and replaced is false
    const content = '# Clean file\nnothing legacy here';

    const result = rewriteLegacyBlock(content);

    expect(result).toEqual({ rewritten: content, replaced: false });
  });

  it('when a legacy block is present, should normalize surrounding whitespace around the new text', () => {
    // given: a block preceded by trailing newlines and followed by blank lines
    // when: rewriteLegacyBlock runs with a custom replacement
    // then: before/after spacing collapses to single newlines around the replacement
    const content = ['keep   ', '', '', '<!--', OPENER, 'old body', CLOSER, '', 'tail'].join('\n');

    const result = rewriteLegacyBlock(content, 'REPLACEMENT TEXT');

    expect(result.replaced).toBe(true);
    expect(result.rewritten).toBe('keep\nREPLACEMENT TEXT\ntail');
  });

  it('when using the default template, should place the presence contract text verbatim', () => {
    // given: a standard legacy AGENTS.md body
    // when: rewriteLegacyBlock runs without a custom text
    // then: the output contains the exact new template text and drops the opener/closer
    const content = legacyAgents();

    const result = rewriteLegacyBlock(content);

    expect(result.replaced).toBe(true);
    expect(result.rewritten).toContain(NEW_TEMPLATE_TEXT);
    expect(result.rewritten).not.toContain(OPENER);
    expect(result.rewritten).not.toContain(CLOSER);
    expect(result.rewritten).toContain('tail line');
  });
});

describe('Scenario: integration — migrateStandards file handling', () => {
  it('when no constitution file exists, should return the missing result without throwing', () => {
    // given: an empty temp project
    // when: migrateStandards runs
    // then: it reports file null and the documented next action
    const root = makeProject();

    const result = migrateStandards({ project: root });

    expect(result).toEqual({
      ok: true,
      data: {
        file: null,
        foundOldBlock: false,
        wouldChange: false,
        applied: false,
        before: null,
        after: null,
        nextActions: ['AGENTS.md does not exist; nothing to migrate']
      },
      warnings: []
    });
  });

  it('when only CLAUDE.md exists with a legacy block, should target CLAUDE.md and dry-run by default', () => {
    // given: a project with only CLAUDE.md containing the legacy block
    // when: migrateStandards runs without flags
    // then: it reports wouldChange, applied false, and leaves the file untouched
    const root = makeProject();
    const original = legacyAgents();
    const claudePath = writeAt(root, 'CLAUDE.md', original);

    const result = migrateStandards({ project: root });

    expect(result.ok).toBe(true);
    expect(result.warnings).toEqual([]);
    expect(result.data.file).toBe(claudePath);
    expect(result.data.foundOldBlock).toBe(true);
    expect(result.data.wouldChange).toBe(true);
    expect(result.data.applied).toBe(false);
    expect(result.data.before).toEqual({ lines: original.split('\n').length });
    expect(result.data.after?.lines).toBeGreaterThan(0);
    expect(result.data.nextActions).toEqual(['Re-run with --apply to perform the rewrite']);
    expect(readFileSync(claudePath, 'utf8')).toBe(original);
  });

  it('when apply is true, should rewrite AGENTS.md and report applied with line counts', () => {
    // given: AGENTS.md carrying the legacy block
    // when: migrateStandards runs with apply true
    // then: the file is rewritten with the new template and applied is true
    const root = makeProject();
    const original = legacyAgents();
    const agentsPath = writeAt(root, 'AGENTS.md', original);

    const result = migrateStandards({ project: root, apply: true });
    const after = readFileSync(agentsPath, 'utf8');

    expect(result.data.file).toBe(agentsPath);
    expect(result.data.foundOldBlock).toBe(true);
    expect(result.data.wouldChange).toBe(true);
    expect(result.data.applied).toBe(true);
    expect(result.data.before).toEqual({ lines: original.split('\n').length });
    expect(result.data.after).toEqual({ lines: after.split('\n').length });
    expect(result.data.nextActions).toEqual(['AGENTS.md rewritten; no further action required']);
    expect(after).toContain(NEW_TEMPLATE_TEXT);
    expect(after).not.toContain(OPENER);
  });

  it('when apply and dryRun are both true, should evaluate without writing', () => {
    // given: AGENTS.md carrying the legacy block
    // when: migrateStandards runs with apply true and dryRun true
    // then: applied stays false and the file is unchanged
    const root = makeProject();
    const original = legacyAgents();
    const agentsPath = writeAt(root, 'AGENTS.md', original);

    const result = migrateStandards({ project: root, apply: true, dryRun: true });

    expect(result.data.wouldChange).toBe(true);
    expect(result.data.applied).toBe(false);
    expect(result.data.nextActions).toEqual(['Re-run with --apply to perform the rewrite']);
    expect(readFileSync(agentsPath, 'utf8')).toBe(original);
  });

  it('when AGENTS.md has no legacy block but has the new fingerprint, should report up to date', () => {
    // given: AGENTS.md containing the new template fingerprint only
    // when: migrateStandards runs
    // then: it reports no old block, no change and the up-to-date action
    const root = makeProject();
    const content = `# AGENTS\n${NEW_TEMPLATE_TEXT}\n`;
    const agentsPath = writeAt(root, 'AGENTS.md', content);

    const result = migrateStandards({ project: root });

    expect(result.data.file).toBe(agentsPath);
    expect(result.data.foundOldBlock).toBe(false);
    expect(result.data.wouldChange).toBe(false);
    expect(result.data.applied).toBe(false);
    expect(result.data.before).toEqual({ lines: content.split('\n').length });
    expect(result.data.after).toBeNull();
    expect(result.data.nextActions).toEqual(['AGENTS.md is already up to date']);
  });

  it('when AGENTS.md has neither legacy block nor fingerprint, should report nothing to migrate', () => {
    // given: AGENTS.md with unrelated content
    // when: migrateStandards runs
    // then: it reports no block found and the nothing-to-migrate action
    const root = makeProject();
    writeAt(root, 'AGENTS.md', '# Custom instructions\n');

    const result = migrateStandards({ project: root });

    expect(result.data.foundOldBlock).toBe(false);
    expect(result.data.wouldChange).toBe(false);
    expect(result.data.applied).toBe(false);
    expect(result.data.nextActions).toEqual([
      'AGENTS.md has no peaks-loop block; nothing to migrate'
    ]);
  });

  it('when both AGENTS.md and CLAUDE.md exist, should prefer AGENTS.md', () => {
    // given: AGENTS.md without a block and CLAUDE.md with a legacy block
    // when: migrateStandards runs
    // then: the target is AGENTS.md and the legacy CLAUDE.md is not touched
    const root = makeProject();
    const agentsPath = writeAt(root, 'AGENTS.md', '# Clean agents\n');
    const claudePath = writeAt(root, 'CLAUDE.md', legacyAgents());

    const result = migrateStandards({ project: root, apply: true });

    expect(result.data.file).toBe(agentsPath);
    expect(result.data.foundOldBlock).toBe(false);
    expect(readFileSync(claudePath, 'utf8')).toBe(legacyAgents());
  });

  it('when project is a relative path, should resolve and migrate it', () => {
    // given: a project directory reachable by relative path from a temp cwd
    // when: migrateStandards runs with a relative project path
    // then: it resolves the absolute AGENTS.md and rewrites it on apply
    const root = makeProject();
    const projectDir = join(root, 'proj');
    const agentsPath = writeAt(projectDir, 'AGENTS.md', legacyAgents());
    const originalCwd = process.cwd();
    process.chdir(root);
    try {
      const result = migrateStandards({ project: 'proj', apply: true });
      expect(result.data.file).toBe(agentsPath);
      expect(result.data.file).toBe(resolve(agentsPath));
      expect(result.data.applied).toBe(true);
      expect(readFileSync(agentsPath, 'utf8')).toContain(NEW_TEMPLATE_TEXT);
    } finally {
      process.chdir(originalCwd);
    }
    expect(relative(process.cwd(), agentsPath).length).toBeGreaterThan(0);
  });
});

describe('Scenario: a11y — operator-facing messages', () => {
  it('when the constitution file is missing, should state that AGENTS.md does not exist', () => {
    // given: an empty temp project
    // when: migrateStandards runs
    // then: the next action plainly explains there is nothing to migrate
    const root = makeProject();

    const result = migrateStandards({ project: root });

    expect(result.data.nextActions[0]).toContain('does not exist; nothing to migrate');
  });

  it('when dry-running a detected legacy block, should tell the operator to re-run with --apply', () => {
    // given: AGENTS.md with a legacy block
    // when: migrateStandards runs in dry-run
    // then: the next action mentions --apply and no write occurred
    const root = makeProject();
    const original = legacyAgents();
    const agentsPath = writeAt(root, 'AGENTS.md', original);

    const result = migrateStandards({ project: root, dryRun: true });

    expect(result.data.nextActions[0]).toContain('--apply');
    expect(result.data.applied).toBe(false);
    expect(readFileSync(agentsPath, 'utf8')).toBe(original);
  });

  it('when apply succeeds, should confirm the rewrite needs no further action', () => {
    // given: AGENTS.md with a legacy block
    // when: migrateStandards runs with apply true
    // then: the next action confirms no further action is required
    const root = makeProject();
    writeAt(root, 'AGENTS.md', legacyAgents());

    const result = migrateStandards({ project: root, apply: true });

    expect(result.data.nextActions).toEqual(['AGENTS.md rewritten; no further action required']);
    expect(result.warnings).toEqual([]);
  });
});
