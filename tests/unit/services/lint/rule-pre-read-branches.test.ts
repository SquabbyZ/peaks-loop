// tests/unit/services/lint/rule-pre-read-branches.test.ts
//
// Branch coverage for the rule pre-read: empty-reason tool detection fallback,
// file-set normalization edge inputs, the empty file set, duplicate delegate
// groups, the real (seam-less) ocr invocation success/failure paths, the
// default curated-root lookup and the all-resolved reason.
//
// Dimensions covered:
//   - behavior:    layer selection and normalization branches
//   - render:      the emitted EffectiveRule shape and de-duplication
//   - integration: temp projects plus mocked process boundaries
//   - a11y:        the reason text naming a failed layer

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

declareDimensions('tests/unit/services/lint/rule-pre-read-branches.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Detection = {
  tools: Array<{ name: string; declaredBy: string; command: string }>;
  reason: string;
  problems: string[];
};

type OcrInvocation =
  | { ok: true; stdout: string; stderr: string }
  | { ok: false; state: 'ocr18-missing'; rawOutput: string };

type CuratedRoot = { ok: true; path: string } | { ok: false; reason: string };

const mocks = vi.hoisted(() => ({
  detection: null as Detection | null,
  ocrInvocation: null as OcrInvocation | null,
  curatedRoot: null as CuratedRoot | null
}));

vi.mock('../../../../src/services/lint/project-lint-tool-detection.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/lint/project-lint-tool-detection.js')
    >();
  return {
    ...actual,
    detectProjectLintTools: (root: string) => mocks.detection ?? actual.detectProjectLintTools(root)
  };
});

vi.mock('../../../../src/services/lint/ocr-multilang-adapter.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/lint/ocr-multilang-adapter.js')>();
  return {
    ...actual,
    invokeOcr: (...args: Parameters<typeof actual.invokeOcr>) =>
      mocks.ocrInvocation ?? actual.invokeOcr(...args)
  };
});

vi.mock('../../../../src/services/lint/curated-rule-reader.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/lint/curated-rule-reader.js')>();
  return {
    ...actual,
    resolveCuratedRulesRoot: () => mocks.curatedRoot ?? actual.resolveCuratedRulesRoot()
  };
});

import {
  NO_LINT_TOOL_REASON,
  RULES_RESOLVED_REASON,
  normalizeFileSet,
  readEffectiveRules
} from '../../../../src/services/lint/rule-pre-read.js';
import type { RulePreReadDeps } from '../../../../src/services/lint/rule-pre-read-types.js';

const roots: string[] = [];

beforeEach(() => {
  mocks.detection = null;
  mocks.ocrInvocation = null;
  mocks.curatedRoot = { ok: false, reason: 'the curated rule sets are not available' };
});

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeProject(files: Readonly<Record<string, string>> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-rule-branches-'));
  roots.push(root);
  for (const [relative, content] of Object.entries(files)) {
    const path = join(root, relative);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, content, 'utf8');
  }
  return root;
}

function makeCuratedDir(): string {
  const root = makeProject();
  const rules = join(root, 'rules');
  mkdirSync(join(rules, 'common'), { recursive: true });
  writeFileSync(join(rules, 'common', 'style.md'), '# Common\n\n- keep it simple\n', 'utf8');
  return rules;
}

function delegateOutput(groups: readonly unknown[]): string {
  return JSON.stringify({ schema_version: '1', groups });
}

function delegateGroup(source: string, pattern: string, rule: string): unknown {
  return { group_id: 1, source, pattern, files: ['src/a.ts'], rule };
}

function deps(overrides: Partial<RulePreReadDeps> = {}): RulePreReadDeps {
  return {
    invokeDelegate: () => ({ ok: true, stdout: delegateOutput([]) }),
    invokeProjectTool: () => ({
      ok: true,
      stdout: JSON.stringify({ rules: { eqeqeq: ['error'] } })
    }),
    resolveCuratedRoot: () => null,
    ...overrides
  };
}

describe('behavior — layer selection and normalization branches', () => {
  it('when no tool is detected, should use the caller reason or fall back to the constant', () => {
    // given: two empty detections, one with an empty reason and one with a custom reason
    // when: the rules are read for the first detection
    // then: the empty reason is replaced by the constant and the custom reason is kept
    const root = makeProject();
    mocks.detection = { tools: [], reason: '', problems: [] };
    const emptyReason = readEffectiveRules(root, ['src/a.ts'], deps());
    mocks.detection = { tools: [], reason: 'custom no-tool reason', problems: [] };
    const customReason = readEffectiveRules(root, ['src/a.ts'], deps());
    expect(emptyReason.reason).toContain(NO_LINT_TOOL_REASON);
    expect(customReason.reason).toContain('custom no-tool reason');
  });

  it('when entries are empty, non-string or root-only, should keep only unique sorted files', () => {
    // given: a mix of empty, non-string, root-only, duplicate and unsorted entries
    // when: the file set is normalized
    // then: only the two real files remain, deduplicated and sorted
    const root = makeProject();
    const normalized = normalizeFileSet(root, [
      '',
      './',
      7 as unknown as string,
      'src\\b.ts',
      './src/a.ts',
      'src/a.ts'
    ]);
    expect(normalized).toEqual(['src/a.ts', 'src/b.ts']);
  });

  it('when the file list is empty, should skip the language channel without a failure reason', () => {
    // given: an empty file list and a delegate seam that would throw if called
    // when: the rules are read
    // then: no language rules or language failure are produced
    const root = makeProject();
    const invokeDelegate = (): never => {
      throw new Error('delegate must not be called for an empty file set');
    };
    const ruleSet = readEffectiveRules(root, [], deps({ invokeDelegate }));
    expect(ruleSet.files).toEqual([]);
    expect(ruleSet.rules.filter((rule) => rule.layer === 'language')).toEqual([]);
    expect(ruleSet.reason).not.toContain('language rule channel');
  });
});

describe('render — emitted rule shape and de-duplication', () => {
  it('when the delegate repeats a source and pattern, should emit that pattern once', () => {
    // given: a delegate that returns the same source+pattern group twice
    // when: the language rules are read
    // then: one rule is emitted with the ocr: source prefix and the first text
    const root = makeProject();
    mocks.detection = { tools: [], reason: 'no tools', problems: [] };
    const invokeDelegate = () => ({
      ok: true as const,
      stdout: delegateOutput([
        delegateGroup('system', '**/*.ts', 'first rule text'),
        delegateGroup('system', '**/*.ts', 'second rule text')
      ])
    });
    const ruleSet = readEffectiveRules(root, ['src/a.ts'], deps({ invokeDelegate }));
    const language = ruleSet.rules.filter((rule) => rule.layer === 'language');
    expect(language).toHaveLength(1);
    expect(language[0]).toEqual({
      layer: 'language',
      source: 'ocr:system',
      pattern: '**/*.ts',
      rule: 'first rule text'
    });
  });
});

describe('integration — process boundaries and all-resolved reason', () => {
  it('when the delegate seam is omitted and ocr fails, should record the channel failure', () => {
    // given: an ocr invocation that reports a missing binary
    // when: the rules are read without an invokeDelegate seam
    // then: the failure state and raw output are named in the reason
    const root = makeProject();
    mocks.detection = { tools: [], reason: 'no tools', problems: [] };
    mocks.ocrInvocation = {
      ok: false,
      state: 'ocr18-missing',
      rawOutput: 'binary not found'
    };
    const ruleSet = readEffectiveRules(root, ['src/a.ts'], { resolveCuratedRoot: () => null });
    expect(ruleSet.reason).toContain('the language rule channel failed');
    expect(ruleSet.reason).toContain('ocr18-missing: binary not found');
  });

  it('when the delegate seam is omitted and ocr succeeds, should read its rule groups', () => {
    // given: an ocr invocation that prints one valid rule group
    // when: the rules are read without an invokeDelegate seam
    // then: the language layer carries the printed group
    const root = makeProject();
    mocks.detection = { tools: [], reason: 'no tools', problems: [] };
    mocks.ocrInvocation = {
      ok: true,
      stdout: delegateOutput([delegateGroup('system', '**/*.py', 'python rule')]),
      stderr: ''
    };
    const ruleSet = readEffectiveRules(root, ['src/a.py'], { resolveCuratedRoot: () => null });
    const language = ruleSet.rules.filter((rule) => rule.layer === 'language');
    expect(language).toHaveLength(1);
    expect(language[0]?.pattern).toBe('**/*.py');
  });

  it('when the curated root seam is omitted, should resolve the default curated root', () => {
    // given: a default curated root holding one common rule
    // when: the rules are read without a resolveCuratedRoot seam
    // then: the curated rule is present and the layer did not report a failure
    const root = makeProject();
    const curated = makeCuratedDir();
    mocks.detection = { tools: [], reason: 'no tools', problems: [] };
    mocks.curatedRoot = { ok: true, path: curated };
    const ruleSet = readEffectiveRules(root, ['src/a.ts'], {
      invokeDelegate: () => ({ ok: true, stdout: delegateOutput([]) })
    });
    const curatedRules = ruleSet.rules.filter((rule) => rule.layer === 'curated');
    expect(curatedRules).toHaveLength(1);
    expect(curatedRules[0]?.source).toBe('ecc:common');
    expect(ruleSet.reason).not.toContain('curated rule sets are not available');
  });

  it('when all three layers resolve cleanly, should return the resolved reason', () => {
    // given: a project declaring eslint, a valid delegate group and a curated tree
    // when: the effective rules are read for one TypeScript file
    // then: all three layers contribute rules and the reason says they resolved
    const root = makeProject({
      'package.json': JSON.stringify({ scripts: { lint: 'eslint .' } })
    });
    const curated = makeCuratedDir();
    const invokeDelegate = () => ({
      ok: true as const,
      stdout: delegateOutput([delegateGroup('system', '**/*.ts', 'typescript rule')])
    });
    const ruleSet = readEffectiveRules(
      root,
      ['src/a.ts'],
      deps({ invokeDelegate, resolveCuratedRoot: () => curated })
    );
    expect(ruleSet.detectedTools).toContain('eslint');
    expect(ruleSet.rules.map((rule) => rule.layer).sort()).toEqual([
      'curated',
      'language',
      'project'
    ]);
    expect(ruleSet.reason).toBe(RULES_RESOLVED_REASON);
  });
});

describe('a11y — the reason names a failing layer', () => {
  it('when the delegate prints invalid JSON, should explain the language channel failure', () => {
    // given: a delegate that succeeds but prints non-JSON text
    // when: the rules are read
    // then: the reason names the channel and quotes the parse failure
    const root = makeProject();
    mocks.detection = { tools: [], reason: 'no tools', problems: [] };
    const invokeDelegate = () => ({ ok: true as const, stdout: 'not json' });
    const ruleSet = readEffectiveRules(root, ['src/a.ts'], deps({ invokeDelegate }));
    expect(ruleSet.reason).toContain('the language rule channel failed');
    expect(ruleSet.reason).toContain('delegate rule output is not JSON');
  });
});
