// tests/unit/services/rd/standards-diagnostic.test.ts
//
// Behaviour, integration, render and a11y coverage for the RD standards
// diagnostic: detection of missing/empty rule subdirs, non-directory paths,
// diagnostic rendering, gate-list shapes, strict vs lenient resolution and
// the POSIX-normalized remediation command.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  buildRdStandardsGateList,
  detectMissingProjectStandards,
  EPEAKS_NO_STANDARDS,
  RD_STANDARDS_REQUIRED_SUBDIRS,
  renderRdStandardsDiagnostic,
  resolveRdStartupStandardsCheck
} from '../../../../src/services/rd/standards-diagnostic.js';

declareDimensions('tests/unit/services/rd/standards-diagnostic.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // Windows open-handle race; the temp dir is reapable either way.
    }
  }
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-rd-standards-'));
  roots.push(root);
  return root;
}

function writeRule(root: string, subdir: string, name: string): void {
  const dir = join(root, '.claude', 'rules', subdir);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), '# rule\n', 'utf8');
}

describe('integration — standards detection over the filesystem', () => {
  it('when the rules directory is absent, should report both required subdirs missing', () => {
    // given: a project root with no .claude/rules directory
    // when: detectMissingProjectStandards scans it
    // then: both required subdirs are reported missing with a remediation command
    const root = makeRoot();

    const result = detectMissingProjectStandards({ projectRoot: root });

    expect(result.missing).toBe(true);
    expect(result.path).toBe(join(root, '.claude', 'rules'));
    expect(result.missingSubdirs).toEqual(['common', 'typescript']);
    expect(result.missingSubdirs).toEqual(RD_STANDARDS_REQUIRED_SUBDIRS);
    expect(result.remediation).toContain('peaks standards init --project');
    expect(result.remediation).toContain('--apply');
  });

  it('when both subdirs contain markdown rules, should report no missing subdirs', () => {
    // given: rules in both common and typescript (one with uppercase extension)
    // when: detectMissingProjectStandards scans it
    // then: the standards are present with an empty missingSubdirs list
    const root = makeRoot();
    writeRule(root, 'common', 'coding-style.md');
    writeRule(root, 'typescript', 'STYLE.MD');

    const result = detectMissingProjectStandards({ projectRoot: root });

    expect(result.missing).toBe(false);
    expect(result.missingSubdirs).toEqual([]);
    expect(result.path).toBe(join(root, '.claude', 'rules'));
  });

  it('when one subdir is missing or holds no markdown files, should name only that subdir', () => {
    // given: common has markdown rules and typescript has only a non-markdown file
    // when: detectMissingProjectStandards scans it
    // then: only typescript is reported missing
    const root = makeRoot();
    writeRule(root, 'common', 'review.md');
    mkdirSync(join(root, '.claude', 'rules', 'typescript'), { recursive: true });
    writeFileSync(join(root, '.claude', 'rules', 'typescript', 'notes.txt'), 'n', 'utf8');

    const result = detectMissingProjectStandards({ projectRoot: root });

    expect(result.missing).toBe(true);
    expect(result.missingSubdirs).toEqual(['typescript']);
  });

  it('when a required subdir does not exist at all, should report it missing', () => {
    // given: .claude/rules/common holds a markdown rule and typescript is absent
    // when: detectMissingProjectStandards scans it
    // then: typescript is reported missing through the absent-directory path
    const root = makeRoot();
    writeRule(root, 'common', 'review.md');

    const result = detectMissingProjectStandards({ projectRoot: root });

    expect(result.missing).toBe(true);
    expect(result.missingSubdirs).toEqual(['typescript']);
  });

  it('when a subdir path is a regular file, should treat it as missing without throwing', () => {
    // given: .claude/rules/common is a file and typescript holds a markdown rule
    // when: detectMissingProjectStandards scans it
    // then: the readdir failure collapses to common being missing
    const root = makeRoot();
    mkdirSync(join(root, '.claude', 'rules'), { recursive: true });
    writeFileSync(join(root, '.claude', 'rules', 'common'), 'not a dir', 'utf8');
    writeRule(root, 'typescript', 'rule.md');

    const result = detectMissingProjectStandards({ projectRoot: root });

    expect(result.missing).toBe(true);
    expect(result.missingSubdirs).toEqual(['common']);
  });

  it('when the project root contains backslashes, should normalize the remediation path to forward slashes', () => {
    // given: a Windows-style project root that does not exist
    // when: detectMissingProjectStandards scans it
    // then: the remediation command uses only forward slashes
    const result = detectMissingProjectStandards({ projectRoot: 'C:\\Users\\demo\\project' });

    expect(result.missing).toBe(true);
    expect(result.remediation).toBe('peaks standards init --project C:/Users/demo/project --apply');
  });
});

describe('behavior — resolution, gate lists and rendering', () => {
  it('when standards are present, should return ready gates for both strict modes with no diagnostic', () => {
    // given: a project with markdown rules in both subdirs
    // when: resolveRdStartupStandardsCheck runs with strict true and false
    // then: both return exit 0, no error code, no diagnostic and ready gates
    const root = makeRoot();
    writeRule(root, 'common', 'a.md');
    writeRule(root, 'typescript', 'b.md');

    for (const strict of [true, false]) {
      const result = resolveRdStartupStandardsCheck({ projectRoot: root, strict });

      expect(result.exitCode).toBe(0);
      expect(result.errorCode).toBeNull();
      expect(result.diagnostic).toBeNull();
      expect(result.gates).toEqual([
        { name: 'code-review', status: 'ready', reason: null },
        { name: 'security-review', status: 'ready', reason: null },
        { name: 'performance-review', status: 'ready', reason: null }
      ]);
    }
  });

  it('when standards are missing, should differentiate strict and lenient resolution', () => {
    // given: a project root with no standards rules
    // when: resolveRdStartupStandardsCheck runs with strict true and false
    // then: strict exits 1 with EPEAKS_NO_STANDARDS while lenient exits 0 without an error code
    const root = makeRoot();

    const strict = resolveRdStartupStandardsCheck({ projectRoot: root, strict: true });
    expect(strict.exitCode).toBe(1);
    expect(strict.errorCode).toBe(EPEAKS_NO_STANDARDS);
    expect(strict.diagnostic).not.toBeNull();
    expect(strict.gates.every((gate) => gate.status === 'skipped')).toBe(true);
    expect(strict.gates.every((gate) => gate.reason === 'no project-local standards')).toBe(true);

    const lenient = resolveRdStartupStandardsCheck({ projectRoot: root, strict: false });
    expect(lenient.exitCode).toBe(0);
    expect(lenient.errorCode).toBeNull();
    expect(lenient.diagnostic).toBe(strict.diagnostic);
    expect(lenient.gates).toEqual(strict.gates);
  });

  it('when called with missing true or false, should build skipped or ready gate lists', () => {
    // given: both missing flags
    // when: buildRdStandardsGateList builds each list
    // then: missing gates are skipped with a reason and present gates are ready with null reason
    const skipped = buildRdStandardsGateList({ missing: true });
    const ready = buildRdStandardsGateList({ missing: false });

    expect(skipped.map((gate) => gate.name)).toEqual([
      'code-review',
      'security-review',
      'performance-review'
    ]);
    expect(skipped.every((gate) => gate.status === 'skipped')).toBe(true);
    expect(ready.every((gate) => gate.status === 'ready' && gate.reason === null)).toBe(true);
  });

  it('when diagnostic detection has no missingSubdirs, should render without a missing list', () => {
    // given: a detection result with an empty missingSubdirs list
    // when: renderRdStandardsDiagnostic renders it
    // then: the line omits the parenthesized missing list but keeps the remediation and gate warning
    const line = renderRdStandardsDiagnostic({
      projectRoot: '/proj',
      detection: {
        missing: true,
        path: '/proj/.claude/rules',
        missingSubdirs: [],
        remediation: 'peaks standards init --project /proj --apply'
      }
    });

    expect(line).toBe(
      '⚠ no project-local standards found at /proj/.claude/rules — run peaks standards init --project /proj --apply to scaffold. Gates (code-review, security-review, performance-review) will be skipped.'
    );
  });

  it('when diagnostic detection has missingSubdirs, should render the parenthesized missing list', () => {
    // given: a detection result naming both missing subdirs
    // when: renderRdStandardsDiagnostic renders it
    // then: the line lists the missing subdirs in parentheses
    const root = makeRoot();
    const detection = detectMissingProjectStandards({ projectRoot: root });

    const line = renderRdStandardsDiagnostic({ projectRoot: root, detection });

    expect(line).toContain('(missing: common, typescript)');
    expect(line).toContain(detection.remediation);
    expect(line).toContain(
      'Gates (code-review, security-review, performance-review) will be skipped.'
    );
  });
});

describe('render — diagnostic text shape', () => {
  it('when standards are missing, should render a single-line diagnostic with a copy-pasteable command', () => {
    // given: a project root with no standards rules
    // when: the startup check renders its diagnostic
    // then: the diagnostic is one line that contains the remediation command verbatim
    const root = makeRoot();

    const result = resolveRdStartupStandardsCheck({ projectRoot: root, strict: false });
    const line = result.diagnostic ?? '';

    expect(line).not.toContain('\n');
    expect(line).toContain(`peaks standards init --project ${root.replace(/\\/g, '/')} --apply`);
  });
});

describe('a11y — operator-facing warning wording', () => {
  it('when standards are missing, should name the skipped gates in the warning', () => {
    // given: a project root with no standards rules
    // when: the lenient startup check renders its diagnostic
    // then: the warning opens with the missing-standards marker and names every skipped gate
    const root = makeRoot();

    const result = resolveRdStartupStandardsCheck({ projectRoot: root, strict: false });

    expect(result.diagnostic).toMatch(/^⚠ no project-local standards found at /);
    expect(result.diagnostic).toContain('code-review, security-review, performance-review');
    expect(result.diagnostic).toContain('will be skipped.');
  });
});
