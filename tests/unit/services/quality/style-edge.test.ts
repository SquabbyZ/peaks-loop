// tests/unit/services/quality/style-edge.test.ts
//
// QA residuals R-B8..R-B10: a component-local custom-property definition, a
// string inside an image function, and the token-only colour-function rule.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { loadQualityConfig } from '../../../../src/services/quality/quality-config.js';
import { runStyleCheck } from '../../../../src/services/quality/quality-style-report.js';
import type { QualityCheckReport } from '../../../../src/services/quality/quality-types.js';

const NOW = new Date('2026-12-12T01:00:00.000Z');

function writeFile(root: string, rel: string, content: string): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function writeJson(root: string, rel: string, value: unknown): void {
  writeFile(root, rel, `${JSON.stringify(value, null, 2)}\n`);
}

function prepare(root: string): void {
  mkdirSync(join(root, 'src/components'), { recursive: true });
  mkdirSync(join(root, 'src/styles'), { recursive: true });
  writeJson(root, '.peaks/quality/config.json', {
    requiredChecks: ['style'],
    style: {
      componentDirs: ['src/components'],
      styleDirs: ['src/styles'],
      tokenFiles: ['src/styles/tokens.css'],
      allowlistPath: '.peaks/quality/style-allowlist.json'
    }
  });
  writeFile(root, 'src/styles/tokens.css', ':root {\n  --color-brand: #ffffff;\n}\n');
}

async function runStyle(root: string): Promise<QualityCheckReport> {
  return runStyleCheck({
    projectRoot: root,
    config: loadQualityConfig(root),
    releaseId: 'rel-1',
    stage: 'build',
    now: NOW
  });
}

describe('style check — QA residuals R-B8..R-B10', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-style-edge-');

  it('when a component defines a custom property, should fail unless allowlisted', async () => {
    // given: a component-local --brand definition beside a token use
    // when: the style check runs
    // then: the definition is a finding, not exempt as a token reference
    const root = ws().path;
    prepare(root);
    writeFile(
      root,
      'src/components/Button.css',
      '.a {\n  --brand: #ffffff;\n  color: var(--brand);\n}\n'
    );
    const report = await runStyle(root);
    expect(report.status).toBe('fail');
    expect(report.findings).toHaveLength(1);
    expect(report.findings?.[0]?.hitValue).toBe('#ffffff');
    expect(report.findings?.[0]?.message).toContain('--brand');
  });

  it('when the custom-property definition is allowlisted, should pass', async () => {
    // given: the same definition covered by an exact, owner-bound entry
    // when: the style check runs
    // then: the exception applies
    const root = ws().path;
    prepare(root);
    writeFile(
      root,
      'src/components/Button.css',
      '.a {\n  --brand: #ffffff;\n  color: var(--brand);\n}\n'
    );
    writeJson(root, '.peaks/quality/style-allowlist.json', [
      {
        file: 'src/components/Button.css',
        selector: '.a',
        property: '--brand',
        value: '#ffffff',
        owner: 'alice',
        reason: 'legacy local alias',
        approvedAt: '2026-12-11T00:00:00.000Z',
        expiresAt: '2026-12-13T00:00:00.000Z'
      }
    ]);
    const report = await runStyle(root);
    expect(report.status).toBe('pass');
    expect(report.findings).toEqual([]);
  });

  it('when a string or URL sits inside an image function, should not read it as a color', async () => {
    // given: image-set and url values whose filenames contain a color word
    // when: the style check runs
    // then: neither is a color finding
    const root = ws().path;
    prepare(root);
    writeFile(
      root,
      'src/components/Icon.css',
      [
        '.a { background: image-set("red.png" 1x); }',
        '.b { background: image-set(red.png 2x); }',
        '.c { background: url(red.png) no-repeat; }'
      ].join('\n')
    );
    const report = await runStyle(root);
    expect(report.status).toBe('pass');
    expect(report.findings).toEqual([]);
  });

  it('when every color-function component is a token, should pass', async () => {
    // given: rgb, color-mix, oklch and color() built only from tokens
    // when: the style check runs
    // then: the color functions are compliant, including the `in srgb` keyword
    const root = ws().path;
    prepare(root);
    writeFile(
      root,
      'src/components/Color.css',
      [
        '.a { color: rgb(var(--r) var(--g) var(--b)); }',
        '.b { background: color-mix(in srgb, var(--a), var(--b)); }',
        '.c { color: oklch(var(--l) var(--c) var(--h)); }',
        '.d { color: color(display-p3 var(--r) var(--g) var(--b)); }'
      ].join('\n')
    );
    const report = await runStyle(root);
    expect(report.status).toBe('pass');
    expect(report.findings).toEqual([]);
  });

  it('when a color function has any literal component, should fail', async () => {
    // given: literal channels, a named color and a token fallback literal
    // when: the style check runs
    // then: each is a finding, including a nested literal color function
    const root = ws().path;
    prepare(root);
    writeFile(
      root,
      'src/components/Color.css',
      [
        '.a { color: rgb(255 0 0); }',
        '.b { background: color-mix(in srgb, red, var(--b)); }',
        '.c { color: rgb(var(--r) 0 0); }',
        '.d { background: color-mix(in srgb, rgb(255 0 0), var(--b)); }',
        '.e { color: var(--brand, #fff); }'
      ].join('\n')
    );
    const report = await runStyle(root);
    expect(report.status).toBe('fail');
    expect(report.findings?.map((finding) => finding.ticketStatus)).toEqual([
      '.a',
      '.b',
      '.c',
      '.d',
      '.e'
    ]);
  });
});
