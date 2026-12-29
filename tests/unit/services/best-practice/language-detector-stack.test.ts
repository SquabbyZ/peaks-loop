// tests/unit/services/best-practice/language-detector-stack.test.ts
//
// Language detection beyond root marker files: Cargo.toml for Rust, and the
// shared stack-discovery fallback when no root marker exists (micro-frontend
// main app first, then the first area).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { detectLanguage } from '../../../../src/services/best-practice/language-detector.js';

declareDimensions(
  'tests/unit/services/best-practice/language-detector-stack.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'returns the LanguageDetection envelope asserted directly' },
    { dim: 'a11y', reason: 'no user-visible error text or exit code in these cases' }
  ]
);

const roots: string[] = [];

function tempRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function writeFile(root: string, rel: string, body: string): void {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, 'utf8');
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function umbrellaFixture(): string {
  const root = tempRoot('peaks-lang-umbrella-');
  writeFile(
    root,
    'platform-web-main/package.json',
    JSON.stringify({ name: 'platform-web-main', dependencies: { react: '18', qiankun: '2' } })
  );
  writeFile(root, 'platform-web-main/src/app.ts', 'registerMicroApps([]);\n');
  writeFile(
    root,
    'platform-web-rag/package.json',
    JSON.stringify({ name: 'platform-web-rag', dependencies: { react: '18', qiankun: '2' } })
  );
  writeFile(root, 'platform-web-rag/src/App.tsx', 'export const App = () => null;\n');
  return root;
}

describe('(behavior) root marker for Rust', () => {
  it('when Cargo.toml is at the root, should detect rust with high confidence', () => {
    // given: a Rust project with Cargo.toml at root
    // when: the language is detected
    // then: rust is reported with the Cargo.toml signal
    const root = tempRoot('peaks-lang-rust-');
    writeFile(root, 'Cargo.toml', '[package]\nname = "demo"\n');
    const detection = detectLanguage(root);
    expect(detection).toEqual({ language: 'rust', confidence: 0.95, signals: ['Cargo.toml'] });
  });
});

describe('(integration) stack fallback without a root marker', () => {
  it('when a micro-frontend umbrella has no root marker, should prefer the mainApp language', () => {
    // given: an umbrella with no root manifest and a qiankun host
    // when: the language is detected
    // then: the host app's typescript area is selected
    const root = umbrellaFixture();
    const detection = detectLanguage(root);
    expect(detection.language).toBe('typescript');
    expect(detection.confidence).toBe(0.8);
    expect(detection.signals).toEqual(['platform-web-main/package.json']);
  });

  it('when only a nested manifest exists, should fall back to the first area language', () => {
    // given: a repository whose only manifest is web/package.json with a TSX source
    // when: the language is detected
    // then: the web area's typescript language is used
    const root = tempRoot('peaks-lang-first-area-');
    writeFile(
      root,
      'web/package.json',
      JSON.stringify({ name: 'web', dependencies: { react: '18' } })
    );
    writeFile(root, 'web/src/App.tsx', 'export const App = () => null;\n');
    const detection = detectLanguage(root);
    expect(detection.language).toBe('typescript');
    expect(detection.signals).toEqual(['web/package.json']);
  });

  it('when a Dify-like root has pyproject.toml, should detect python from the root marker', () => {
    // given: root Python + web React
    // when: the language is detected
    // then: the root Python marker wins over the web area
    const root = tempRoot('peaks-lang-dify-');
    writeFile(root, 'pyproject.toml', 'dependencies = ["fastapi"]\n');
    writeFile(
      root,
      'web/package.json',
      JSON.stringify({ name: 'web', dependencies: { react: '18' } })
    );
    const detection = detectLanguage(root);
    expect(detection).toEqual({
      language: 'python',
      confidence: 0.95,
      signals: ['pyproject.toml']
    });
  });

  it('when the first area is an unsupported ecosystem, should stay unknown', () => {
    // given: only a dart pubspec manifest (outside the detected-language union)
    // when: the language is detected
    // then: unknown is kept with zero confidence
    const root = tempRoot('peaks-lang-dart-');
    writeFile(root, 'pubspec.yaml', 'name: demo\n');
    const detection = detectLanguage(root);
    expect(detection).toEqual({ language: 'unknown', confidence: 0, signals: [] });
  });
});
