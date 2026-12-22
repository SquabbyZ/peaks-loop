// tests/unit/services/standards/missing-standards-detector.test.ts
//
// Behavior, integration, render and a11y coverage for the project-standards
// detector: complete / common-missing / language-missing diagnoses, generic
// overrides, non-directory paths, relative roots, platform-native rendering,
// the once-per-session marker and unsupported languages.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  detectMissingProjectStandards,
  diagnoseStandardsTree,
  getStandardsCheckedMarkerPath,
  hasStandardsCheckedMarker,
  markStandardsChecked,
  platformPathSeparator
} from '../../../../src/services/standards/missing-standards-detector.js';
import type { StandardsLanguage } from '../../../../src/services/standards/project-standards-service.js';

declareDimensions('tests/unit/services/standards/missing-standards-detector.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];
const SID = '2026-12-22-session-standards-probe';

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-standards-detector-'));
  roots.push(root);
  return root;
}

function writeMd(root: string, subdir: string, filename: string): void {
  const dir = join(root, '.peaks', 'standards', subdir);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, filename), '# rule\n', 'utf8');
}

function renderedPathOf(root: string): string {
  return process.platform === 'win32'
    ? `${root.replace(/\//g, '\\')}\\.peaks\\standards`
    : `${root}/.peaks/standards`;
}

function withPlatform(value: NodeJS.Platform, action: () => void): void {
  const descriptor = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value });
  try {
    action();
  } finally {
    if (descriptor !== undefined) Object.defineProperty(process, 'platform', descriptor);
  }
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('integration — diagnosing the standards tree', () => {
  it('when common and language hold markdown files, should diagnose complete and render the present path', () => {
    // given: common and typescript directories both hold markdown (mixed case extension)
    // when: the tree is diagnosed and detected
    // then: both report complete and the remediation names the rendered path
    const root = makeRoot();
    writeMd(root, 'common', 'CODING-STYLE.MD');
    writeMd(root, 'typescript', 'style.md');

    const diagnosis = diagnoseStandardsTree(root, 'typescript');
    const detected = detectMissingProjectStandards(root, 'typescript');

    expect(diagnosis).toEqual({ kind: 'complete' });
    expect(detected).toMatchObject({
      missing: false,
      path: renderedPathOf(root),
      language: 'typescript'
    });
    expect(detected.remediation).toContain(
      `Project-local standards already present at ${renderedPathOf(root)}`
    );
    expect(detected.remediation).toContain('peaks standards init --project');
  });

  it('when the language is generic and only common is populated, should diagnose complete', () => {
    // given: common has a markdown file and no generic overlay directory exists
    // when: generic standards are diagnosed
    // then: the missing overlay is optional and the tree is complete
    const root = makeRoot();
    writeMd(root, 'common', 'common.md');

    expect(diagnoseStandardsTree(root, 'generic')).toEqual({ kind: 'complete' });
    expect(detectMissingProjectStandards(root, 'generic').missing).toBe(false);
  });

  it('when the common directory is absent, should diagnose common-missing and name the language', () => {
    // given: an empty project root
    // when: python standards are detected
    // then: the diagnosis is common-missing with a scaffold hint naming python
    const root = makeRoot();

    const diagnosis = diagnoseStandardsTree(root, 'python');
    const detected = detectMissingProjectStandards(root, 'python');

    expect(diagnosis).toEqual({ kind: 'common-missing' });
    expect(detected.missing).toBe(true);
    expect(detected.language).toBe('python');
    expect(detected.remediation).toContain(
      `⚠ no project-local common standards at ${renderedPathOf(root)}`
    );
    expect(detected.remediation).toContain('(language: python)');
    expect(detected.remediation).toContain('--init-standards');
  });

  it('when the common directory holds no markdown files, should diagnose common-missing', () => {
    // given: common exists but contains only a non-markdown file
    // when: the tree is diagnosed
    // then: the existing directory is populated with no markdown and counts as missing
    const root = makeRoot();
    const dir = join(root, '.peaks', 'standards', 'common');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'notes.txt'), 'notes', 'utf8');

    expect(diagnoseStandardsTree(root, 'go')).toEqual({ kind: 'common-missing' });
  });

  it('when the common path is a regular file, should treat it as missing', () => {
    // given: .peaks/standards/common is a file instead of a directory
    // when: the tree is diagnosed
    // then: the non-directory path is rejected as common-missing
    const root = makeRoot();
    const parent = join(root, '.peaks', 'standards');
    mkdirSync(parent, { recursive: true });
    writeFileSync(join(parent, 'common'), 'not a directory', 'utf8');

    expect(diagnoseStandardsTree(root, 'rust')).toEqual({ kind: 'common-missing' });
  });

  it('when common is populated but the language overlay lacks markdown, should diagnose language-missing with a platform path', () => {
    // given: common has markdown and typescript has only a text file
    // when: the tree is diagnosed and detected
    // then: the diagnosis names typescript and the remediation points at the platform-native common path
    const root = makeRoot();
    writeMd(root, 'common', 'common.md');
    const overlay = join(root, '.peaks', 'standards', 'typescript');
    mkdirSync(overlay, { recursive: true });
    writeFileSync(join(overlay, 'notes.txt'), 'notes', 'utf8');

    const diagnosis = diagnoseStandardsTree(root, 'typescript');
    const detected = detectMissingProjectStandards(root, 'typescript');

    expect(diagnosis).toEqual({ kind: 'language-missing', language: 'typescript' });
    expect(detected.missing).toBe(true);
    expect(detected.remediation).toContain(
      `⚠ common standards present at ${renderedPathOf(root)}${sep}common`
    );
    expect(detected.remediation).toContain('typescript language overlay is missing');
  });
});

describe('render — path normalization and platform separators', () => {
  it('when the project root is relative and empty, should resolve it against the current directory', () => {
    // given: a temp workspace with cwd inside it and no relative-root standards
    // when: the detector runs with that relative root
    // then: it resolves the tree under cwd and reports common-missing at the absolute path
    const root = makeRoot();
    const original = process.cwd();
    process.chdir(root);
    try {
      expect(diagnoseStandardsTree('relative-root', 'generic')).toEqual({
        kind: 'common-missing'
      });
      const detected = detectMissingProjectStandards('relative-root', 'generic');
      expect(detected.path).toBe(renderedPathOf(join(process.cwd(), 'relative-root')));
      expect(detected.missing).toBe(true);
    } finally {
      process.chdir(original);
    }
  });

  it('when the relative root holds standards, should detect them as complete', () => {
    // given: a temp workspace with relative-root standards and cwd inside it
    // when: the detector runs on that relative path
    // then: the relative root is normalized and the tree reads complete
    const root = makeRoot();
    writeMd(root, 'common', 'common.md');
    const original = process.cwd();
    process.chdir(root);
    try {
      const detected = detectMissingProjectStandards('.', 'generic');
      expect(detected).toMatchObject({ missing: false, language: 'generic' });
      expect(detected.path).toBe(renderedPathOf(process.cwd()));
    } finally {
      process.chdir(original);
    }
  });

  it('when running on a non-win32 platform, should render forward-slash paths and a forward-slash common suffix', () => {
    // given: common is populated, the overlay is missing, and the platform is linux
    // when: the detector renders the path and remediation
    // then: the rendered path and common suffix both use forward slashes
    const root = makeRoot();
    writeMd(root, 'common', 'common.md');

    withPlatform('linux', () => {
      const detected = detectMissingProjectStandards(root, 'typescript');
      expect(detected.path).toBe(`${root}/.peaks/standards`);
      expect(detected.remediation).toContain(`${root}/.peaks/standards/common`);
      expect(detected.remediation).not.toContain('\\common');
    });
  });

  it('should expose the platform path separator', () => {
    // given: the detector module loaded on this platform
    // when: the separator constant is read
    // then: it equals the node:path separator
    expect(platformPathSeparator).toBe(sep);
  });
});

describe('a11y — unsupported languages and the once-per-session marker', () => {
  it('when an unsupported language is passed, should throw from both detector entry points', () => {
    // given: a project root and an unsupported language value
    // when: each detector entry point is called
    // then: both refuse with the unsupported language message
    const root = makeRoot();
    const bogus = 'ruby' as StandardsLanguage;

    expect(() => diagnoseStandardsTree(root, bogus)).toThrow(
      'Unsupported standards language: ruby'
    );
    expect(() => detectMissingProjectStandards(root, bogus)).toThrow(
      'Unsupported standards language: ruby'
    );
  });

  it('when marking standards checked twice, should create the marker once and report the second call as already present', () => {
    // given: a fresh temp project with no marker
    // when: the marker is checked, created and then marked again
    // then: the first create returns true and the second returns false
    const root = makeRoot();
    const markerPath = getStandardsCheckedMarkerPath(root, SID);

    expect(markerPath.endsWith('.standards-checked')).toBe(true);
    expect(hasStandardsCheckedMarker(root, SID)).toBe(false);
    expect(markStandardsChecked(root, SID)).toBe(true);
    expect(existsSync(markerPath)).toBe(true);
    expect(readFileSync(markerPath, 'utf8')).toBe('standards-checked\n');
    expect(hasStandardsCheckedMarker(root, SID)).toBe(true);
    expect(markStandardsChecked(root, SID)).toBe(false);
  });

  it('when the session id is not a single path segment, should refuse the marker path', () => {
    // given: a session id containing traversal separators
    // when: the marker path is requested
    // then: the session-dir guard throws
    const root = makeRoot();

    expect(() => getStandardsCheckedMarkerPath(root, '../escape')).toThrow(
      /Invalid session id: \.\.\/escape/
    );
  });
});
