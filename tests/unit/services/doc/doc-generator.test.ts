// tests/unit/services/doc/doc-generator.test.ts
//
// Behavior, render, and integration coverage for the documentation
// auto-generator: SKILL.md skeleton generation from command files, markdown
// rendering, commit-subject parsing, git-log collection, and changelog
// suggestion grouping.
//
// Dimensions covered: behavior, render, integration.
// Omitted: a11y (generator swallows failures and exposes no user-facing error
// text or exit codes).

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  generateSkillFromCommands,
  gitLogSince,
  parseCommitSubject,
  renderSkillMarkdown,
  suggestChangelog
} from '../../../../src/services/doc/doc-generator.js';

declareDimensions(
  'tests/unit/services/doc/doc-generator.test.ts',
  ['behavior', 'render', 'integration'],
  [
    {
      dim: 'a11y',
      reason: 'generator swallows failures; no user-facing error text or exit codes'
    }
  ]
);

const roots: string[] = [];

function makeTmpDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'peaks-doc-gen-'));
  roots.push(dir);
  return dir;
}

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

function writeFile(dir: string, name: string, content: string): void {
  writeFileSync(join(dir, name), content, 'utf8');
}

function git(root: string, ...args: string[]): void {
  execFileSync('git', ['-C', root, ...args], { stdio: 'pipe', windowsHide: true });
}

function makeRepo(): string {
  const root = makeTmpDir();
  git(root, 'init', '-q');
  git(root, 'config', 'user.email', 'fixture@example.invalid');
  git(root, 'config', 'user.name', 'fixture');
  git(root, 'config', 'commit.gpgsign', 'false');
  git(root, 'config', 'core.autocrlf', 'false');
  return root;
}

function commitFile(root: string, name: string, message: string): void {
  writeFileSync(join(root, name), `${message}\n`, 'utf8');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', message);
}

describe('doc-generator — generateSkillFromCommands (behavior)', () => {
  it('when the commands directory is missing, should return an empty skeleton', () => {
    // given: a path that does not exist
    // when: generateSkillFromCommands runs
    // then: the auto-generated description is returned with no sections
    const doc = generateSkillFromCommands('demo', join(makeTmpDir(), 'nope'));
    expect(doc).toEqual({
      name: 'demo',
      description: 'Auto-generated SKILL.md skeleton for demo.',
      sections: []
    });
  });

  it('when files declare commands, should sort commands and use the first description', () => {
    // given: three command files with one command each, one without a description
    // when: generateSkillFromCommands runs
    // then: commands are sorted, descriptions resolved, and first description kept
    const dir = makeTmpDir();
    writeFile(dir, 'a.ts', "program.command('beta').description('Beta thing');\n");
    writeFile(dir, 'b.ts', "program.command('alpha').description('Alpha thing');\n");
    writeFile(dir, 'c.js', "program.command('gamma');\n");
    const doc = generateSkillFromCommands('demo', dir);
    expect(doc.name).toBe('demo');
    expect(doc.description).toBe('Alpha thing');
    expect(doc.sections).toEqual([
      {
        heading: 'Commands',
        bullets: [
          '- `peaks alpha` — Alpha thing',
          '- `peaks beta` — Beta thing',
          '- `peaks gamma` — (no description)'
        ]
      }
    ]);
  });

  it('when a command repeats across files, should keep the first description', () => {
    // given: the same command declared in two files with different descriptions
    // when: generateSkillFromCommands runs
    // then: the first file description wins for the bullet
    const dir = makeTmpDir();
    writeFile(dir, 'one.ts', "program.command('same').description('First desc');\n");
    writeFile(dir, 'two.ts', "program.command('same').description('Second desc');\n");
    const doc = generateSkillFromCommands('demo', dir);
    expect(doc.sections[0]?.bullets).toEqual(['- `peaks same` — First desc']);
  });

  it('when a command description is very long, should truncate it to 200 characters', () => {
    // given: a command whose description is 250 characters long
    // when: generateSkillFromCommands runs
    // then: the top-level description is the first 200 characters
    const dir = makeTmpDir();
    const longDesc = 'x'.repeat(250);
    writeFile(dir, 'a.ts', `program.command('long').description('${longDesc}');\n`);
    const doc = generateSkillFromCommands('demo', dir);
    expect(doc.description).toBe('x'.repeat(200));
    expect(doc.sections[0]?.bullets[0]).toBe(`- \`peaks long\` — ${longDesc}`);
  });

  it('when the directory has no usable command files, should return no sections', () => {
    // given: a dir with ignored files, a command-less file, and a directory named .ts
    // when: generateSkillFromCommands runs
    // then: unsupported files, unreadable paths, and empty files yield an empty skeleton
    const dir = makeTmpDir();
    writeFile(dir, 'notes.md', "program.command('ignored').description('nope');\n");
    writeFile(dir, 'empty.ts', 'export const nothing = 1;\n');
    mkdirSync(join(dir, 'broken.ts'));
    const doc = generateSkillFromCommands('demo', dir);
    expect(doc).toEqual({
      name: 'demo',
      description: 'Auto-generated SKILL.md skeleton for demo.',
      sections: []
    });
  });

  it('when one file is unreadable, should still index the readable files', () => {
    // given: a readable command file alongside a directory masquerading as .ts
    // when: generateSkillFromCommands runs
    // then: the unreadable entry is skipped and the good command is reported
    const dir = makeTmpDir();
    mkdirSync(join(dir, 'broken.ts'));
    writeFile(dir, 'good.ts', "program.command('ok').description('Works');\n");
    const doc = generateSkillFromCommands('demo', dir);
    expect(doc.sections[0]?.bullets).toEqual(['- `peaks ok` — Works']);
  });
});

describe('doc-generator — renderSkillMarkdown (render)', () => {
  it('when rendering a doc with sections, should emit headings and bullets in order', () => {
    // given: a SkillDoc with two sections
    // when: renderSkillMarkdown runs
    // then: the markdown contains title, description, headings, and bullets
    const markdown = renderSkillMarkdown({
      name: 'demo',
      description: 'Demo description',
      sections: [
        { heading: 'First', bullets: ['- one', '- two'] },
        { heading: 'Second', bullets: ['- three'] }
      ]
    });
    expect(markdown).toBe(
      [
        '# demo',
        '',
        'Demo description',
        '',
        '## First',
        '',
        '- one',
        '- two',
        '',
        '## Second',
        '',
        '- three',
        ''
      ].join('\n')
    );
  });

  it('when rendering a doc without sections, should emit only the header block', () => {
    // given: a SkillDoc with an empty sections array
    // when: renderSkillMarkdown runs
    // then: only the title and description are rendered
    expect(renderSkillMarkdown({ name: 'empty', description: 'Nothing here', sections: [] })).toBe(
      '# empty\n\nNothing here\n'
    );
  });
});

describe('doc-generator — parseCommitSubject (behavior)', () => {
  it('when a subject follows conventional commits, should parse kind, scope, and subject', () => {
    // given: feat, fix-with-scope, and uppercase kinds
    // when: parseCommitSubject runs
    // then: kind is lowercased and the subject is trimmed
    expect(parseCommitSubject('feat: add thing', 'f.ts')).toEqual({
      kind: 'feat',
      subject: 'add thing',
      file: 'f.ts'
    });
    expect(parseCommitSubject('fix(core): repair bug', 'f.ts')).toEqual({
      kind: 'fix',
      subject: 'repair bug',
      file: 'f.ts'
    });
    expect(parseCommitSubject('DOCS:   spaced out', 'f.ts')).toEqual({
      kind: 'docs',
      subject: 'spaced out',
      file: 'f.ts'
    });
    expect(parseCommitSubject('Refactor(ui): move code', 'f.ts')).toEqual({
      kind: 'refactor',
      subject: 'move code',
      file: 'f.ts'
    });
    expect(parseCommitSubject('chore(ci): bump', 'f.ts')).toEqual({
      kind: 'chore',
      subject: 'bump',
      file: 'f.ts'
    });
  });

  it('when a subject is not conventional, should fall back to chore unchanged', () => {
    // given: a plain subject, a breaking-change marker, and a bad prefix
    // when: parseCommitSubject runs
    // then: each is reported as chore with the original subject
    expect(parseCommitSubject('random message', 'f.ts')).toEqual({
      kind: 'chore',
      subject: 'random message',
      file: 'f.ts'
    });
    expect(parseCommitSubject('refactor!: break', 'f.ts')).toEqual({
      kind: 'chore',
      subject: 'refactor!: break',
      file: 'f.ts'
    });
    expect(parseCommitSubject('feature: not a kind', 'f.ts')).toEqual({
      kind: 'chore',
      subject: 'feature: not a kind',
      file: 'f.ts'
    });
  });
});

describe('doc-generator — gitLogSince and suggestChangelog (integration/render)', () => {
  it('when git history has commits since a ref, should parse subjects into entries', () => {
    // given: a temp git repo with two commits
    // when: gitLogSince is called for HEAD~1
    // then: only the later commit is returned with parsed kind and subject
    const root = makeRepo();
    commitFile(root, 'a.txt', 'feat: first');
    commitFile(root, 'b.txt', 'fix(core): second');
    expect(gitLogSince(root, 'HEAD~1')).toEqual([
      { kind: 'fix', subject: 'second', file: 'git log' }
    ]);
  });

  it('when the range is empty or the ref is invalid, should return an empty list', () => {
    // given: a repo and a non-repository directory
    // when: gitLogSince runs with an empty range, a bad ref, and a bad cwd
    // then: every failure mode returns an empty list instead of throwing
    const root = makeRepo();
    commitFile(root, 'a.txt', 'feat: first');
    expect(gitLogSince(root, 'HEAD')).toEqual([]);
    expect(gitLogSince(root, 'no-such-ref-xyz')).toEqual([]);
    expect(gitLogSince(join(makeTmpDir(), 'missing-dir'), 'HEAD')).toEqual([]);
  });

  it('when there are no entries, should emit the no-changes placeholder', () => {
    // given: an empty entry list
    // when: suggestChangelog runs
    // then: the placeholder block is returned
    expect(suggestChangelog([])).toBe('## [Unreleased]\n\n(no changes since the reference)');
  });

  it('when entries span kinds, should group them in feat, fix, refactor, docs, chore order', () => {
    // given: scrambled entries covering all five changelog kinds
    // when: suggestChangelog runs
    // then: headings and bullets follow the canonical group order
    const entries = [
      { kind: 'chore' as const, subject: 'bump', file: 'f' },
      { kind: 'docs' as const, subject: 'write docs', file: 'f' },
      { kind: 'feat' as const, subject: 'add a', file: 'f' },
      { kind: 'fix' as const, subject: 'fix b', file: 'f' },
      { kind: 'refactor' as const, subject: 'move c', file: 'f' },
      { kind: 'feat' as const, subject: 'add d', file: 'f' }
    ];
    expect(suggestChangelog(entries)).toBe(
      [
        '## [Unreleased]',
        '',
        '### Feat',
        '',
        '- add a',
        '- add d',
        '',
        '### Fix',
        '',
        '- fix b',
        '',
        '### Refactor',
        '',
        '- move c',
        '',
        '### Docs',
        '',
        '- write docs',
        '',
        '### Chore',
        '',
        '- bump',
        ''
      ].join('\n')
    );
  });

  it('when some kinds are absent, should skip their headings', () => {
    // given: entries containing only a fix and a chore
    // when: suggestChangelog runs
    // then: only those two group headings appear
    const output = suggestChangelog([
      { kind: 'fix', subject: 'patch it', file: 'f' },
      { kind: 'chore', subject: 'clean up', file: 'f' }
    ]);
    expect(output).toContain('### Fix');
    expect(output).toContain('### Chore');
    expect(output).not.toContain('### Feat');
    expect(output).not.toContain('### Refactor');
    expect(output).not.toContain('### Docs');
  });
});
