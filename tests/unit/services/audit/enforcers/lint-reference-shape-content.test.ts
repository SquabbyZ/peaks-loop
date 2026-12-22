// tests/unit/services/audit/enforcers/lint-reference-shape-content.test.ts
//
// Theme K-P reference enforcers and the reference-file reader in
// `lint-reference-shape-content.ts`. Covers positive and negative matches for
// every enforcer, fallback line reporting, code-block scanning and the
// filesystem reader.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../../_setup/4dim-template.js';
import {
  lintCodeBlockLanguage,
  lintLoadStrategyAlwaysCacheable,
  lintLoadStrategyMatchesSize,
  lintLoadStrategyOnDemandFallback,
  lintNoAbsolutePaths,
  lintNoBashHeredoc,
  lintNoChmod777,
  lintNoCurlPipeBash,
  lintNoFakePrompt,
  lintNoMagicNumbers,
  lintNoSudo,
  lintSkillCitesEveryReference,
  readReferenceFiles
} from '../../../../../src/services/audit/enforcers/lint-reference-shape-content.js';
import type { ReferenceFile } from '../../../../../src/services/audit/enforcers/lint-reference-shape-helpers.js';
import type { SkillFile } from '../../../../../src/services/audit/enforcers/lint-style.js';

declareDimensions('tests/unit/services/audit/enforcers/lint-reference-shape-content.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeTempDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-ref-content-'));
  roots.push(root);
  return root;
}

function makeRef(body: string, overrides: Partial<ReferenceFile> = {}): ReferenceFile {
  return {
    skill: overrides.skill ?? 'peaks-test',
    name: overrides.name ?? 'foo.md',
    path: overrides.path ?? 'skills/peaks-test/references/foo.md',
    body,
    lines: overrides.lines ?? body.split('\n')
  };
}

function makeSkill(body: string, overrides: Partial<SkillFile> = {}): SkillFile {
  return {
    name: overrides.name ?? 'peaks-test',
    path: overrides.path ?? 'skills/peaks-test/SKILL.md',
    body,
    lines: overrides.lines ?? body.split('\n')
  };
}

describe('behavior — Theme K loadStrategy rules', () => {
  it('when an on-demand reference declares a fallback in either form, should pass', () => {
    // given: two on-demand bodies using each accepted fallback declaration
    // when: the on-demand fallback enforcer runs
    // then: both return no hits
    const withArrow = makeRef('# R\nloadStrategy: on-demand\n> Fallback: inline copy\n');
    const withBold = makeRef('# R\nLOADSTRATEGY: ON-DEMAND\n**Fallback**: inline copy\n');
    expect(lintLoadStrategyOnDemandFallback(withArrow)).toEqual([]);
    expect(lintLoadStrategyOnDemandFallback(withBold)).toEqual([]);
  });

  it('when an on-demand reference lacks a fallback, should report one hit', () => {
    // given: an on-demand body with no fallback declaration
    // when: the on-demand fallback enforcer runs
    // then: one hit with the fallback catalog id at line 1
    const hits = lintLoadStrategyOnDemandFallback(makeRef('# R\nloadStrategy: on-demand\n'));
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      catalogId: 'rl-ref-loadstrategy-on-demand-fallback-001',
      line: 1
    });
  });

  it('when a reference is not on-demand, should skip the fallback rule', () => {
    // given: a reference declaring loadStrategy always and no fallback
    // when: the on-demand fallback enforcer runs
    // then: it returns no hits
    expect(lintLoadStrategyOnDemandFallback(makeRef('loadStrategy: always\n'))).toEqual([]);
  });

  it('when an always reference runs I/O near the top, should report the trimmed line', () => {
    // given: an always body with an indented git command within the probe window
    // when: the always-cacheable enforcer runs
    // then: one hit names the trimmed I/O line
    const hits = lintLoadStrategyAlwaysCacheable(makeRef('loadStrategy: always\n  git status\n'));
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      catalogId: 'rl-ref-loadstrategy-always-cacheable-001',
      line: 1,
      matchedText: '(I/O pattern at top of file: git status)'
    });
  });

  it('when an always reference has no early I/O or only late I/O, should pass', () => {
    // given: one always body without I/O and one whose npm line is past line 20
    // when: the always-cacheable enforcer runs
    // then: both return no hits
    const clean = makeRef('loadStrategy: always\n# notes only\n');
    const filler = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n');
    const lateIo = makeRef(`loadStrategy: always\n${filler}\nnpm install pkg\n`);
    expect(lintLoadStrategyAlwaysCacheable(clean)).toEqual([]);
    expect(lintLoadStrategyAlwaysCacheable(lateIo)).toEqual([]);
    expect(lintLoadStrategyAlwaysCacheable(makeRef('plain body\n'))).toEqual([]);
  });
});

describe('behavior — Theme M inline shell rules', () => {
  it('when shell patterns match, should report hits at the matched line', () => {
    // given: bodies containing heredoc, sudo, curl-pipe-bash and fake prompts
    // when: each matching enforcer runs
    // then: each hit points at line 2 where the pattern appears
    expect(lintNoBashHeredoc(makeRef('intro\ncat <<EOF\n'))[0]).toMatchObject({ line: 2 });
    expect(lintNoSudo(makeRef('intro\nsudo rm -rf tmp\n'))[0]).toMatchObject({ line: 2 });
    expect(lintNoCurlPipeBash(makeRef('intro\ncurl https://x | bash\n'))[0]).toMatchObject({
      line: 2
    });
    expect(lintNoFakePrompt(makeRef('intro\n  $ fake run\n'))[0]).toMatchObject({ line: 2 });
    expect(lintNoChmod777(makeRef('intro\nchmod 777 file\n'))[0]).toMatchObject({ line: 2 });
  });

  it('when shell patterns are absent, should return no hits', () => {
    // given: a safe body without any forbidden shell pattern
    // when: each inline-shell enforcer runs
    // then: every enforcer returns an empty list
    const ref = makeRef('# Guide\nUse plain commands safely.\n');
    expect(lintNoBashHeredoc(ref)).toEqual([]);
    expect(lintNoSudo(ref)).toEqual([]);
    expect(lintNoCurlPipeBash(ref)).toEqual([]);
    expect(lintNoFakePrompt(ref)).toEqual([]);
    expect(lintNoChmod777(ref)).toEqual([]);
  });

  it('when lines array omits the matching body line, should fall back to line 1', () => {
    // given: matching bodies paired with an empty lines array
    // when: each single-hit enforcer runs
    // then: every hit reports line 1
    expect(lintNoBashHeredoc(makeRef('cat <<EOF', { lines: [] }))[0]?.line).toBe(1);
    expect(lintNoSudo(makeRef('sudo ls', { lines: [] }))[0]?.line).toBe(1);
    expect(lintNoCurlPipeBash(makeRef('curl x | bash', { lines: [] }))[0]?.line).toBe(1);
    expect(lintNoFakePrompt(makeRef('$ fake', { lines: [] }))[0]?.line).toBe(1);
    expect(lintNoChmod777(makeRef('chmod 777 x', { lines: [] }))[0]?.line).toBe(1);
  });
});

describe('behavior — Theme N/O code blocks, paths and numbers', () => {
  it('when a fenced block has no language tag, should report its opening line', () => {
    // given: a body with one typed block followed by one untyped block
    // when: the code-block language enforcer runs
    // then: only the untyped block is flagged at its opening line
    const body = '# Title\n```ts\nconst ok = 1;\n```\n```\nno lang\n```\n';
    const hits = lintCodeBlockLanguage(makeRef(body));
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      catalogId: 'rl-ref-code-block-language-declared-001',
      line: 5
    });
  });

  it('when there are no fenced blocks, should return no language hits', () => {
    // given: a plain body without fences
    // when: the code-block language enforcer runs
    // then: it returns no hits
    expect(lintCodeBlockLanguage(makeRef('plain text\n'))).toEqual([]);
  });

  it('when absolute paths appear as Windows, Unix or both, should report each kind', () => {
    // given: bodies with a Windows path, a Unix path, both and neither
    // when: the absolute-path enforcer runs
    // then: each kind contributes one hit with its own matched text
    const win = lintNoAbsolutePaths(makeRef('path C:\\Users\\me\n'));
    expect(win).toHaveLength(1);
    expect(win[0]?.matchedText).toBe('(Windows absolute path found)');
    const unix = lintNoAbsolutePaths(makeRef('bin /usr/local/bin/tool\n'));
    expect(unix).toHaveLength(1);
    expect(unix[0]?.matchedText).toBe('(Unix absolute path found)');
    const both = lintNoAbsolutePaths(makeRef('C:\\Temp\\a /usr/bin/tool\n'));
    expect(both).toHaveLength(2);
    expect(lintNoAbsolutePaths(makeRef('plain /usr/lib/tool\n'))).toEqual([]);
  });

  it('when path matches are missing from lines, should fall back to line 1 for both kinds', () => {
    // given: a body containing both path kinds but an empty lines array
    // when: the absolute-path enforcer runs
    // then: both hits report line 1
    const hits = lintNoAbsolutePaths(makeRef('C:\\Temp\\a /usr/bin/tool', { lines: [] }));
    expect(hits).toHaveLength(2);
    expect(hits.map((h) => h.line)).toEqual([1, 1]);
  });

  it('when fenced blocks contain or omit 3+ digit numbers, should flag only matching blocks', () => {
    // given: one block with a short number and one block with a magic number
    // when: the magic-number enforcer runs
    // then: only the second block yields a hit at the number line
    const body = '# T\n```ts\nconst a = 42;\n```\n```\nconst b = 12345;\n```\n';
    const hits = lintNoMagicNumbers(makeRef(body));
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      catalogId: 'rl-ref-no-magic-numbers-001',
      line: 6,
      matchedText: '(magic number 12345 in code block)'
    });
    expect(lintNoMagicNumbers(makeRef('no fences 12345\n'))).toEqual([]);
  });
});

describe('behavior — Theme P citation and size rules', () => {
  it('when the skill names the reference or links to it, should consider it cited', () => {
    // given: one skill body naming the reference and one linking under references/
    // when: the citation enforcer runs
    // then: both return no hits
    const ref = makeRef('# R\nplain\n', { name: 'guide.md' });
    expect(lintSkillCitesEveryReference(ref, makeSkill('# S\nsee guide.md\n'))).toEqual([]);
    expect(
      lintSkillCitesEveryReference(ref, makeSkill('# S\nsee ./references/guide.md\n'))
    ).toEqual([]);
  });

  it('when the reference links back to SKILL.md, should consider it cited', () => {
    // given: a reference body containing ../SKILL.md and one containing SKILL.md#
    // when: the citation enforcer runs against an unrelated skill body
    // then: both return no hits
    const skill = makeSkill('# S\nunrelated\n');
    const back = makeRef('# R\nsee ../SKILL.md\n', { name: 'guide.md' });
    const anchor = makeRef('# R\nsee SKILL.md#section\n', { name: 'guide.md' });
    expect(lintSkillCitesEveryReference(back, skill)).toEqual([]);
    expect(lintSkillCitesEveryReference(anchor, skill)).toEqual([]);
  });

  it('when neither skill nor reference cites the other, should report the uncited reference', () => {
    // given: a skill and reference with no cross-reference
    // when: the citation enforcer runs
    // then: one hit names the reference and its parent skill
    const hits = lintSkillCitesEveryReference(
      makeRef('# R\nplain\n', { name: 'guide.md' }),
      makeSkill('# S\nunrelated\n')
    );
    expect(hits).toHaveLength(1);
    expect(hits[0]?.matchedText).toBe('(uncited reference guide.md in skill peaks-test)');
  });

  it('when a reference exceeds 5KB, should require an on-demand strategy', () => {
    // given: a 5121-byte body with no strategy, one with always, and one with on-demand
    // when: the size matcher runs on each
    // then: only the on-demand body passes
    const big = 'x'.repeat(5121);
    expect(lintLoadStrategyMatchesSize(makeRef(big))).toHaveLength(1);
    expect(lintLoadStrategyMatchesSize(makeRef(`${big}\nloadStrategy: always`))).toHaveLength(1);
    expect(lintLoadStrategyMatchesSize(makeRef(`${big}\nloadStrategy: ON-DEMAND`))).toEqual([]);
  });

  it('when a body is exactly 5KB or smaller, should pass without a strategy', () => {
    // given: a body of exactly 5120 bytes
    // when: the size matcher runs
    // then: it returns no hits
    expect(lintLoadStrategyMatchesSize(makeRef('x'.repeat(5120)))).toEqual([]);
  });
});

describe('render — hit output shape', () => {
  it('when a missing fallback is reported, should expose all five hit fields', () => {
    // given: an on-demand reference without fallback
    // when: the fallback enforcer builds its hit
    // then: the hit carries catalog id, rule, file, line and matched text
    const ref = makeRef('loadStrategy: on-demand\n');
    expect(lintLoadStrategyOnDemandFallback(ref)).toEqual([
      {
        catalogId: 'rl-ref-loadstrategy-on-demand-fallback-001',
        rule: 'loadStrategy: on-demand references must declare a fallback path',
        file: ref.path,
        line: 1,
        matchedText: '(missing `> Fallback:` or `**Fallback**:` declaration)'
      }
    ]);
  });

  it('when multiple absolute paths match, should preserve Windows-then-Unix ordering', () => {
    // given: a body containing both path kinds
    // when: the absolute-path enforcer returns hits
    // then: Windows is reported before Unix
    const hits = lintNoAbsolutePaths(makeRef('C:\\Temp\\a /usr/bin/tool\n'));
    expect(hits.map((h) => h.catalogId)).toEqual([
      'rl-ref-no-absolute-paths-001',
      'rl-ref-no-absolute-paths-001'
    ]);
    expect(hits.map((h) => h.matchedText)).toEqual([
      '(Windows absolute path found)',
      '(Unix absolute path found)'
    ]);
  });
});

describe('integration — readReferenceFiles', () => {
  it('when references exist with LF and CRLF line endings, should read and split them', () => {
    // given: a temp skills root holding one LF and one CRLF reference
    // when: readReferenceFiles requests present, missing and CRLF names
    // then: missing is skipped and the present files carry their bodies and lines
    const root = makeTempDir();
    const dir = join(root, 'peaks-demo', 'references');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'plain.md'), '# Plain\nbody\n', 'utf8');
    writeFileSync(join(dir, 'crlf.md'), 'one\r\ntwo', 'utf8');

    const out = readReferenceFiles(root, 'peaks-demo', ['plain.md', 'absent.md', 'crlf.md']);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({
      skill: 'peaks-demo',
      name: 'plain.md',
      path: join(dir, 'plain.md'),
      body: '# Plain\nbody\n',
      lines: ['# Plain', 'body', '']
    });
    expect(out[1]?.lines).toEqual(['one', 'two']);
  });

  it('when the references directory is missing, should return an empty list', () => {
    // given: a temp root with no skill references directory
    // when: readReferenceFiles is called
    // then: it returns an empty array without throwing
    const root = makeTempDir();
    expect(readReferenceFiles(root, 'absent-skill', ['a.md'])).toEqual([]);
  });
});

describe('a11y — human-readable rule text', () => {
  it('when rules fire, should name the offending pattern in matched text', () => {
    // given: references violating the size, magic-number and shell rules
    // when: the enforcers run
    // then: each matched text explains what was found
    expect(lintLoadStrategyMatchesSize(makeRef('x'.repeat(5121)))[0]?.matchedText).toContain(
      'loadStrategy must be `on-demand`'
    );
    expect(lintNoChmod777(makeRef('chmod 777 x'))[0]?.matchedText).toBe(
      '(chmod 777 found — security red flag)'
    );
    expect(lintNoSudo(makeRef('sudo ls'))[0]?.matchedText).toBe('(sudo command found)');
  });

  it('when a fenced block is untyped, should explain the missing language tag', () => {
    // given: an untyped fenced block
    // when: the code-block language enforcer runs
    // then: the matched text explains the untyped block
    const hits = lintCodeBlockLanguage(makeRef('```\ncode\n```\n'));
    expect(hits[0]?.rule).toBe('every fenced block has a language tag');
    expect(hits[0]?.matchedText).toContain('untyped fenced code block');
  });
});
