// packages/peaks-loop-mut/tests/ecc-coding-context.test.ts
//
// Dynamic ECC coding-capability selection and bounded block composition:
// language/framework detection (files, explicit languages, project markers),
// rule/agent/skill selection from the installed ecc-universal package, the
// honest unavailableAgents list, and the maxBytes truncation contract.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  ECC_FRAMEWORK_CAPABILITIES,
  ECC_LANGUAGE_CAPABILITIES,
  buildEccCodingContextBlock,
  resolveEccCodingContext
} from '../src/index.js';

const FULL_CONTEXT_MAX_BYTES = 100 * 1000;
const DEFAULT_ECC_CODING_MAX_BYTES = 48000;
const SMALL_MAX_BYTES = 1000;
const TINY_MAX_BYTES = 100;
const EXPECTED_TYPESCRIPT_RULE_COUNT = 8;

const tempDirs: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeFile(root: string, rel: string, body: string): void {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, 'utf8');
}

function reactProject(): string {
  const root = tempDir('ecc-coding-react-');
  writeFile(
    root,
    'package.json',
    JSON.stringify({
      name: 'fixture',
      dependencies: { react: '18.3.1', 'react-dom': '18.3.1' }
    })
  );
  return root;
}

function fixtureEccRoot(): string {
  const root = tempDir('ecc-coding-fixture-');
  writeFile(root, 'rules/common/coding-style.md', '# Common style\nCOMMON_BODY');
  writeFile(root, 'rules/typescript/coding-style.md', '# TS style\nTS_BODY');
  writeFile(
    root,
    'agents/typescript-reviewer.md',
    '---\nname: typescript-reviewer\ndescription: fixture\n---\n# TS reviewer\nREVIEWER_BODY'
  );
  return root;
}

function requireResult(result: ReturnType<typeof resolveEccCodingContext>) {
  if (result === null) throw new Error('expected an ECC coding context result');
  return result;
}

function tsxReactResult(overrides: { maxBytes?: number } = {}) {
  return requireResult(
    resolveEccCodingContext({ files: ['src/App.tsx'], projectRoot: reactProject(), ...overrides })
  );
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('Scenario: behavior — TSX file in a React project', () => {
  it('when a TSX file is in a React project, should combine common, typescript and react capabilities', () => {
    // given: a React project root and one TSX source file
    // when: the coding context is resolved with a budget that fits rules and agent bodies
    const result = tsxReactResult({ maxBytes: FULL_CONTEXT_MAX_BYTES });
    // then: languages/frameworks, common + language + framework rules, agents and skills are selected
    expect(result.languages).toContain('typescript');
    expect(result.frameworks).toContain('react');
    expect(result.rules).toContain('rules/common/coding-style.md');
    expect(result.rules).toContain('rules/typescript/coding-style.md');
    expect(result.rules).toContain('rules/react/coding-style.md');
    expect(result.rules.some((rule) => rule.endsWith('/hooks.md'))).toBe(false);
    expect(result.agents).toEqual([
      'typescript-reviewer',
      'react-reviewer',
      'react-build-resolver'
    ]);
    expect(result.unavailableAgents).toEqual([]);
    expect(result.skills.map((skill) => skill.name)).toEqual(
      expect.arrayContaining(['react-patterns', 'react-testing', 'react-performance'])
    );
    expect(result.skills.find((skill) => skill.name === 'react-patterns')).toMatchObject({
      path: 'skills/react-patterns/SKILL.md',
      heading: '# React Patterns'
    });
  });
});

describe('Scenario: behavior — TSX block composition and default budget', () => {
  it('when a TSX file is in a React project, should compose the bounded block without frontmatter', () => {
    // given: a React project root and one TSX source file
    // when: the coding context is resolved with a budget that fits rules and agent bodies
    const result = tsxReactResult({ maxBytes: FULL_CONTEXT_MAX_BYTES });
    // then: the block carries the rule and agent sections, strips frontmatter and stays untruncated
    expect(result.block).toContain('## ECC coding capabilities (auto-selected)');
    expect(result.block).toContain('#### rules/common/coding-style.md');
    expect(result.block).toContain('#### rules/typescript/coding-style.md');
    expect(result.block).toContain('#### rules/react/coding-style.md');
    expect(result.block).toContain('#### typescript-reviewer');
    expect(result.block).toContain('#### react-reviewer');
    expect(result.block).toContain('#### react-build-resolver');
    expect(result.block).toContain('## Prompt Defense Baseline');
    expect(result.block).not.toContain('name: typescript-reviewer');
    expect(result.bytes).toBe(Buffer.byteLength(result.block, 'utf8'));
    expect(result.truncated).toBe(false);
  });

  it('when TSX is resolved with the default budget, should inline all agent bodies before the rules', () => {
    // given: a React project root and one TSX source file, with no explicit maxBytes
    // when: the coding context is resolved at the default 48000-byte budget
    const result = tsxReactResult();
    // then: every selected agent body is inlined ahead of the rules within budget
    expect(result.block).toContain('You are a senior TypeScript engineer');
    expect(result.block).toContain('You are a senior React engineer');
    expect(result.block).toContain('You are an expert React build error resolution specialist');
    expect(result.block.indexOf('### ECC agents')).toBeLessThan(
      result.block.indexOf('### ECC rules')
    );
    expect(result.bytes).toBeLessThanOrEqual(DEFAULT_ECC_CODING_MAX_BYTES);
    expect(result.bytes).toBe(Buffer.byteLength(result.block, 'utf8'));
  });
});

describe('Scenario: behavior — language and file selection', () => {
  it('when a python file is analyzed without a project root, should select python rules and python-reviewer only', () => {
    // given: one python file and no project root
    // when: the coding context is resolved
    const result = requireResult(resolveEccCodingContext({ files: ['app/main.py'] }));
    // then: only the python capability is combined with the common rules
    expect(result.languages).toEqual(['python']);
    expect(result.frameworks).toEqual([]);
    expect(result.rules).toContain('rules/common/coding-style.md');
    expect(result.rules).toContain('rules/python/coding-style.md');
    expect(result.rules.some((rule) => rule.startsWith('rules/react/'))).toBe(false);
    expect(result.rules.some((rule) => rule.startsWith('rules/typescript/'))).toBe(false);
    expect(result.agents).toContain('python-reviewer');
    expect(result.agents).not.toContain('typescript-reviewer');
    expect(result.block).toContain('#### python-reviewer');
  });

  it('when a python file sits in a React project, should drop react frameworks and agents', () => {
    // given: a React project root and one python source file
    const projectRoot = reactProject();
    // when: the coding context is resolved for the python file
    const result = requireResult(resolveEccCodingContext({ files: ['src/x.py'], projectRoot }));
    // then: only python applies; react is filtered out as incompatible
    expect(result.languages).toEqual(['python']);
    expect(result.frameworks).toEqual([]);
    expect(result.agents).toEqual(['python-reviewer']);
    expect(result.rules.some((rule) => rule.startsWith('rules/react/'))).toBe(false);
  });

  it('when only an unrouted file is given, should return no block', () => {
    // given: a markdown file with no routed language
    // when: the coding context is resolved
    const result = resolveEccCodingContext({ files: ['README.md'] });
    // then: there is no block to inject
    expect(result).toBeNull();
    expect(buildEccCodingContextBlock({ files: ['README.md'] })).toBeNull();
  });

  it('when a language has no ECC capability entry, should still include the common rules', () => {
    // given: an explicit language outside the ECC capability map
    // when: the coding context is resolved
    const result = requireResult(resolveEccCodingContext({ languages: ['zig'] }));
    // then: common rules apply and no language-specific path or agent is claimed
    expect(result.languages).toEqual(['zig']);
    expect(result.rules).toContain('rules/common/coding-style.md');
    expect(result.rules.every((rule) => rule.startsWith('rules/common/'))).toBe(true);
    expect(result.agents).toEqual([]);
  });

  it('when explicit languages are supplied without files, should resolve that language', () => {
    // given: only an explicit language override
    // when: the coding context is resolved
    const result = requireResult(resolveEccCodingContext({ languages: ['python'] }));
    // then: python rules and its reviewer are selected
    expect(result.languages).toEqual(['python']);
    expect(result.rules).toContain('rules/python/coding-style.md');
    expect(result.agents).toContain('python-reviewer');
  });
});

describe('Scenario: behavior — project marker detection', () => {
  it('when project markers exist without files or languages, should detect typescript and react', () => {
    // given: a project directory with tsconfig.json and a React package.json
    const projectRoot = tempDir('ecc-coding-markers-');
    writeFile(projectRoot, 'tsconfig.json', '{}');
    writeFile(
      projectRoot,
      'package.json',
      JSON.stringify({ name: 'fixture', dependencies: { react: '18.3.1' } })
    );
    // when: the coding context is resolved from the project root alone
    const result = requireResult(resolveEccCodingContext({ projectRoot }));
    // then: typescript and react capabilities are selected
    expect(result.languages).toEqual(['typescript']);
    expect(result.frameworks).toEqual(['react']);
    expect(result.rules).toContain('rules/typescript/coding-style.md');
    expect(result.rules).toContain('rules/react/coding-style.md');
  });

  it('when a python manifest names django, should detect python and the django framework', () => {
    // given: a project with only requirements.txt naming Django
    const projectRoot = tempDir('ecc-coding-python-');
    writeFile(projectRoot, 'requirements.txt', 'Django==4.2\n');
    // when: the coding context is resolved from the project root alone
    const result = requireResult(resolveEccCodingContext({ projectRoot }));
    // then: python + django rules and agents are selected
    expect(result.languages).toEqual(['python']);
    expect(result.frameworks).toEqual(['django']);
    expect(result.agents).toEqual(
      expect.arrayContaining(['python-reviewer', 'django-reviewer', 'django-build-resolver'])
    );
  });

  it('when no project root is given, should derive framework hints from file extensions', () => {
    // given: TSX, CSS, Vue and ArkTS files with no project root
    const files = ['src/App.tsx', 'src/App.css', 'src/App.vue', 'entry.ets'];
    // when: the coding context is resolved
    const result = requireResult(resolveEccCodingContext({ files }));
    // then: extension hints add react, web, vue and arkts frameworks
    expect(result.frameworks).toEqual(expect.arrayContaining(['react', 'web', 'vue', 'arkts']));
    expect(ECC_LANGUAGE_CAPABILITIES['typescript']?.agents).toContain('typescript-reviewer');
    expect(ECC_FRAMEWORK_CAPABILITIES['react']?.ruleDirs).toContain('react');
  });
});

describe('Scenario: integration — ECC package filtering and budget', () => {
  it('when the ECC fixture lacks an agent file, should list it unavailable without throwing', () => {
    // given: a fake ECC root with typescript-reviewer but no react agents
    const eccRoot = fixtureEccRoot();
    // when: a TSX file resolves against that root
    const result = requireResult(resolveEccCodingContext({ files: ['src/App.tsx'], eccRoot }));
    // then: the missing agents are reported and the existing bodies are in the block
    expect(result.agents).toEqual(['typescript-reviewer']);
    expect(result.unavailableAgents).toEqual(['react-reviewer', 'react-build-resolver']);
    expect(result.block).toContain('#### rules/typescript/coding-style.md');
    expect(result.block).toContain('TS_BODY');
    expect(result.block).toContain('REVIEWER_BODY');
  });

  it('when maxBytes is small, should truncate within the budget and name the full-text path', () => {
    // given: a React project and a tight byte budget
    // when: the coding context is resolved with a small maxBytes
    const result = tsxReactResult({ maxBytes: SMALL_MAX_BYTES });
    // then: the block stays within budget, is marked truncated and starts with the agent body
    expect(result.truncated).toBe(true);
    expect(result.bytes).toBeLessThanOrEqual(SMALL_MAX_BYTES);
    expect(result.bytes).toBe(Buffer.byteLength(result.block, 'utf8'));
    expect(result.block).toContain('### ECC agents');
    expect(result.block).toContain('#### typescript-reviewer');
    expect(result.block).toMatch(
      /\.\.\.\[truncated: read agents\/typescript-reviewer\.md for the full text\]/
    );
    expect(result.rules).toContain('rules/react/coding-style.md');
  });

  it('when a typescript-only file uses the default budget, should fit all rules and the agent untruncated', () => {
    // given: a single TS file with no project root and no explicit maxBytes
    const result = requireResult(resolveEccCodingContext({ files: ['src/a.ts'] }));
    // then: all 8 rules and the typescript-reviewer body fit without truncation
    expect(result.rules).toHaveLength(EXPECTED_TYPESCRIPT_RULE_COUNT);
    expect(result.rules).toContain('rules/typescript/testing.md');
    expect(result.agents).toEqual(['typescript-reviewer']);
    expect(result.block).toContain('You are a senior TypeScript engineer');
    expect(result.truncated).toBe(false);
    expect(result.bytes).toBeLessThanOrEqual(DEFAULT_ECC_CODING_MAX_BYTES);
  });

  it('when maxBytes is smaller than the header, should still cap the block at the budget', () => {
    // given: a React project and a budget below the header size
    // when: the coding context is resolved with maxBytes 100
    const result = tsxReactResult({ maxBytes: TINY_MAX_BYTES });
    // then: the block never exceeds the budget and reports truncation
    expect(result.truncated).toBe(true);
    expect(result.bytes).toBeLessThanOrEqual(TINY_MAX_BYTES);
    expect(result.bytes).toBe(Buffer.byteLength(result.block, 'utf8'));
  });
});
