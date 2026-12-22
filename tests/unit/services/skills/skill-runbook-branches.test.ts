// tests/unit/services/skills/skill-runbook-branches.test.ts
//
// Branch coverage for `inspectSkillRunbook`: inline vs reference runbook
// resolution, longest-section preference, role-suffixed reference filenames,
// destructive --apply detection, authorization keywords, command counting and
// the missing-runbook / missing-skill outcomes. All filesystem work happens in
// os.tmpdir() and is removed after each test.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { inspectSkillRunbook } from '../../../../src/services/skills/skill-runbook-service.js';

declareDimensions('tests/unit/services/skills/skill-runbook-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-runbook-'));
  roots.push(root);
  return root;
}

function writeSkill(root: string, dirName: string, body: string, name = dirName): string {
  const dir = join(root, dirName);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: test skill\n---\n${body}`,
    'utf8'
  );
  return dir;
}

function writeRef(root: string, dirName: string, fileName: string, body: string): void {
  const refDir = join(root, dirName, 'references');
  mkdirSync(refDir, { recursive: true });
  writeFileSync(join(refDir, fileName), body, 'utf8');
}

describe('behavior — runbook inspection outcomes', () => {
  it('when the skill is missing, should throw the not-found error', async () => {
    // given: a skills directory with no matching skill
    // when: inspectSkillRunbook asks for a missing name
    // then: it throws naming the skill and the skills directory
    const root = tempRoot();
    writeSkill(root, 'peaks-code', '# Code skill\n');
    await expect(inspectSkillRunbook('peaks-missing', root)).rejects.toThrow(
      'Skill "peaks-missing" not found under skills directory'
    );
  });

  it('when the skill has no runbook anywhere, should report the empty outcome', async () => {
    // given: a skill with neither an inline runbook nor a reference file
    // when: inspectSkillRunbook runs
    // then: every runbook field is empty and ok is false
    const root = tempRoot();
    writeSkill(root, 'peaks-empty', '# Empty skill\n\n## Other section\ncontent\n');
    const result = await inspectSkillRunbook('peaks-empty', root);
    expect(result).toEqual({
      name: 'peaks-empty',
      directory: 'peaks-empty',
      hasRunbook: false,
      peaksCommandCount: 0,
      peaksCommandLines: [],
      destructiveApplyLines: [],
      hasAuthorizationNote: false,
      ok: false
    });
  });

  it('when the inline runbook has commands and a later heading, should count only its own lines', async () => {
    // given: a CRLF skill with a runbook section followed by another section
    // when: inspectSkillRunbook runs
    // then: only trimmed peaks-command lines inside the first section are counted
    const root = tempRoot();
    const body =
      '# Skill\r\n\r\n## Default runbook\r\n  peaks workspace init\r\npeaks skill list --json\r\n' +
      'not peaks command\r\npeaks nope\r\n\r\n## Later\r\npeaks ignored --apply\r\n';
    writeSkill(root, 'peaks-code', body);
    const result = await inspectSkillRunbook('peaks-code', root);
    expect(result.hasRunbook).toBe(true);
    expect(result.peaksCommandLines).toEqual([
      'peaks workspace init',
      'peaks skill list --json',
      'peaks nope'
    ]);
    expect(result.peaksCommandCount).toBe(3);
    expect(result.destructiveApplyLines).toEqual([]);
    expect(result.hasAuthorizationNote).toBe(false);
    expect(result.ok).toBe(true);
  });

  it('when the inline heading ends the document without a newline, should yield an empty runbook', async () => {
    // given: a skill whose body ends with the runbook heading only
    // when: inspectSkillRunbook runs
    // then: the section is present but empty and ok is true
    const root = tempRoot();
    const dir = join(root, 'peaks-tail');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'SKILL.md'),
      '---\nname: peaks-tail\ndescription: tail skill\n---\n## Default runbook',
      'utf8'
    );
    const result = await inspectSkillRunbook('peaks-tail', root);
    expect(result.hasRunbook).toBe(true);
    expect(result.peaksCommandCount).toBe(0);
    expect(result.ok).toBe(true);
  });

  it('when the runbook has destructive --apply lines and no authorization note, should fail ok', async () => {
    // given: a runbook carrying each destructive --apply pattern
    // when: inspectSkillRunbook runs
    // then: every destructive line is listed and ok is false
    const root = tempRoot();
    const destructive = [
      'peaks memory sync --apply',
      'peaks memory extract --apply',
      'peaks artifacts sync --apply',
      'peaks openspec archive --apply',
      'peaks standards init --apply',
      'peaks standards update --apply'
    ];
    const body = [
      '## Default runbook',
      ...destructive,
      'peaks memory sync',
      'peaks workspace reconcile',
      ''
    ].join('\n');
    writeSkill(root, 'peaks-danger', body);
    const result = await inspectSkillRunbook('peaks-danger', root);
    expect(result.destructiveApplyLines).toEqual(destructive);
    expect(result.hasAuthorizationNote).toBe(false);
    expect(result.ok).toBe(false);
  });

  it('when a runbook mentions any authorization keyword, should pass despite destructive lines', async () => {
    // given: one skill per authorization keyword, each with a destructive line
    // when: inspectSkillRunbook runs on each
    // then: the note is detected and ok is true for every keyword
    const root = tempRoot();
    const keywords = [
      'requires authorization',
      'EXPLICIT approval',
      'use --dry-run first',
      'approved by owner',
      'only after review',
      'ONLY WHEN confirmed'
    ];
    const names: string[] = [];
    keywords.forEach((line, index) => {
      const name = `peaks-auth-${index}`;
      names.push(name);
      writeSkill(root, name, `## Default runbook\npeaks memory sync --apply\n${line}\n`);
    });
    for (const name of names) {
      const result = await inspectSkillRunbook(name, root);
      expect(result.hasAuthorizationNote).toBe(true);
      expect(result.destructiveApplyLines).toHaveLength(1);
      expect(result.ok).toBe(true);
    }
  });
});

describe('integration — reference runbook fallback and preference', () => {
  it('when only references/runbook.md has a runbook, should use it', async () => {
    // given: a skill with no inline heading and a generic reference runbook
    // when: inspectSkillRunbook runs
    // then: the reference section supplies the commands
    const root = tempRoot();
    writeSkill(root, 'peaks-code', '# Pointer only\nSee references/runbook.md\n');
    writeRef(
      root,
      'peaks-code',
      'runbook.md',
      '# Ref\n## Default runbook\npeaks audit red-lines\n## Next\nignored\n'
    );
    const result = await inspectSkillRunbook('peaks-code', root);
    expect(result.hasRunbook).toBe(true);
    expect(result.peaksCommandLines).toEqual(['peaks audit red-lines']);
  });

  it('when the role-suffixed reference is the only runbook, should resolve its filename', async () => {
    // given: a peaks-rd skill with only references/rd-runbook.md and a non-peaks dir skill
    // when: inspectSkillRunbook runs on both
    // then: the role stripped of the peaks- prefix names the file
    const root = tempRoot();
    writeSkill(root, 'peaks-rd', '# RD\nno inline runbook\n');
    writeRef(root, 'peaks-rd', 'rd-runbook.md', '## Default runbook\npeaks gate check\n');
    writeSkill(root, 'custom', '# Custom\nno inline runbook\n', 'custom');
    writeRef(root, 'custom', 'custom-runbook.md', '## Default runbook\npeaks doctor\n');
    const rd = await inspectSkillRunbook('peaks-rd', root);
    const custom = await inspectSkillRunbook('custom', root);
    expect(rd.peaksCommandLines).toEqual(['peaks gate check']);
    expect(custom.peaksCommandLines).toEqual(['peaks doctor']);
  });

  it('when references exist without a runbook heading, should skip them and use a valid one', async () => {
    // given: references/runbook.md lacking the heading and a longer role reference
    // when: inspectSkillRunbook runs
    // then: the heading-less reference is skipped and the valid longer section wins
    const root = tempRoot();
    writeSkill(root, 'peaks-qa', '# QA\nno inline\n');
    writeRef(root, 'peaks-qa', 'runbook.md', '# Reference\nNo heading here\n');
    writeRef(root, 'peaks-qa', 'qa-runbook.md', '## Default runbook\npeaks qa run\n');
    const result = await inspectSkillRunbook('peaks-qa', root);
    expect(result.hasRunbook).toBe(true);
    expect(result.peaksCommandLines).toEqual(['peaks qa run']);
  });

  it('when both reference candidates exist, should prefer the longer section', async () => {
    // given: a short generic reference and a longer role reference
    // when: inspectSkillRunbook runs
    // then: the longer role section is selected
    const root = tempRoot();
    writeSkill(root, 'peaks-qa', '# QA\n');
    writeRef(root, 'peaks-qa', 'runbook.md', '## Default runbook\nplain\n');
    writeRef(root, 'peaks-qa', 'qa-runbook.md', '## Default runbook\npeaks qa run --json\n');
    const result = await inspectSkillRunbook('peaks-qa', root);
    expect(result.peaksCommandLines).toEqual(['peaks qa run --json']);
  });

  it('when the first reference is longer, should keep the first candidate', async () => {
    // given: a long generic reference and a short role reference
    // when: inspectSkillRunbook runs
    // then: the first longer candidate is kept
    const root = tempRoot();
    writeSkill(root, 'peaks-qa', '# QA\n');
    writeRef(root, 'peaks-qa', 'runbook.md', '## Default runbook\npeaks workspace list\n');
    writeRef(root, 'peaks-qa', 'qa-runbook.md', '## Default runbook\nnope\n');
    const result = await inspectSkillRunbook('peaks-qa', root);
    expect(result.peaksCommandLines).toEqual(['peaks workspace list']);
  });

  it('when both inline and reference runbooks exist, should choose the longer one', async () => {
    // given: inline-only-long, reference-only-long and equal-length skills
    // when: inspectSkillRunbook runs on each
    // then: longer wins and a tie keeps the inline section
    const root = tempRoot();
    writeSkill(root, 'peaks-inline', '## Default runbook\npeaks inline-long-command\n');
    writeRef(root, 'peaks-inline', 'runbook.md', '## Default runbook\nshort\n');
    writeSkill(root, 'peaks-ref', '## Default runbook\nshort\n');
    writeRef(root, 'peaks-ref', 'runbook.md', '## Default runbook\npeaks ref-long-command\n');
    writeSkill(root, 'peaks-tie', '## Default runbook\npeaks tie-inline1\n');
    writeRef(root, 'peaks-tie', 'runbook.md', '## Default runbook\npeaks tie-refxxxx\n');

    const inline = await inspectSkillRunbook('peaks-inline', root);
    const ref = await inspectSkillRunbook('peaks-ref', root);
    const tie = await inspectSkillRunbook('peaks-tie', root);
    expect(inline.peaksCommandLines).toEqual(['peaks inline-long-command']);
    expect(ref.peaksCommandLines).toEqual(['peaks ref-long-command']);
    expect(tie.peaksCommandLines).toEqual(['peaks tie-inline1']);
  });

  it('when a reference path is a directory, should swallow the read error and keep going', async () => {
    // given: references/runbook.md is a directory and the role reference is valid
    // when: inspectSkillRunbook runs
    // then: the unreadable candidate is skipped and the valid one is used
    const root = tempRoot();
    writeSkill(root, 'peaks-qa', '# QA\n');
    mkdirSync(join(root, 'peaks-qa', 'references', 'runbook.md'), { recursive: true });
    writeRef(root, 'peaks-qa', 'qa-runbook.md', '## Default runbook\npeaks qa fallback\n');
    const result = await inspectSkillRunbook('peaks-qa', root);
    expect(result.peaksCommandLines).toEqual(['peaks qa fallback']);
  });
});
