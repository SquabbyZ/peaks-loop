import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { declareDimensions } from '../_setup/4dim-template.js';
import { buildPavedRoad } from '../../../src/services/design/paved-road.js';
import { scanDesignSources } from '../../../src/services/design/source-scan/scan.js';
import {
  scanFile,
  type DesignFinding
} from '../../../src/services/design/source-scan/scan-file.js';
import { buildTokenContract } from '../../../src/services/design/token-contract.js';

declareDimensions('tests/unit/design/motion-source-scan.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

const ROAD = buildPavedRoad({ pageRoots: ['src/routes'], componentEntrypoints: [] });
const TOKENS = buildTokenContract([
  { name: '--color-primary', value: '#0f62fe', source: 'theme.css' }
]);

function findingsFor(source: string): DesignFinding[] {
  return scanFile({ file: 'src/routes/a.tsx', source, pavedRoad: ROAD, tokens: TOKENS }).findings;
}

function hijackFindings(findings: readonly DesignFinding[]): DesignFinding[] {
  return findings.filter((finding) => finding.code === 'DESIGN_MOTION_SCROLL_HIJACK');
}

function makeApp(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-motion-scan-'));
  roots.push(root);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(join(root, rel, '..'), { recursive: true });
    writeFileSync(join(root, rel), body, 'utf8');
  }
  return root;
}

describe('Scenario: behavior — scroll-hijack signatures', () => {
  it('when a wheel listener calls preventDefault, should report the line', () => {
    // given: a page whose wheel listener cancels native scrolling
    // when: the page is scanned
    // then: one hijack finding names file and line
    const source = [
      "window.addEventListener('wheel', (event) => {",
      '  event.preventDefault();',
      '});',
      ''
    ].join('\n');
    const findings = hijackFindings(findingsFor(source));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      code: 'DESIGN_MOTION_SCROLL_HIJACK',
      file: 'src/routes/a.tsx',
      line: 1,
      severity: 'fail'
    });
  });

  it('when an onWheel handler does not call preventDefault, should stay silent', () => {
    // given: a plain wheel observer that never cancels the event
    // when: the page is scanned
    // then: no hijack finding is reported
    const source = 'export const A = () => <div onWheel={(e) => console.log(e)} />;\n';
    expect(hijackFindings(findingsFor(source))).toEqual([]);
  });

  it('when the signature lives in a comment, should stay silent', () => {
    // given: a commented-out hijack handler
    // when: the page is scanned
    // then: comments are blanked and nothing fires
    const source = "// window.addEventListener('wheel', (e) => e.preventDefault());\n";
    expect(hijackFindings(findingsFor(source))).toEqual([]);
  });

  it('when a known hijack library is imported, should report the import', () => {
    // given: a page importing a scroll-hijack library
    // when: the page is scanned
    // then: the finding names the library at its import line
    const source = "import Lenis from 'lenis';\nexport const A = () => <div />;\n";
    const findings = hijackFindings(findingsFor(source));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.line).toBe(1);
    expect(findings[0]?.message).toContain('lenis');
  });

  it('when a scoped lenis package is imported, should report it too', () => {
    // given: the scoped studio-freight lenis packages
    // when: each is imported and the page is scanned
    // then: every spelling reports the hijack code at line 1
    for (const specifier of ['@studio-freight/lenis', '@studio-freight/react-lenis']) {
      const source = `import Lenis from '${specifier}';\nexport const A = () => <div />;\n`;
      const findings = hijackFindings(findingsFor(source));
      expect(findings, specifier).toHaveLength(1);
      expect(findings[0]?.line).toBe(1);
      expect(findings[0]?.message).toContain(specifier);
    }
  });

  it('when a scoped lenis name is commented or a plain import is used, should stay silent', () => {
    // given: a commented-out scoped import and an unrelated plain import
    // when: each page is scanned
    // then: comments are blanked and a non-hijack import never matches
    expect(hijackFindings(findingsFor("// import Lenis from '@studio-freight/lenis';\n"))).toEqual(
      []
    );
    expect(hijackFindings(findingsFor("import { x } from 'some-ui-lib';\n"))).toEqual([]);
  });
});

describe('Scenario: integration — only the change set is scanned', () => {
  it('when only one page changed, should not scan its neighbour', async () => {
    // given: a changed clean page and an unchanged page that hijacks scroll
    // when: the change set names only the clean page
    // then: the neighbour is neither scanned nor reported
    const root = makeApp({
      'src/routes/clean.tsx': 'export const A = () => <div />;\n',
      'src/routes/neighbour.tsx': "window.addEventListener('wheel', (e) => e.preventDefault());\n"
    });
    const result = await scanDesignSources({
      appRoot: root,
      changedFiles: ['src/routes/clean.tsx'],
      pavedRoad: ROAD,
      tokens: TOKENS
    });
    expect(result.scannedFiles).toEqual(['src/routes/clean.tsx']);
    expect(hijackFindings(result.findings)).toEqual([]);
  });
});
