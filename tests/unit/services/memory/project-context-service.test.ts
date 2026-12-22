// tests/unit/services/memory/project-context-service.test.ts
//
// `generateProjectContext`, `readProjectContext` and `getProjectContextPath`
// against isolated temp project trees: project-name fallback, session-history
// timeline rendering, managed-block replacement/append, summary extraction and
// the project-scan refresh option.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  generateProjectContext,
  getProjectContextPath,
  readProjectContext
} from '../../../../src/services/memory/project-context-service.js';

declareDimensions('tests/unit/services/memory/project-context-service.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const MANAGED_START = '<!-- peaks-managed:session-history-start -->';
const MANAGED_END = '<!-- peaks-managed:session-history-end -->';

const tempRoots: string[] = [];

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  tempRoots.push(root);
  return root;
}

function makeProject(prefix = 'peaks-ctx-'): string {
  const root = makeRoot(prefix);
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'demo-project', devDependencies: { vitest: '^4.1.10' } }),
    'utf8'
  );
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src', 'index.ts'), 'export const x = 1;\n', 'utf8');
  return root;
}

function addSession(
  root: string,
  sessionId: string,
  meta?: Record<string, unknown>,
  files: Record<string, string> = {}
): string {
  const dir = join(root, '.peaks', '_runtime', sessionId);
  mkdirSync(dir, { recursive: true });
  if (meta) {
    writeFileSync(
      join(dir, 'session.json'),
      JSON.stringify({ sessionId, projectRoot: root, ...meta }),
      'utf8'
    );
  }
  for (const [relative, content] of Object.entries(files)) {
    const file = join(dir, relative);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, content, 'utf8');
  }
  return dir;
}

describe('(behavior) project name resolution', () => {
  it('when package.json has a name, should use that name in the project heading', async () => {
    // given: a project whose package.json names demo-project
    // when: generateProjectContext writes PROJECT.md
    // then: the heading carries the package name
    const root = makeProject();

    const envelope = await generateProjectContext(root);

    expect(envelope.content).toContain('## Project: demo-project\n');
  });

  it('when package.json is missing, should fall back to the folder name', async () => {
    // given: a project root with no package.json
    // when: generateProjectContext resolves the project name
    // then: the last path segment is used
    const root = makeRoot('peaks-ctx-nopkg-');

    const envelope = await generateProjectContext(root);

    expect(envelope.content).toContain(`## Project: ${basename(root)}\n`);
  });

  it('when package.json has no name field, should fall back to the folder name', async () => {
    // given: a package.json with only devDependencies
    // when: generateProjectContext reads the package name
    // then: the folder-name fallback is used
    const root = makeRoot('peaks-ctx-noname-');
    writeFileSync(join(root, 'package.json'), JSON.stringify({ private: true }), 'utf8');

    const envelope = await generateProjectContext(root);

    expect(envelope.content).toContain(`## Project: ${basename(root)}\n`);
  });

  it('when package.json is malformed JSON, should fall back to the folder name', async () => {
    // given: a package.json that fails to parse
    // when: generateProjectContext reads the project name
    // then: the catch fallback supplies the folder name
    const root = makeRoot('peaks-ctx-badpkg-');
    writeFileSync(join(root, 'package.json'), '{not valid json', 'utf8');

    const envelope = await generateProjectContext(root);

    expect(envelope.content).toContain(`## Project: ${basename(root)}\n`);
  });

  it('when package.json is a directory, should fall back to the folder name', async () => {
    // given: a directory named package.json so reading it throws
    // when: generateProjectContext resolves the project name
    // then: the catch fallback still yields the folder name
    const root = makeRoot('peaks-ctx-dirpkg-');
    mkdirSync(join(root, 'package.json'));

    const envelope = await generateProjectContext(root);

    expect(envelope.content).toContain(`## Project: ${basename(root)}\n`);
  });
});

describe('(render) PROJECT.md content and managed history block', () => {
  it('when .peaks is absent, should create it and write a fresh PROJECT.md', async () => {
    // given: a project root with no .peaks directory
    // when: generateProjectContext runs
    // then: .peaks/PROJECT.md is created with header and empty-history notice
    const root = makeProject();

    const envelope = await generateProjectContext(root);

    expect(existsSync(join(root, '.peaks'))).toBe(true);
    expect(envelope.path).toBe(getProjectContextPath(root));
    expect(readFileSync(envelope.path, 'utf8')).toBe(envelope.content);
    expect(envelope.content).toContain('# Peaks Project Context');
    expect(envelope.content).toMatch(/Last updated: \d{4}-\d{2}-\d{2}T/);
    expect(envelope.content).toContain('_No sessions recorded yet._');
    expect(envelope.content.endsWith('\n')).toBe(true);
    expect(envelope.sessionCount).toBe(0);
    expect(envelope.projectScan.created).toBe(true);
  });

  it('when a managed block exists, should replace only that block and refresh the timestamp', async () => {
    // given: an existing PROJECT.md with user prose around a stale managed block
    // when: generateProjectContext runs
    // then: prose is preserved, the block is regenerated and the timestamp moves
    const root = makeProject();
    addSession(root, '2026-01-01-session-a1', {
      createdAt: '2026-01-01T08:00:00.000Z',
      title: 'First session',
      skill: 'peaks-rd'
    });
    const file = join(root, '.peaks', 'PROJECT.md');
    mkdirSync(join(root, '.peaks'), { recursive: true });
    writeFileSync(
      file,
      `Last updated: 2020-01-01T00:00:00.000Z\nUSER BEFORE\n${MANAGED_START}\nOLD\n${MANAGED_END}\nUSER AFTER\n`,
      'utf8'
    );

    const envelope = await generateProjectContext(root);

    expect(envelope.content).toContain('USER BEFORE');
    expect(envelope.content).toContain('USER AFTER');
    expect(envelope.content).not.toContain('2020-01-01T00:00:00.000Z');
    expect(envelope.content).toContain('## Timeline (1 sessions)');
    expect(envelope.content).toContain('| 2026-01-01 | `2026-01-01-session-a1` |');
    expect(envelope.content.match(/<!-- peaks-managed:session-history-start -->/g)).toHaveLength(1);
    expect(envelope.content).not.toContain('\nOLD\n');
  });

  it('when no managed markers exist, should append the managed block after trimmed content', async () => {
    // given: an existing PROJECT.md with prose and trailing blank lines
    // when: generateProjectContext runs
    // then: the file ends with a freshly appended managed block
    const root = makeProject();
    const file = join(root, '.peaks', 'PROJECT.md');
    mkdirSync(join(root, '.peaks'), { recursive: true });
    writeFileSync(file, 'Last updated: 2020-01-01T00:00:00.000Z\nUSER NOTES\n\n\n', 'utf8');

    const envelope = await generateProjectContext(root);

    expect(envelope.content.startsWith('Last updated: ')).toBe(true);
    expect(envelope.content).toContain('USER NOTES\n\n' + MANAGED_START);
    expect(envelope.content).not.toContain('2020-01-01T00:00:00.000Z');
    expect(envelope.content.endsWith(`${MANAGED_END}\n`)).toBe(true);
  });

  it('when a start marker has no matching end, should append rather than slice', async () => {
    // given: an existing PROJECT.md containing an orphan start marker
    // when: generateProjectContext looks for the managed block
    // then: it takes the append path and preserves the original marker text
    const root = makeProject();
    const file = join(root, '.peaks', 'PROJECT.md');
    mkdirSync(join(root, '.peaks'), { recursive: true });
    writeFileSync(
      file,
      `Last updated: 2020-01-01T00:00:00.000Z\nBEFORE ${MANAGED_START} ORPHAN\n`,
      'utf8'
    );

    const envelope = await generateProjectContext(root);

    expect(envelope.content).toContain(`BEFORE ${MANAGED_START} ORPHAN`);
    expect(envelope.content.match(/<!-- peaks-managed:session-history-end -->/g)).toHaveLength(1);
    expect(envelope.content.endsWith(`${MANAGED_END}\n`)).toBe(true);
  });
});

describe('(integration) session history rendering', () => {
  it('when sessions exist, should render timeline rows for both meta and meta-less sessions', async () => {
    // given: one session with metadata and an artifact summary, one without metadata
    // when: generateProjectContext builds the timeline
    // then: both rows render with date, title, skill and summary fallbacks
    const root = makeProject();
    addSession(
      root,
      '2026-01-02-session-aa',
      { createdAt: '2026-01-02T10:00:00.000Z', title: 'Session Alpha', skill: 'peaks-rd' },
      {
        'notes/summary.md': [
          '# Heading',
          '',
          '- bullet item',
          '`code span`',
          'A meaningful summary line.',
          ''
        ].join('\n')
      }
    );
    addSession(root, '2026-01-02-session-bb', undefined, {
      'notes.md': 'tiny\n'
    });

    const envelope = await generateProjectContext(root);

    expect(envelope.sessionCount).toBe(2);
    expect(envelope.content).toContain('## Timeline (2 sessions)');
    expect(envelope.content).toContain(
      '| 2026-01-02 | `2026-01-02-session-aa` | Session Alpha | A meaningful summary line. |'
    );
    expect(envelope.content).toContain('| ? | `2026-01-02-session-bb` | Untitled | - |');
  });

  it('when titles and summaries are long, should truncate them to 40 and 70 characters', async () => {
    // given: a session with a 50-char title and a 100-char first summary line
    // when: generateProjectContext renders the timeline row
    // then: the row carries the 40-char title and 70-char summary prefixes
    const root = makeProject();
    const longTitle = 'A'.repeat(50);
    const longSummary = 'B'.repeat(100);
    addSession(
      root,
      '2026-02-03-session-cc',
      { createdAt: '2026-02-03T00:00:00.000Z', title: longTitle, skill: 'peaks-qa' },
      { 'report.md': `${longSummary}\n` }
    );

    const envelope = await generateProjectContext(root);

    expect(envelope.content).toContain(`| ${'A'.repeat(40)} |`);
    expect(envelope.content).toContain(`| ${'B'.repeat(70)} |`);
    expect(envelope.content).not.toContain('A'.repeat(41));
    expect(envelope.content).not.toContain('B'.repeat(71));
  });

  it('when the first non-skip line is too short or too long, should fall back to the skill', async () => {
    // given: sessions whose artifacts have only a short or a 250-char content line
    // when: generateProjectContext extracts one-line summaries
    // then: neither line qualifies and the skill column is used
    const root = makeProject();
    addSession(
      root,
      '2026-03-04-session-dd',
      { createdAt: '2026-03-04T00:00:00.000Z', skill: 'peaks-rd' },
      { 'a.md': 'tiny\n' }
    );
    addSession(
      root,
      '2026-03-05-session-ee',
      { createdAt: '2026-03-05T00:00:00.000Z', skill: 'peaks-qa' },
      { 'b.md': `${'C'.repeat(250)}\n` }
    );

    const envelope = await generateProjectContext(root);

    expect(envelope.content).toContain('| `2026-03-04-session-dd` | Untitled | peaks-rd |');
    expect(envelope.content).toContain('| `2026-03-05-session-ee` | Untitled | peaks-qa |');
  });

  it('when artifacts are hidden, non-markdown or too deeply nested, should ignore them', async () => {
    // given: a session whose only md files are hidden or below the depth limit
    // when: generateProjectContext scans session artifacts
    // then: no summary is extracted and the skill fallback is shown
    const root = makeProject();
    addSession(
      root,
      '2026-03-06-session-ff',
      { createdAt: '2026-03-06T00:00:00.000Z', skill: 'peaks-x' },
      {
        '.hidden.md': 'Hidden summary that should be skipped.\n',
        'notes.txt': 'Non markdown summary should be skipped.\n',
        'a/b/c/d/deep.md': 'Deeply nested summary that exceeds depth.\n'
      }
    );

    const envelope = await generateProjectContext(root);

    expect(envelope.content).toContain('| `2026-03-06-session-ff` | Untitled | peaks-x |');
  });

  it('when more than 15 sessions exist, should show only the last 15 and mention the cap', async () => {
    // given: 16 sessions with increasing creation dates
    // when: generateProjectContext renders the timeline
    // then: the header names the cap and 15 timeline rows are emitted
    const root = makeProject();
    for (let i = 0; i < 16; i += 1) {
      const sid = `2026-01-01-session-a${i.toString(16)}`;
      const day = String(i + 1).padStart(2, '0');
      addSession(root, sid, {
        createdAt: `2026-01-${day}T00:00:00.000Z`,
        title: `Session ${i}`,
        skill: 'peaks-rd'
      });
    }

    const envelope = await generateProjectContext(root);

    expect(envelope.content).toContain('## Timeline (16 sessions, showing last 15)');
    expect(envelope.content.match(/\| 2026-01-\d{2} \| `/g)).toHaveLength(15);
    expect(envelope.content).not.toContain('`2026-01-01-session-a0`');
  });

  it('when project-scan exists, should refresh by default and skip when opted out', async () => {
    // given: a project with a schemaVersion 1 scan recording an old vitest version
    // when: generateProjectContext runs with default and with refreshProjectScan false
    // then: the default refreshes the file and the opt-out leaves it byte-identical
    const scanBody = [
      '---',
      'schemaVersion: 1',
      'capturedAt: 2026-01-01T00:00:00.000Z',
      'techStack:',
      '  language: typescript',
      'libraryVersions:',
      '  vitest: ^3.0.0',
      'architecture: |',
      '  Hand-authored prose survives.',
      'karpathySelfCheck: {}',
      '---',
      '',
      '# Project Scan',
      ''
    ].join('\n');
    const refreshRoot = makeProject();
    const scanPath = join(refreshRoot, '.peaks', 'project-scan', 'project-scan.md');
    mkdirSync(join(refreshRoot, '.peaks', 'project-scan'), { recursive: true });
    writeFileSync(scanPath, scanBody, 'utf8');

    const refreshed = await generateProjectContext(refreshRoot);

    expect(refreshed.projectScan.refreshed).toBe(true);
    expect(refreshed.projectScan.skipped).toBe(false);
    expect(readFileSync(scanPath, 'utf8')).toContain('vitest: ^4.1.10');

    const optOutRoot = makeProject();
    const optOutScan = join(optOutRoot, '.peaks', 'project-scan', 'project-scan.md');
    mkdirSync(join(optOutRoot, '.peaks', 'project-scan'), { recursive: true });
    writeFileSync(optOutScan, scanBody, 'utf8');

    const skipped = await generateProjectContext(optOutRoot, { refreshProjectScan: false });

    expect(skipped.projectScan.skipped).toBe(true);
    expect(skipped.projectScan.refreshed).toBe(false);
    expect(readFileSync(optOutScan, 'utf8')).toBe(scanBody);
  });
});

describe('(behavior) readProjectContext and path helper', () => {
  it('when PROJECT.md does not exist, should return null', () => {
    // given: a project root with no .peaks/PROJECT.md
    // when: readProjectContext is called
    // then: it answers null
    const root = makeRoot('peaks-ctx-readmissing-');
    expect(readProjectContext(root)).toBeNull();
  });

  it('when PROJECT.md exists, should return its content', () => {
    // given: a project with a PROJECT.md file
    // when: readProjectContext is called
    // then: the file content is returned byte for byte
    const root = makeRoot('peaks-ctx-readpresent-');
    mkdirSync(join(root, '.peaks'), { recursive: true });
    const file = join(root, '.peaks', 'PROJECT.md');
    writeFileSync(file, '# Context\n', 'utf8');

    expect(readProjectContext(root)).toBe('# Context\n');
    expect(getProjectContextPath(root)).toBe(file);
  });

  it('when PROJECT.md is a directory, should return null on read failure', () => {
    // given: a directory where PROJECT.md should be
    // when: readProjectContext tries to read it
    // then: the read error is caught and null is returned
    const root = makeRoot('peaks-ctx-readdir-');
    mkdirSync(join(root, '.peaks', 'PROJECT.md'), { recursive: true });

    expect(readProjectContext(root)).toBeNull();
  });
});

describe('(a11y) project context headings and timeline labels', () => {
  it('when PROJECT.md is generated, should carry the human-readable header and table labels', async () => {
    // given: a project with one recorded session
    // when: generateProjectContext writes the context file
    // then: the header, explanation and table labels are present for a reader
    const root = makeProject();
    addSession(root, '2026-04-01-session-a1', {
      createdAt: '2026-04-01T00:00:00.000Z',
      title: 'Readable session',
      skill: 'peaks-rd'
    });

    const envelope = await generateProjectContext(root);

    expect(envelope.content).toContain('# Peaks Project Context');
    expect(envelope.content).toContain('> Auto-generated project memory.');
    expect(envelope.content).toContain('| Date | Directory | Title | What |');
    expect(envelope.content).toContain('|------|-----------|-------|------|');
  });
});
