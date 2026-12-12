// tests/unit/services/quality/style.test.ts
//
// Slice B: hardcoded style values, unapproved `!important`, the allowlist and
// the AST refusal paths. Every arm drives the real check over a throwaway project.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

function writeConfig(
  root: string,
  style: Record<string, unknown>,
  extra: Record<string, unknown> = {}
): void {
  mkdirSync(join(root, 'src/components'), { recursive: true });
  mkdirSync(join(root, 'src/styles'), { recursive: true });
  writeJson(root, '.peaks/quality/config.json', {
    requiredChecks: ['routes'],
    style: {
      componentDirs: ['src/components'],
      styleDirs: ['src/styles'],
      tokenFiles: ['src/styles/tokens.css'],
      allowlistPath: '.peaks/quality/style-allowlist.json',
      ...style
    },
    ...extra
  });
}

async function runStyle(root: string, now = NOW): Promise<QualityCheckReport> {
  return runStyleCheck({
    projectRoot: root,
    config: loadQualityConfig(root),
    releaseId: 'rel-1',
    stage: 'build',
    now
  });
}

const TOKENS = ':root {\n  --color-brand: #ffffff;\n  --space-4: 16px;\n}\n';

describe('style check — token compliance', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-style-');

  it('when components only use tokens, should pass and skip the token file', async () => {
    // given: a token file with literals and a component that references the tokens
    // when: the style check runs
    // then: it passes, records the scanned file count and the token rules version
    const root = ws().path;
    writeConfig(root, {});
    writeFile(root, 'src/styles/tokens.css', TOKENS);
    writeFile(
      root,
      'src/components/Button.css',
      '.button {\n  color: var(--color-brand);\n  padding: var(--space-4);\n}\n'
    );
    const report = await runStyle(root);
    expect(report.status).toBe('pass');
    expect(report.findings).toEqual([]);
    expect(report.style?.scannedFiles).toBe(1);
    expect(report.style?.tokenRulesVersion).toBe('style-rules/1');
    expect(report.evidencePath).toContain('style-rel-1-build-');
  });

  it('when a component hardcodes a color, should fail with file, line, column and value', async () => {
    // given: a component with a hardcoded #ffffff
    // when: the style check runs
    // then: the finding names the file, 1-based line/column, value and a suggestion
    const root = ws().path;
    writeConfig(root, {});
    writeFile(root, 'src/components/Button.css', '.button {\n  color: #ffffff;\n}\n');
    const report = await runStyle(root);
    expect(report.status).toBe('fail');
    const finding = report.findings?.[0];
    expect(finding?.ruleId).toBe('STYLE_HARDCODED_VALUE');
    expect(finding?.sourceFile).toBe('src/components/Button.css');
    expect(finding?.line).toBe(2);
    expect(finding?.column).toBeGreaterThan(0);
    expect(finding?.hitValue).toBe('#ffffff');
    expect(finding?.suggestion?.length).toBeGreaterThan(0);
  });

  it('when a component inline style has a literal, should fail from the component AST', async () => {
    // given: a TSX component with style={{ color: '#ffffff' }}
    // when: the style check runs
    // then: the inline literal is a finding with its line and column
    const root = ws().path;
    writeConfig(root, {});
    writeFile(
      root,
      'src/components/Button.tsx',
      'export function Button() {\n  return <button style={{ color: "#ffffff" }}>Go</button>;\n}\n'
    );
    const report = await runStyle(root);
    expect(report.status).toBe('fail');
    const finding = report.findings?.[0];
    expect(finding?.ruleId).toBe('STYLE_HARDCODED_VALUE');
    expect(finding?.sourceFile).toBe('src/components/Button.tsx');
    expect(finding?.line).toBe(2);
    expect(finding?.hitValue).toBe('#ffffff');
  });
});

describe('style check — !important and the allowlist', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-important-');

  it('when !important is not allowlisted, should fail', async () => {
    // given: a token color forced with !important
    // when: the style check runs
    // then: the finding is STYLE_IMPORTANT and names the selector and line
    const root = ws().path;
    writeConfig(root, {});
    writeFile(
      root,
      'src/components/Button.css',
      '.button {\n  color: var(--color-brand) !important;\n}\n'
    );
    const report = await runStyle(root);
    expect(report.status).toBe('fail');
    expect(report.findings?.[0]?.ruleId).toBe('STYLE_IMPORTANT');
    expect(report.findings?.[0]?.ticketStatus).toBe('.button');
    expect(report.findings?.[0]?.line).toBe(2);
  });

  it('when a valid allowlist entry covers !important, should pass', async () => {
    // given: a matching allowlist entry with an owner and a 2-day expiry
    // when: the style check runs
    // then: the exception is allowed
    const root = ws().path;
    writeConfig(root, {});
    writeFile(
      root,
      'src/components/Button.css',
      '.button {\n  color: var(--color-brand) !important;\n}\n'
    );
    writeJson(root, '.peaks/quality/style-allowlist.json', [
      {
        file: 'src/components/Button.css',
        selector: '.button',
        property: 'color',
        value: 'var(--color-brand)',
        owner: 'alice',
        reason: 'third-party override',
        approvedAt: '2026-12-11T00:00:00.000Z',
        expiresAt: '2026-12-13T00:00:00.000Z'
      }
    ]);
    const report = await runStyle(root);
    expect(report.status).toBe('pass');
    expect(report.findings).toEqual([]);
    expect(report.style?.validAllowlistEntries).toEqual([
      {
        file: 'src/components/Button.css',
        selector: '.button',
        property: 'color',
        value: 'var(--color-brand)',
        owner: 'alice',
        reason: 'third-party override',
        expiresAt: '2026-12-13T00:00:00.000Z'
      }
    ]);
    const evidence = readFileSync(join(root, report.evidencePath ?? ''), 'utf8');
    expect(evidence).toContain('"owner": "alice"');
    expect(evidence).toContain('"reason": "third-party override"');
  });

  it('when an allowlist entry expired, should fail on the entry itself', async () => {
    // given: an expired entry for a hit
    // when: the style check runs
    // then: the entry is STYLE_ALLOWLIST_INVALID with the expiry message
    const root = ws().path;
    writeConfig(root, {});
    writeFile(root, 'src/components/Button.css', '.button {\n  color: #ffffff;\n}\n');
    writeJson(root, '.peaks/quality/style-allowlist.json', [
      {
        file: 'src/components/Button.css',
        selector: '.button',
        property: 'color',
        value: '#ffffff',
        owner: 'alice',
        reason: 'legacy',
        approvedAt: '2026-12-09T00:00:00.000Z',
        expiresAt: '2026-12-10T00:00:00.000Z'
      }
    ]);
    const report = await runStyle(root);
    expect(report.status).toBe('fail');
    const invalid = report.findings?.find(
      (finding) => finding.ruleId === 'STYLE_ALLOWLIST_INVALID'
    );
    expect(invalid?.message).toContain('过期');
    expect(invalid?.hitValue).toBe('#ffffff');
  });

  it('when an allowlist entry uses a wildcard file or has no owner, should fail', async () => {
    // given: a wildcard entry and an ownerless entry
    // when: the style check runs
    // then: each entry is invalid and reported
    const root = ws().path;
    writeConfig(root, {});
    writeFile(root, 'src/components/Button.css', '.button {\n  color: #ffffff;\n}\n');
    writeJson(root, '.peaks/quality/style-allowlist.json', [
      {
        file: '*',
        selector: '.button',
        property: 'color',
        value: '#ffffff',
        owner: 'alice',
        reason: 'legacy',
        approvedAt: '2026-12-11T00:00:00.000Z',
        expiresAt: '2026-12-13T00:00:00.000Z'
      },
      {
        file: 'src/components/Button.css',
        selector: '.button',
        property: 'color',
        value: '#000000',
        owner: '',
        reason: 'legacy',
        approvedAt: '2026-12-11T00:00:00.000Z',
        expiresAt: '2026-12-13T00:00:00.000Z'
      }
    ]);
    const report = await runStyle(root);
    expect(report.status).toBe('fail');
    const invalid =
      report.findings?.filter((finding) => finding.ruleId === 'STYLE_ALLOWLIST_INVALID') ?? [];
    expect(invalid).toHaveLength(2);
    expect(invalid.some((finding) => finding.message.includes('wildcard'))).toBe(true);
    expect(invalid.some((finding) => finding.message.includes('owner'))).toBe(true);
  });
});

describe('style check — QA regression coverage', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-style-regression-');

  it('when a named color, hwb or a gradient stop is hardcoded, should fail', async () => {
    // given: every literal color form the rule must know
    // when: the style check runs
    // then: each form is a finding, and a gradient with only tokens passes
    const root = ws().path;
    writeConfig(root, {});
    writeFile(
      root,
      'src/components/Colors.css',
      [
        '.a { color: rebeccapurple; }',
        '.b { background: hwb(120 30% 40%); }',
        '.c { background-image: linear-gradient(#fff, var(--color-brand)); }',
        '.d { background-image: linear-gradient(var(--color-a), var(--color-b)); }'
      ].join('\n')
    );
    const report = await runStyle(root);
    expect(report.status).toBe('fail');
    expect(report.findings?.map((finding) => finding.hitValue)).toEqual([
      'rebeccapurple',
      'hwb(120 30% 40%)',
      'linear-gradient(#fff, var(--color-brand))'
    ]);
  });

  it('when a literal sits beside a token, should fail; a lone token should pass', async () => {
    // given: calc and shorthand values that mix a token with a literal
    // when: the style check runs
    // then: only the mixed values fail, the token-only values pass
    const root = ws().path;
    writeConfig(root, {});
    writeFile(
      root,
      'src/components/Mixed.css',
      [
        '.a { padding: calc(var(--space-4) + 8px); }',
        '.b { border: 2px solid var(--color-brand); }',
        '.c { padding: var(--space-4); }',
        '.d { box-shadow: var(--shadow); }'
      ].join('\n')
    );
    const report = await runStyle(root);
    expect(report.status).toBe('fail');
    expect(report.findings?.map((finding) => finding.ticketStatus)).toEqual(['.a', '.b']);
  });

  it('when React style numbers are used, should fail unless the number is zero', async () => {
    // given: numeric inline styles, which React treats as pixels
    // when: the style check runs
    // then: 8, 14 and 4 fail, and 0 passes
    const root = ws().path;
    writeConfig(root, {});
    writeFile(
      root,
      'src/components/Box.tsx',
      'export function Box() {\n  return <div style={{ padding: 8, fontSize: 14, borderRadius: 4, margin: 0 }} />;\n}\n'
    );
    const report = await runStyle(root);
    expect(report.status).toBe('fail');
    expect(report.findings?.map((finding) => finding.hitValue)).toEqual(['8', '14', '4']);
  });

  it('when the font shorthand hardcodes size or line-height, should fail', async () => {
    // given: font shorthands with literal size and line-height
    // when: the style check runs
    // then: both fail, and a token-only font shorthand passes
    const root = ws().path;
    writeConfig(root, {});
    writeFile(
      root,
      'src/components/Type.css',
      [
        '.a { font: 14px/1.5 var(--font-family); }',
        '.b { font: var(--font-size)/1.5 var(--font-family); }',
        '.c { font: var(--font); }'
      ].join('\n')
    );
    const report = await runStyle(root);
    expect(report.status).toBe('fail');
    expect(report.findings?.map((finding) => finding.ticketStatus)).toEqual(['.a', '.b']);
  });

  it('when an allowlist entry names a file and value but no selector, should be invalid', async () => {
    // given: an entry missing the required selector
    // when: the style check runs
    // then: the entry is invalid and cannot allow the hit
    const root = ws().path;
    writeConfig(root, {});
    writeFile(root, 'src/components/Button.css', '.button {\n  color: #ffffff;\n}\n');
    writeJson(root, '.peaks/quality/style-allowlist.json', [
      {
        file: 'src/components/Button.css',
        property: 'color',
        value: '#ffffff',
        owner: 'alice',
        reason: 'legacy',
        approvedAt: '2026-12-11T00:00:00.000Z',
        expiresAt: '2026-12-13T00:00:00.000Z'
      }
    ]);
    const report = await runStyle(root);
    expect(report.status).toBe('fail');
    const invalid = report.findings?.find(
      (finding) => finding.ruleId === 'STYLE_ALLOWLIST_INVALID'
    );
    expect(invalid?.message).toContain('selector');
    expect(report.style?.validAllowlistEntries).toEqual([]);
  });

  it('when an indented .sass or .styl file is in scope, should not run', async () => {
    // given: extensions with no AST parser in the component directory
    // when: the style check runs
    // then: it is not-run with the unsupported-syntax code, never a silent pass
    const root = ws().path;
    writeConfig(root, {});
    writeFile(root, 'src/components/Button.sass', '.button\n  color: red\n');
    writeFile(root, 'src/components/Card.styl', '.card\n  color red\n');
    const report = await runStyle(root);
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_STYLE_UNSUPPORTED_SYNTAX');
  });
});

describe('style check — parser refusals and scope', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-style-refusal-');

  it('when a stylesheet cannot be parsed, should not run', async () => {
    // given: a CSS file with an unterminated block
    // when: the style check runs
    // then: it is not-run with the parser error, never a regex pass
    const root = ws().path;
    writeConfig(root, {});
    writeFile(root, 'src/components/Broken.css', '.button { color: var(--color-brand);\n');
    const report = await runStyle(root);
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_STYLE_PARSE_FAILED');
    expect(report.findings).toBeNull();
  });

  it('when a component extension has no AST parser, should not run', async () => {
    // given: a .vue component in the component directory
    // when: the style check runs
    // then: it is not-run with the unsupported-syntax code
    const root = ws().path;
    writeConfig(root, {});
    writeFile(root, 'src/components/Button.vue', '<template><button /></template>\n');
    const report = await runStyle(root);
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_STYLE_UNSUPPORTED_SYNTAX');
  });

  it('when page styles are not enabled, should not scan them', async () => {
    // given: a page-private style with a literal and includePageStyles false
    // when: the style check runs
    // then: the page file is ignored
    const root = ws().path;
    writeConfig(root, { pageStyleDirs: ['src/pages'] });
    writeFile(root, 'src/pages/Home.css', '.home { color: #ffffff; }\n');
    const report = await runStyle(root);
    expect(report.status).toBe('pass');
  });

  it('when page styles are enabled, should scan them', async () => {
    // given: the same page style with includePageStyles true
    // when: the style check runs
    // then: the literal is a finding
    const root = ws().path;
    writeConfig(root, { pageStyleDirs: ['src/pages'], includePageStyles: true });
    writeFile(root, 'src/pages/Home.css', '.home { color: #ffffff; }\n');
    const report = await runStyle(root);
    expect(report.status).toBe('fail');
    expect(report.findings?.[0]?.sourceFile).toBe('src/pages/Home.css');
  });

  it('when the same input runs twice, should produce the same findings and result hash', async () => {
    // given: a failing component
    // when: the check runs twice
    // then: the findings and result hash are identical
    const root = ws().path;
    writeConfig(root, {});
    writeFile(root, 'src/components/Button.css', '.button {\n  color: #ffffff;\n}\n');
    const first = await runStyle(root);
    const second = await runStyle(root);
    expect(second.findings).toEqual(first.findings);
    expect(second.resultHash).toBe(first.resultHash);
  });

  it('when the check fails, should carry the three style scorecard dimensions', async () => {
    // given: a hardcoded value
    // when: the style check runs
    // then: token compliance, !important budget and allowlist hygiene are scored
    const root = ws().path;
    writeConfig(root, {});
    writeFile(root, 'src/components/Button.css', '.button {\n  color: #ffffff;\n}\n');
    const report = await runStyle(root);
    expect(report.scorecard?.dimensions.map((dimension) => dimension.dimension)).toEqual([
      'token_compliance',
      'important_budget',
      'allowlist_hygiene'
    ]);
    expect(report.scorecard?.total).toBeLessThan(100);
  });
});
