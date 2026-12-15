// tests/unit/hooks/code-gate-quality-containment.test.ts
//
// `peaks-quality` and `peaks-race-quality` own only `.peaks/quality/` and
// `.peaks/_runtime/`. This file pins the driver-scoped containment rule in
// `decideGateAction`: every accepted spelling inside those directories is
// allowed, every target outside them is denied with the prohibited-edit marker,
// a symlink/junction escape is caught by the canonical reading, and the other
// drivers keep their exact earlier behavior.
//
// Dimensions covered:
//   - behavior:    pure verdicts for allow, deny, and unchanged other drivers
//   - integration: a real junction inside the project escaping the boundary
//   - a11y:        the reason and message a denial carries
//
// The JSON envelope of the CLI is asserted in code-gate-quality-cli.test.ts.

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { decideGateAction } from '~/src/services/hooks/pre-tool-code-gate';
import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/hooks/code-gate-quality-containment.test.ts',
  ['behavior', 'integration', 'a11y'],
  [
    {
      dim: 'render',
      reason: 'the CLI JSON envelope is asserted in code-gate-quality-cli.test.ts'
    }
  ]
);

const QUALITY_DRIVERS = ['peaks-quality', 'peaks-race-quality'] as const;

const tmpRoots: string[] = [];
const junctions: string[] = [];

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-quality-containment-'));
  tmpRoots.push(root);
  mkdirSync(join(root, '.peaks', 'quality'), { recursive: true });
  mkdirSync(join(root, '.peaks', '_runtime', 'sid', 'quality'), { recursive: true });
  mkdirSync(join(root, 'qa'), { recursive: true });
  mkdirSync(join(root, 'docs'), { recursive: true });
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, '.peaks', 'config.json'), JSON.stringify({ schemaVersion: 1 }));
  return root;
}

afterEach(() => {
  while (junctions.length > 0) {
    const junction = junctions.pop();
    if (junction !== undefined) unlinkSync(junction);
  }
  while (tmpRoots.length > 0) {
    const root = tmpRoots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

describe('(behavior) quality-lane containment inside decideGateAction', () => {
  it('when a quality driver writes inside its allowed directories, should allow every accepted spelling', () => {
    // given: a project with both allowed quality-lane directories
    // when: each quality driver edits and writes targets in each spelling
    // then: every call is allowed
    const root = makeProject();
    const spellings = [
      '.peaks/quality/config.json',
      '.peaks/_runtime/sid/quality/report.md',
      '.peaks\\quality\\config.json',
      '.peaks\\_runtime\\sid\\quality\\report.md',
      './.peaks/quality/config.json',
      join(root, '.peaks', 'quality', 'abs.md'),
      join(root, '.peaks', '_runtime', 'sid', 'quality', 'abs-report.md')
    ];

    for (const driver of QUALITY_DRIVERS) {
      for (const filePath of spellings) {
        const verdict = decideGateAction('Write', { file_path: filePath }, driver, {
          projectRoot: root,
          toolCwd: root
        });
        expect(verdict.action, `${driver}: ${filePath}`).toBe('allow');
      }
    }
  });

  it('when a quality driver targets anything outside its directories, should deny the call', () => {
    // given: a project whose only allowed quality directories are .peaks/quality and .peaks/_runtime
    // when: each quality driver writes a target outside those directories
    // then: every call is denied with the boundary reason and prohibited-edit marker
    const root = makeProject();
    const denied = [
      'qa/perf.md',
      'README.md',
      'docs/report.md',
      'src/foo.ts',
      '.peaks/memory/foo.md',
      '../outside.md',
      '.peaks/quality/../qa/x.md',
      '.peaks/_runtime/../qa/x.md',
      '.peaks/quality/',
      '.peaks/quality',
      join(root, 'qa', 'perf.md')
    ];

    for (const driver of QUALITY_DRIVERS) {
      for (const filePath of denied) {
        const verdict = decideGateAction('Edit', { file_path: filePath }, driver, {
          projectRoot: root,
          toolCwd: root
        });
        expect(verdict.action, `${driver}: ${filePath}`).toBe('deny');
        if (verdict.action !== 'deny') continue;
        expect(verdict.reason).toContain('quality-lane directory boundary');
        expect(verdict.message).toContain('PEAKS_CODE_PROHIBITED_DIRECT_EDIT');
        expect(verdict.message).toContain(filePath);
        expect(verdict.message).toContain(driver);
        expect(verdict.message).toContain('.peaks/quality/');
        expect(verdict.message).toContain('.peaks/_runtime/');
      }
    }
  });

  it('when the driver is absent or another skill, should keep the existing verdicts unchanged', () => {
    // given: a project and the drivers that are not quality lanes
    // when: each driver targets a hard-blocked source file, a root report and a README
    // then: null and peaks-code still deny only hard-blocked families, while the fast lane opens them
    const root = makeProject();
    const cases: ReadonlyArray<{
      readonly driver: string | null;
      readonly path: string;
      readonly action: 'allow' | 'deny';
    }> = [
      { driver: null, path: 'README.md', action: 'allow' },
      { driver: null, path: 'src/foo.ts', action: 'deny' },
      { driver: null, path: 'qa/perf.md', action: 'allow' },
      { driver: 'peaks-code', path: 'README.md', action: 'allow' },
      { driver: 'peaks-code', path: 'src/foo.ts', action: 'deny' },
      { driver: 'peaks-code', path: 'qa/perf.md', action: 'allow' },
      { driver: 'peaks-race-code', path: 'src/foo.ts', action: 'allow' },
      { driver: 'peaks-race-code', path: 'qa/perf.md', action: 'allow' },
      { driver: 'peaks-race-code', path: 'README.md', action: 'allow' }
    ];

    for (const item of cases) {
      const verdict = decideGateAction('Edit', { file_path: item.path }, item.driver, {
        projectRoot: root,
        toolCwd: root
      });
      expect(verdict.action, `${String(item.driver)}: ${item.path}`).toBe(item.action);
    }
  });

  it('when no project root is supplied, should keep the lexical quality-lane verdict', () => {
    // given: no project root, so canonical resolution does not apply
    // when: a quality driver targets an allowed path and a root-level path
    // then: the lexical reading decides allow and deny as before
    const allowed = decideGateAction(
      'Write',
      { file_path: '.peaks/quality/config.json' },
      'peaks-quality'
    );
    const denied = decideGateAction('Write', { file_path: 'qa/perf.md' }, 'peaks-quality');
    expect(allowed.action).toBe('allow');
    expect(denied.action).toBe('deny');
  });

  it('when the driver name only resembles a quality lane, should not apply the containment rule', () => {
    // given: driver spellings that are not an exact whole-string quality driver name
    // when: each edits qa/perf.md, which a quality driver would be denied
    // then: the existing unrelated-driver verdict stands (allow)
    const root = makeProject();
    const nearMisses = [
      'peaks-quality-v2',
      'PEAKS-QUALITY',
      ' peaks-quality',
      'peaks-race-quality '
    ];

    for (const driver of nearMisses) {
      const verdict = decideGateAction('Edit', { file_path: 'qa/perf.md' }, driver, {
        projectRoot: root,
        toolCwd: root
      });
      expect(verdict.action, driver).toBe('allow');
    }
  });
});

describe('(integration) canonical reading catches an escaping symlink or junction', () => {
  it('when .peaks/quality escapes through a junction, should deny the write through it', () => {
    // given: a project whose .peaks/quality/escape junction points at qa/
    // when: a quality driver writes .peaks/quality/escape/x.md
    // then: the lexical reading is allowed but the canonical reading lands in qa/ and denies
    const root = makeProject();
    const junction = join(root, '.peaks', 'quality', 'escape');
    symlinkSync(join(root, 'qa'), junction, process.platform === 'win32' ? 'junction' : 'dir');
    junctions.push(junction);

    for (const driver of QUALITY_DRIVERS) {
      const verdict = decideGateAction(
        'Write',
        { file_path: '.peaks/quality/escape/x.md' },
        driver,
        { projectRoot: root, toolCwd: root }
      );
      expect(verdict.action, driver).toBe('deny');
      if (verdict.action !== 'deny') continue;
      expect(verdict.reason).toContain('quality-lane directory boundary');
    }
  });

  it('when a junction escapes the project root, should deny both allowed prefixes for both drivers', () => {
    // given: a project with junctions under .peaks/quality/ and .peaks/_runtime/ pointing at a sibling dir outside the project
    // when: each quality driver writes through each junction
    // then: canonical resolution lands outside the project root (null) and the write is denied
    const root = makeProject();
    const outside = mkdtempSync(join(tmpdir(), 'peaks-quality-outside-'));
    tmpRoots.push(outside);
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    const escapes = [
      {
        junction: join(root, '.peaks', 'quality', 'escape'),
        filePath: '.peaks/quality/escape/x.md'
      },
      {
        junction: join(root, '.peaks', '_runtime', 'escape'),
        filePath: '.peaks/_runtime/escape/x.md'
      }
    ];
    for (const escape of escapes) {
      symlinkSync(outside, escape.junction, linkType);
      junctions.push(escape.junction);
    }

    for (const driver of QUALITY_DRIVERS) {
      for (const escape of escapes) {
        const verdict = decideGateAction('Write', { file_path: escape.filePath }, driver, {
          projectRoot: root,
          toolCwd: root
        });
        expect(verdict.action, `${driver}: ${escape.filePath}`).toBe('deny');
        if (verdict.action !== 'deny') continue;
        expect(verdict.reason).toContain('quality-lane directory boundary');
        expect(verdict.message).toContain('PEAKS_CODE_PROHIBITED_DIRECT_EDIT');
      }
    }
  });
});

describe('(a11y) a denial names the boundary it crossed', () => {
  it('when a quality-lane write is denied, should name the path, driver and allowed directories', () => {
    // given: a project and a quality driver targeting a root-level file
    // when: the gate verdict is taken for qa/perf.md
    // then: the message names the requested path, the driver and both allowed directories
    const root = makeProject();
    const verdict = decideGateAction('Edit', { file_path: 'qa/perf.md' }, 'peaks-quality', {
      projectRoot: root,
      toolCwd: root
    });

    expect(verdict.action).toBe('deny');
    if (verdict.action !== 'deny') return;
    expect(verdict.reason).toContain('quality-lane directory boundary');
    expect(verdict.message).toContain('PEAKS_CODE_PROHIBITED_DIRECT_EDIT: qa/perf.md');
    expect(verdict.message).toContain('peaks-quality');
    expect(verdict.message).toContain('.peaks/quality/');
    expect(verdict.message).toContain('.peaks/_runtime/');
  });
});
