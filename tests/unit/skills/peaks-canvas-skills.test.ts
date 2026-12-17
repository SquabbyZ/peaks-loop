// tests/unit/skills/peaks-canvas-skills.test.ts
//
// Locks the two visualization skills (peaks-canvas and peaks-race-canvas) to
// the behaviour the maintainer asked for: a full visualisation lane with
// downstream/Playwright MCP evidence, analysis/feedback and monitoring loops,
// reference budgets, and a bounded single-visual fast lane with escalation.
//
// Dimensions covered:
//   - render:      SKILL.md and reference prose carry the required markers
//   - behavior:    test prompts exist with the expected-outcome contract
//   - integration: the real skills tree, references and quality baseline agree
//   - a11y:        omitted — documentation has no human-facing surface of its own

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/skills/peaks-canvas-skills.test.ts',
  ['render', 'behavior', 'integration'],
  [
    {
      dim: 'a11y',
      reason: 'the references are documentation; assertion messages are their surface'
    }
  ]
);

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SKILLS = join(REPO_ROOT, 'skills');
const CANVAS = join(SKILLS, 'peaks-canvas');
const RACE = join(SKILLS, 'peaks-race-canvas');
const QUALITY_BASELINE = join(REPO_ROOT, '.peaks', 'lint', 'skill-quality-baseline.json');

const CANVAS_MARKERS = [
  'Peaks-Loop Canvas',
  'Primary-deliverable triage',
  'peaks-design',
  'peaks-rd',
  'peaks-qa',
  'Playwright MCP',
  'analysis-feedback.md',
  'monitoring-alerting.md',
  'library-g6.md',
  'library-cytoscape.md',
  'library-3d-force-graph.md',
  'lite-fps-meter',
  'stats.js',
  'stats-gl',
  '@wesbos/fps-meter',
  'monitor-api',
  '3d-force-graph',
  'cytoscape',
  'G6',
  'analysis-<rid>.md',
  'feedback-<rid>.md',
  'monitor-<rid>.md',
  'qiankun',
  'Hard rules'
] as const;

const RACE_MARKERS = [
  'Peaks-Loop Race Canvas',
  'When this lane applies',
  'one bounded change',
  'Escalate immediately',
  'visual-quick.md',
  'peaks-canvas',
  'peaks-code',
  'peaks-race-design',
  'Never fake',
  'Hard rules'
] as const;

const REQUIRED_REFERENCES = [
  'visualization-methodology.md',
  'visualization-libraries.md',
  'library-cytoscape.md',
  'library-3d-force-graph.md',
  'library-g6.md',
  'analysis-feedback.md',
  'monitoring-alerting.md'
] as const;

function read(path: string): string {
  return readFileSync(path, 'utf8');
}

function frontmatter(file: string): { name: string; description: string } {
  const text = read(file);
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const raw = match?.[1];
  if (raw === undefined) throw new Error(`${file} has no frontmatter`);
  const parsed = parseYaml(raw) as { name?: unknown; description?: unknown } | null;
  if (typeof parsed?.name !== 'string' || typeof parsed?.description !== 'string') {
    throw new Error(`${file} has no usable name/description`);
  }
  return { name: parsed.name, description: parsed.description };
}

describe('Scenario: render — both skills carry their required markers', () => {
  it('when peaks-canvas SKILL.md is read, should carry the full-lane contract markers', () => {
    // given: the shipped peaks-canvas SKILL.md
    // when: it is searched for the required markers
    // then: every marker is present
    const text = read(join(CANVAS, 'SKILL.md'));
    for (const marker of CANVAS_MARKERS) {
      expect(text, `peaks-canvas SKILL.md must contain "${marker}"`).toContain(marker);
    }
  });

  it('when peaks-race-canvas SKILL.md is read, should carry the fast-lane contract markers', () => {
    // given: the shipped peaks-race-canvas SKILL.md
    // when: it is searched for the required markers
    // then: every marker is present
    const text = read(join(RACE, 'SKILL.md'));
    for (const marker of RACE_MARKERS) {
      expect(text, `peaks-race-canvas SKILL.md must contain "${marker}"`).toContain(marker);
    }
  });

  it('when references are inspected, should state downstream/Playwright MCP, FPS tools and AntV skills', () => {
    // given: the peaks-canvas reference documents
    // when: the downstream, monitoring and library sections are read
    // then: every required concept is named
    const analysis = read(join(CANVAS, 'references', 'analysis-feedback.md'));
    expect(analysis).toContain('Downstream + Playwright MCP measurement');
    expect(analysis).toContain('browser_evaluate');
    expect(analysis).toContain('analysis-<rid>.md');
    const monitoring = read(join(CANVAS, 'references', 'monitoring-alerting.md'));
    for (const name of [
      'lite-fps-meter',
      'stats.js',
      'stats-gl',
      '@wesbos/fps-meter',
      'monitor-api'
    ]) {
      expect(monitoring).toContain(name);
    }
    expect(monitoring).toContain('Downstream usage');
    expect(monitoring).toContain('devDependencies');
    expect(monitoring).toContain('npx');
    const g6 = read(join(CANVAS, 'references', 'library-g6.md'));
    expect(g6).toContain('antvis/chart-visualization-skills');
    expect(g6).toContain('render()');
    expect(g6).toContain('draw()');
    expect(g6).toContain('enableWorker');
    const libraries = read(join(CANVAS, 'references', 'visualization-libraries.md'));
    expect(libraries).toContain('ui-layouts/uilayouts');
    expect(libraries).toContain('antvis/chart-visualization-skills');
  });
});

describe('Scenario: budget — reference documents stay inside knowledge-governance caps', () => {
  it('when peaks-canvas references are counted, should hold at most 8 markdown docs', () => {
    // given: the references directory of peaks-canvas
    // when: markdown documents are counted and required ones checked
    // then: the cap holds and every required document exists
    const dir = join(CANVAS, 'references');
    const docs = readdirSync(dir).filter((name) => name.endsWith('.md'));
    expect(docs.length).toBeLessThanOrEqual(8);
    for (const required of REQUIRED_REFERENCES) {
      expect(existsSync(join(dir, required)), `missing reference ${required}`).toBe(true);
    }
  });

  it('when every peaks-canvas reference is measured, should be at most 250 lines', () => {
    // given: every markdown reference under peaks-canvas
    // when: each document's line count is measured
    // then: each stays at or below the 250-line cap
    const dir = join(CANVAS, 'references');
    for (const name of readdirSync(dir).filter((entry) => entry.endsWith('.md'))) {
      const lines = read(join(dir, name)).split('\n').length;
      expect(lines, `${name} exceeds 250 lines`).toBeLessThanOrEqual(251);
    }
  });

  it('when SKILL.md cites its references, should cite every required local doc', () => {
    // given: peaks-canvas and peaks-race-canvas SKILL.md
    // when: their reference citations are read
    // then: every required local document is cited
    const text = read(join(CANVAS, 'SKILL.md'));
    for (const required of REQUIRED_REFERENCES) {
      expect(text, `SKILL.md must cite references/${required}`).toContain(`references/${required}`);
    }
    expect(read(join(RACE, 'SKILL.md'))).toContain('references/visual-quick.md');
  });

  it('when the fast-lane reference is measured, should stay within budget', () => {
    // given: the peaks-race-canvas quick reference
    // when: its file and line count are checked
    // then: it exists and stays within the 250-line cap
    const quick = join(RACE, 'references', 'visual-quick.md');
    expect(statSync(quick).isFile()).toBe(true);
    expect(read(quick).split('\n').length).toBeLessThanOrEqual(251);
  });
});

function assertWellFormedPrompts(name: string, dir: string): void {
  const file = join(dir, 'test_prompts.json');
  const prompts = JSON.parse(read(file)) as Array<Record<string, unknown>>;
  expect(Array.isArray(prompts)).toBe(true);
  expect(prompts.length).toBeGreaterThanOrEqual(3);
  const ids = new Set<string>();
  for (const prompt of prompts) {
    expect(typeof prompt.id).toBe('string');
    expect(String(prompt.id).startsWith(`${name}-`)).toBe(true);
    expect(ids.has(String(prompt.id))).toBe(false);
    ids.add(String(prompt.id));
    expect(typeof prompt.prompt).toBe('string');
    expect(String(prompt.prompt).length).toBeGreaterThan(10);
    expect(typeof prompt.expectedOutcome).toBe('string');
    expect(String(prompt.expectedOutcome).length).toBeGreaterThan(20);
  }
}

describe('Scenario: behavior — test prompts pin routing and escalation expectations', () => {
  it('when peaks-canvas test_prompts.json is read, should hold at least 3 well-formed unique prompts', () => {
    // given: the peaks-canvas test prompts file
    // when: the JSON is parsed and fields are checked
    // then: at least 3 unique, well-formed prompts exist
    assertWellFormedPrompts('peaks-canvas', CANVAS);
  });

  it('when peaks-race-canvas test_prompts.json is read, should hold at least 3 well-formed unique prompts', () => {
    // given: the peaks-race-canvas test prompts file
    // when: the JSON is parsed and fields are checked
    // then: at least 3 unique, well-formed prompts exist
    assertWellFormedPrompts('peaks-race-canvas', RACE);
  });

  it('when the race prompts are read, should include an escalation case and a bounded tweak case', () => {
    // given: the peaks-race-canvas test prompts
    // when: their expected outcomes are joined
    // then: escalation and fast-lane wording is present
    const prompts = JSON.parse(read(join(RACE, 'test_prompts.json'))) as Array<{
      expectedOutcome: string;
    }>;
    const text = prompts
      .map((p) => p.expectedOutcome)
      .join('\n')
      .toLowerCase();
    expect(text).toContain('escalat');
    expect(text).toContain('fast lane');
  });
});

describe('Scenario: integration — skill identity and quality baseline agree', () => {
  it('when both SKILL.md frontmatters are parsed, should match their directory names', () => {
    // given: both new skills on disk
    // when: their frontmatter is parsed
    // then: names match directories and descriptions mention each other
    expect(frontmatter(join(CANVAS, 'SKILL.md')).name).toBe('peaks-canvas');
    expect(frontmatter(join(RACE, 'SKILL.md')).name).toBe('peaks-race-canvas');
    expect(frontmatter(join(CANVAS, 'SKILL.md')).description).toContain('peaks-race-canvas');
    expect(frontmatter(join(RACE, 'SKILL.md')).description).toContain('peaks-canvas');
  });

  it('when the quality baseline is read, should carry both skills with no hard findings', () => {
    // given: the committed skill-quality baseline
    // when: the two new skill entries are read
    // then: both exist with no hard findings
    const baseline = JSON.parse(read(QUALITY_BASELINE)) as {
      skills: Record<string, { hardFindings?: unknown[] }>;
    };
    for (const name of ['peaks-canvas', 'peaks-race-canvas']) {
      expect(baseline.skills[name], `baseline missing ${name}`).toBeDefined();
      expect(baseline.skills[name]?.hardFindings ?? []).toEqual([]);
    }
  });
});
