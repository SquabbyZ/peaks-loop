import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { declareDimensions } from '../_setup/4dim-template.js';
import { checkDesignSourceOnly } from '../../../src/services/design/design-check.js';
import { initDesignContract } from '../../../src/services/design/design-init.js';
import { writeConformanceEvidence } from '../../../src/services/design/design-evidence.js';

declareDimensions('tests/unit/design/motion-gate-wiring.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeApp(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-motion-gate-'));
  roots.push(root);
  mkdirSync(join(root, 'src', 'styles'), { recursive: true });
  mkdirSync(join(root, 'src', 'routes'), { recursive: true });
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ dependencies: { react: '19.0.0', tailwindcss: '4.3.2' } }),
    'utf8'
  );
  writeFileSync(join(root, 'src', 'main.tsx'), 'export {}', 'utf8');
  writeFileSync(
    join(root, 'src', 'styles', 'theme.css'),
    '@theme { --color-primary: #0f62fe; }\n',
    'utf8'
  );
  writeFileSync(join(root, 'src', 'routes', 'a.tsx'), 'export const A = () => <div />;\n', 'utf8');
  return root;
}

const ACCEPT = {
  allowSourceOnly: true,
  acceptNote: 'I accept source-only for this pilot'
} as const;

const STACKED = {
  schemaVersion: 1,
  routes: {
    '/': [
      {
        name: 'parallax-scrolling',
        heavy: true,
        fallback: 'static hero',
        reducedMotion: 'static hero'
      },
      {
        name: 'scrollytelling',
        heavy: true,
        fallback: 'linear article',
        reducedMotion: 'linear article'
      }
    ]
  }
};

describe('Scenario: behavior — the motion contract gates the G1 check', () => {
  it('when the motion contract stacks heavy patterns, should fail with the stable code', async () => {
    // given: an adopted app whose page declares two heavy patterns on one route
    // when: the source-only check runs
    // then: the check fails and its findings carry the stacking code
    const root = makeApp();
    await initDesignContract({ projectRoot: root });
    writeFileSync(join(root, 'design', 'motion.json'), JSON.stringify(STACKED), 'utf8');
    const result = await checkDesignSourceOnly({
      projectRoot: root,
      changedFiles: ['src/routes/a.tsx'],
      ...ACCEPT
    });
    expect(result.verdict).toBe('fail');
    expect(result.checks.g1_source.status).toBe('fail');
    expect(result.findings.map((finding) => finding.code)).toContain('DESIGN_MOTION_STACKING');
  });

  it('when no motion contract is declared, should leave the check unchanged', async () => {
    // given: an adopted app with a clean page and no design/motion.json
    // when: the source-only check runs with an acceptance
    // then: it passes with no motion finding, because an absent contract is not-applicable
    const root = makeApp();
    await initDesignContract({ projectRoot: root });
    const result = await checkDesignSourceOnly({
      projectRoot: root,
      changedFiles: ['src/routes/a.tsx'],
      ...ACCEPT
    });
    expect(result.verdict).toBe('pass');
    expect(result.findings).toEqual([]);
  });

  it('when the project has no frontend app, should stay not-applicable', async () => {
    // given: a repository with no frontend evidence
    // when: the check runs
    // then: it is not-applicable rather than blocked or adopted
    const root = mkdtempSync(join(tmpdir(), 'peaks-motion-none-'));
    roots.push(root);
    writeFileSync(join(root, 'README.md'), '# notes\n', 'utf8');
    const result = await checkDesignSourceOnly({
      projectRoot: root,
      changedFiles: ['README.md']
    });
    expect(result.verdict).toBe('not-applicable');
  });
});

describe('Scenario: integration — the --gate evidence carries motion findings', () => {
  it('when the gate writes evidence for a motion failure, should record the code', async () => {
    // given: the failing motion check above
    // when: the conformance evidence pair is written
    // then: the markdown names the motion finding and the fail verdict
    const root = makeApp();
    await initDesignContract({ projectRoot: root });
    writeFileSync(join(root, 'design', 'motion.json'), JSON.stringify(STACKED), 'utf8');
    const result = await checkDesignSourceOnly({
      projectRoot: root,
      changedFiles: ['src/routes/a.tsx'],
      ...ACCEPT
    });
    const written = await writeConformanceEvidence({
      projectRoot: root,
      sessionId: 'session-1',
      rid: 'rid-1',
      result
    });
    const markdown = readFileSync(written.markdownPath, 'utf8');
    expect(markdown).toContain('schemaVersion: 1');
    expect(markdown).toContain('sha256: ');
    expect(markdown).toContain('design-conformance: fail');
    expect(markdown).toContain('DESIGN_MOTION_STACKING (fail) design/motion.json:0');
    expect(markdown).toContain("route '/' stacks 2 heavy patterns");
  });
});
