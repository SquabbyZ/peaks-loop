// packages/peaks-loop-mut/tests/ocr-ecc-review-dynamic.test.ts
//
// OCR + ECC dynamic language-reviewer selection: OCR languages are mapped to
// ECC language reviewers and composed per agent, with a code-reviewer fallback
// when a language has no mapped reviewer.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  ECC_REVIEWER_BY_LANGUAGE,
  buildOcrEccReviewPrompt,
  resolveOcrEccReviewerPlan,
  type OcrEccReviewPromptError
} from '../src/services/agent/review/index.js';
import { type DelegatePacket } from '../src/services/agent/ocr/index.js';

const AGENT_TEXT = '# ECC code reviewer\nCheck correctness and error handling.';
const TS_AGENT_TEXT = '# ECC typescript reviewer\nCheck TypeScript types and narrowing.';
const PY_AGENT_TEXT = '# ECC python reviewer\nCheck Python typing and exception handling.';

function selectedFile(
  path: string,
  language: DelegatePacket['selected_files'][number]['language']
) {
  return { path, status: 'modified', insertions: 1, deletions: 0, language, pattern: null };
}

function multiLanguagePacket(): DelegatePacket {
  return packetWith({
    selected_files: [
      selectedFile('src/a.ts', 'typescript'),
      selectedFile('py/b.py', 'python'),
      selectedFile('src/c.ts', 'typescript')
    ],
    detection: {
      languages: ['typescript', 'python'],
      changed_file_count: 3,
      unsupported_files: []
    }
  });
}

const BASE_PACKET: DelegatePacket = {
  schema_version: '1',
  mode: 'delegate',
  state: 'awaiting-envelope',
  findings: null,
  rid: 'ocr-ecc-v06',
  session: '2026-12-28-session-969edb',
  git: { from: 'main', to: 'HEAD', commit: null },
  detection: {
    languages: ['typescript'],
    changed_file_count: 2,
    unsupported_files: ['README.md']
  },
  cost: {
    total_files: 2,
    reviewable_count: 1,
    excluded_count: 1,
    total_insertions: 12,
    total_deletions: 3
  },
  selected_files: [
    {
      path: 'src/a.ts',
      status: 'modified',
      insertions: 12,
      deletions: 3,
      language: 'typescript',
      pattern: '**/*.ts'
    }
  ],
  excluded_files: [
    {
      path: 'README.md',
      status: 'modified',
      insertions: 1,
      deletions: 0,
      exclude_reason: 'unsupported_ext'
    }
  ],
  rules: [
    {
      group_id: 1,
      source: 'system',
      pattern: '**/*.ts',
      files: ['src/a.ts'],
      rule: '#### Dead Code\n- Remove unused declarations'
    }
  ],
  warnings: [],
  raw_output: null
};

function packetWith(overrides: Partial<DelegatePacket> = {}): DelegatePacket {
  return { ...BASE_PACKET, ...overrides };
}

let dir = '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ocr-ecc-review-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function materializeAgent(name: string, body: string): string {
  const agentsDir = join(dir, 'agents');
  mkdirSync(agentsDir, { recursive: true });
  writeFileSync(join(agentsDir, `${name}.md`), body, 'utf8');
  return agentsDir;
}

describe('Scenario: behavior — dynamic language reviewer plan', () => {
  it('when reading the language map, should map js to the ts reviewer and leave ruby unmapped', () => {
    // given: the deterministic language -> ECC reviewer mapping
    // when: several OCR languages are looked up
    // then: js shares the ts reviewer, sql uses database-reviewer, ruby has none
    expect(ECC_REVIEWER_BY_LANGUAGE.typescript).toEqual(['typescript-reviewer']);
    expect(ECC_REVIEWER_BY_LANGUAGE.javascript).toEqual(['typescript-reviewer']);
    expect(ECC_REVIEWER_BY_LANGUAGE.python).toEqual(['python-reviewer']);
    expect(ECC_REVIEWER_BY_LANGUAGE.sql).toEqual(['database-reviewer']);
    expect(ECC_REVIEWER_BY_LANGUAGE.ruby).toBeUndefined();
  });

  it('when ts and python agents are materialized, should merge languages per agent without duplicates', () => {
    // given: a ts+python packet with two ts files and both language reviewers
    // when: resolveOcrEccReviewerPlan runs
    // then: each agent carries its deduplicated languages in first-seen order
    materializeAgent('typescript-reviewer', TS_AGENT_TEXT);
    const agentsDir = materializeAgent('python-reviewer', PY_AGENT_TEXT);
    const plan = resolveOcrEccReviewerPlan({
      packet: multiLanguagePacket(),
      dirOverride: agentsDir
    });

    expect(plan.languages).toEqual(['typescript', 'python']);
    expect(plan.unmatchedLanguages).toEqual([]);
    expect(plan.agents).toEqual([
      { name: 'typescript-reviewer', languages: ['typescript'] },
      { name: 'python-reviewer', languages: ['python'] }
    ]);
  });

  it('when no selected file names a language, should fall back to the detected languages', () => {
    // given: a packet whose selected files carry no language but detection does
    // when: resolveOcrEccReviewerPlan runs with the python reviewer materialized
    // then: the python reviewer is chosen from the detected language
    const agentsDir = materializeAgent('python-reviewer', PY_AGENT_TEXT);
    const packet = packetWith({
      detection: { languages: ['python'], changed_file_count: 1, unsupported_files: [] },
      selected_files: []
    });
    const plan = resolveOcrEccReviewerPlan({ packet, dirOverride: agentsDir });

    expect(plan.languages).toEqual(['python']);
    expect(plan.agents).toEqual([{ name: 'python-reviewer', languages: ['python'] }]);
  });
});

describe('Scenario: behavior — dynamic language reviewer plan fallback', () => {
  it('when a language has no mapped agent, should attach it to the code-reviewer fallback', () => {
    // given: a ruby file alongside the general code-reviewer agent
    // when: resolveOcrEccReviewerPlan runs
    // then: ruby is unmatched and routed to the fallback reviewer
    const agentsDir = materializeAgent('code-reviewer', AGENT_TEXT);
    const packet = packetWith({
      selected_files: [selectedFile('lib/x.rb', 'ruby')],
      detection: { languages: ['ruby'], changed_file_count: 1, unsupported_files: [] }
    });
    const plan = resolveOcrEccReviewerPlan({ packet, dirOverride: agentsDir });

    expect(plan.unmatchedLanguages).toEqual(['ruby']);
    expect(plan.agents).toEqual([{ name: 'code-reviewer', languages: ['ruby'] }]);
  });

  it('when a language is unmatched and no fallback reviewer exists, should throw ECC_AGENT_UNKNOWN', () => {
    // given: a ruby file and only the python reviewer materialized
    // when: resolveOcrEccReviewerPlan runs
    // then: it fails closed naming the unmatched language
    const agentsDir = materializeAgent('python-reviewer', PY_AGENT_TEXT);
    const packet = packetWith({
      selected_files: [selectedFile('lib/x.rb', 'ruby')],
      detection: { languages: ['ruby'], changed_file_count: 1, unsupported_files: [] }
    });
    expect(() => resolveOcrEccReviewerPlan({ packet, dirOverride: agentsDir })).toThrow(/ruby/);
    try {
      resolveOcrEccReviewerPlan({ packet, dirOverride: agentsDir });
    } catch (error) {
      expect((error as OcrEccReviewPromptError).code).toBe('ECC_AGENT_UNKNOWN');
    }
  });
});

describe('Scenario: behavior — buildOcrEccReviewPrompt dynamic reviewers', () => {
  it('when a ts+python packet has both language reviewers, should compose both bodies and routing', () => {
    // given: a ts+python packet with typescript-reviewer and python-reviewer materialized
    // when: buildOcrEccReviewPrompt runs without an explicit agent
    // then: both bodies, both routing lines, and the agent plan are carried
    materializeAgent('typescript-reviewer', TS_AGENT_TEXT);
    const agentsDir = materializeAgent('python-reviewer', PY_AGENT_TEXT);
    const result = buildOcrEccReviewPrompt({
      packet: multiLanguagePacket(),
      dirOverride: agentsDir
    });

    expect(result.prompt).toContain('# Code review (OCR delegation + ECC reviewers)');
    expect(result.prompt).toContain('## Review routing');
    expect(result.prompt).toContain('- typescript: src/a.ts, src/c.ts -> typescript-reviewer');
    expect(result.prompt).toContain('- python: py/b.py -> python-reviewer');
    expect(result.prompt).toContain('### typescript-reviewer');
    expect(result.prompt).toContain(TS_AGENT_TEXT);
    expect(result.prompt).toContain('### python-reviewer');
    expect(result.prompt).toContain(PY_AGENT_TEXT);
    expect(result.agents).toEqual([
      { name: 'typescript-reviewer', languages: ['typescript'] },
      { name: 'python-reviewer', languages: ['python'] }
    ]);
    expect(result.languages).toEqual(['typescript', 'python']);
    expect(result.unmatchedLanguages).toEqual([]);
    expect(result.bytes).toBe(Buffer.byteLength(result.prompt, 'utf8'));
  });

  it('when only code-reviewer is materialized for a ts packet, should compose the fallback', () => {
    // given: a ts packet and only the generic code-reviewer materialized
    // when: buildOcrEccReviewPrompt runs dynamically
    // then: ts routes to the fallback agent and is reported unmatched
    const agentsDir = materializeAgent('code-reviewer', AGENT_TEXT);
    const result = buildOcrEccReviewPrompt({ packet: packetWith(), dirOverride: agentsDir });

    expect(result.prompt).toContain('### code-reviewer');
    expect(result.prompt).toContain(AGENT_TEXT);
    expect(result.prompt).toContain('- typescript: src/a.ts -> code-reviewer');
    expect(result.unmatchedLanguages).toEqual(['typescript']);
  });
});

describe('Scenario: behavior — buildOcrEccReviewPrompt dynamic reviewers override', () => {
  it('when an explicit agentName is passed, should compose only that single agent', () => {
    // given: both language reviewers materialized and an explicit python reviewer
    // when: buildOcrEccReviewPrompt runs with agentName
    // then: only the named agent body is composed, not the dynamic set
    materializeAgent('typescript-reviewer', TS_AGENT_TEXT);
    const agentsDir = materializeAgent('python-reviewer', PY_AGENT_TEXT);
    const result = buildOcrEccReviewPrompt({
      packet: multiLanguagePacket(),
      agentName: 'python-reviewer',
      dirOverride: agentsDir
    });

    expect(result.prompt).toContain(PY_AGENT_TEXT);
    expect(result.prompt).not.toContain(TS_AGENT_TEXT);
    expect(result.agents).toEqual([
      { name: 'python-reviewer', languages: ['typescript', 'python'] }
    ]);
    expect(result.unmatchedLanguages).toEqual([]);
  });

  it('when a resolved language reviewer has an empty body, should throw ECC_AGENT_EMPTY', () => {
    // given: a python packet whose python-reviewer body is blank
    // when: buildOcrEccReviewPrompt runs dynamically
    // then: it refuses the empty resolved body
    const agentsDir = materializeAgent('python-reviewer', '  \n');
    const packet = packetWith({
      selected_files: [selectedFile('py/b.py', 'python')],
      detection: { languages: ['python'], changed_file_count: 1, unsupported_files: [] }
    });
    try {
      buildOcrEccReviewPrompt({ packet, dirOverride: agentsDir });
    } catch (error) {
      expect((error as OcrEccReviewPromptError).code).toBe('ECC_AGENT_EMPTY');
    }
  });
});
