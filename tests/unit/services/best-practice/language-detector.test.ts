// tests/unit/services/best-practice/language-detector.test.ts
//
// Detection coverage for the marker-file language detector: priority order,
// multi-signal collection, Node package.json variants and fs failure handling.
//
// Dimensions:
//   - behavior:    detection priority, signals and confidence
//   - render:      the LanguageDetection envelope shape
//   - integration: filesystem markers, malformed package.json, missing root
//   - a11y:        the thrown error text naming the missing root

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  detectLanguage,
  type LanguageDetection
} from '../../../../src/services/best-practice/language-detector.js';

declareDimensions('tests/unit/services/best-practice/language-detector.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const roots: string[] = [];

function tempProject(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-lang-detect-'));
  roots.push(root);
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(root, name), content, 'utf8');
  }
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — priority order and marker sets', () => {
  it('when a Java marker is present, should detect java with high confidence and all markers', () => {
    // given: one project with pom.xml only, one with build.gradle only and one with both
    // when: each project is detected
    // then: all three are java with the exact signal list
    const pomOnly = detectLanguage(tempProject({ 'pom.xml': '<project/>' }));
    const gradleOnly = detectLanguage(tempProject({ 'build.gradle': '' }));
    const both = detectLanguage(
      tempProject({ 'pom.xml': '<project/>', 'build.gradle': '', 'go.mod': 'module x' })
    );

    expect(pomOnly).toEqual({ language: 'java', confidence: 0.95, signals: ['pom.xml'] });
    expect(gradleOnly).toEqual({
      language: 'java',
      confidence: 0.95,
      signals: ['build.gradle']
    });
    expect(both).toEqual({
      language: 'java',
      confidence: 0.95,
      signals: ['pom.xml', 'build.gradle']
    });
  });

  it('when only Go markers exist, should detect go before Python and Node', () => {
    // given: a go.mod-only project and one with go.mod plus lower-priority markers
    // when: both are detected
    // then: both are go with the go.mod signal
    expect(detectLanguage(tempProject({ 'go.mod': 'module x' }))).toEqual({
      language: 'go',
      confidence: 0.95,
      signals: ['go.mod']
    });
    expect(
      detectLanguage(
        tempProject({
          'go.mod': 'module x',
          'requirements.txt': '',
          'package.json': '{}',
          'tsconfig.json': '{}'
        })
      )
    ).toEqual({ language: 'go', confidence: 0.95, signals: ['go.mod'] });
  });

  it('when Python markers exist, should detect python and list every marker found', () => {
    // given: projects with each Python marker alone and one with all three
    // when: each is detected
    // then: all are python with the markers that exist
    expect(detectLanguage(tempProject({ 'requirements.txt': '' }))).toEqual({
      language: 'python',
      confidence: 0.95,
      signals: ['requirements.txt']
    });
    expect(detectLanguage(tempProject({ 'pyproject.toml': '' }))).toEqual({
      language: 'python',
      confidence: 0.95,
      signals: ['pyproject.toml']
    });
    expect(detectLanguage(tempProject({ 'setup.py': '' }))).toEqual({
      language: 'python',
      confidence: 0.95,
      signals: ['setup.py']
    });
    expect(
      detectLanguage(
        tempProject({
          'requirements.txt': '',
          'pyproject.toml': '',
          'setup.py': '',
          'package.json': '{"type":"module"}'
        })
      )
    ).toEqual({
      language: 'python',
      confidence: 0.95,
      signals: ['requirements.txt', 'pyproject.toml', 'setup.py']
    });
  });

  it('when package.json and tsconfig.json coexist, should detect typescript even for module packages', () => {
    // given: a Node project with both package.json (type module) and tsconfig.json
    // when: it is detected
    // then: it is typescript with high confidence and both signals
    const detection = detectLanguage(
      tempProject({
        'package.json': '{"type":"module"}',
        'tsconfig.json': '{}'
      })
    );

    expect(detection).toEqual({
      language: 'typescript',
      confidence: 0.95,
      signals: ['package.json', 'tsconfig.json']
    });
  });

  it('when package.json is an ES module without tsconfig, should detect javascript with medium confidence', () => {
    // given: a project with only a type-module package.json
    // when: it is detected
    // then: it is javascript with medium confidence and the module signal
    const detection = detectLanguage(tempProject({ 'package.json': '{"type": "module"}' }));

    expect(detection).toEqual({
      language: 'javascript',
      confidence: 0.8,
      signals: ['package.json', '"type": "module"']
    });
  });

  it('when package.json has no usable module type, should fall back to low-confidence javascript', () => {
    // given: package.json payloads with commonjs, numeric type, missing type, null, array and non-object JSON
    // when: each project is detected
    // then: all yield low-confidence javascript with just the package.json signal
    const payloads = [
      '{"type":"commonjs"}',
      '{"type":5}',
      '{"name":"plain"}',
      'null',
      '[1,2]',
      '"text"'
    ];
    for (const payload of payloads) {
      const detection = detectLanguage(tempProject({ 'package.json': payload }));
      expect(detection, payload).toEqual({
        language: 'javascript',
        confidence: 0.6,
        signals: ['package.json']
      });
    }
  });

  it('when no marker file exists, should return unknown with zero confidence', () => {
    // given: an empty project directory
    // when: it is detected
    // then: the language is unknown with no signals
    expect(detectLanguage(tempProject())).toEqual({
      language: 'unknown',
      confidence: 0,
      signals: []
    });
  });
});

describe('render — result envelope', () => {
  it('when a language is detected, should return exactly language, confidence and signals', () => {
    // given: a module-type Node project
    // when: it is detected
    // then: the result has only the three documented keys and an array of signals
    const detection: LanguageDetection = detectLanguage(
      tempProject({ 'package.json': '{"type":"module"}' })
    );

    expect(Object.keys(detection).sort()).toEqual(['confidence', 'language', 'signals']);
    expect(Array.isArray(detection.signals)).toBe(true);
    expect(detection.signals).toEqual(['package.json', '"type": "module"']);
  });
});

describe('integration — filesystem boundaries', () => {
  it('when package.json contains malformed JSON, should treat it as a low-confidence javascript package', () => {
    // given: a project whose package.json cannot be parsed
    // when: it is detected
    // then: the malformed file is ignored and the package still counts as javascript
    expect(detectLanguage(tempProject({ 'package.json': '{not json' }))).toEqual({
      language: 'javascript',
      confidence: 0.6,
      signals: ['package.json']
    });
  });

  it('when the project root is a regular file, should fall through to unknown', () => {
    // given: a file path passed as the project root
    // when: it is detected
    // then: no marker is found beside it and the answer is unknown
    const root = tempProject();
    const filePath = join(root, 'not-a-directory.txt');
    writeFileSync(filePath, 'x', 'utf8');

    expect(detectLanguage(filePath)).toEqual({ language: 'unknown', confidence: 0, signals: [] });
  });
});

describe('a11y — missing root error', () => {
  it('when the project root does not exist, should throw an error naming the path', () => {
    // given: a project root path that was never created
    // when: detection is attempted
    // then: the error explains that projectRoot does not exist and includes the exact path
    const root = tempProject();
    const missing = join(root, 'does-not-exist');

    expect(() => detectLanguage(missing)).toThrow(
      `detectLanguage: projectRoot does not exist: ${missing}`
    );
  });
});
