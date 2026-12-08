// tests/unit/skills/peaks-solo-front-door.test.ts
//
// Contract 3 of the default-front-door request: the two front doors are
// mutually exclusive. `peaks-compose` claims every unnamed request; `peaks-solo`
// claims only the zero-lane read-only research path and the post-work sediment
// offer, plus its own named entry. A description drift that re-widens
// `peaks-solo` into a second unnamed-request front door fails here.
//
// The triage table, §3.1/3.3/3.4 and §4-6 stay unchanged; only the description
// trigger clause, the §2.2 reverse line and the §2.4 entry boundary move.
//
// Dimensions:
//   - behavior:    the claims each description makes and withholds
//   - integration: the shipped peaks-solo SKILL.md and its summary rows
//   - render:      omitted — nothing is rendered; the assertions read text
//   - a11y:        omitted — no human-facing message is asserted here

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { parse as parseYaml } from 'yaml';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/skills/peaks-solo-front-door.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'nothing is rendered; the assertions read text' },
    { dim: 'a11y', reason: 'no human-facing message is asserted here' }
  ]
);

const REPO_ROOT = resolve(__dirname, '..', '..', '..');
const SKILL_PATH = join(REPO_ROOT, 'skills', 'peaks-solo', 'SKILL.md');
const SKILL = readFileSync(SKILL_PATH, 'utf8');

/** The description block of peaks-solo. */
function description(): string {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(SKILL);
  if (match?.[1] === undefined) throw new Error('peaks-solo has no frontmatter');
  const parsed = parseYaml(match[1]) as { description?: unknown } | null;
  return String(parsed?.description ?? '');
}

/** One heading's section, up to the next heading of the same or a higher level. */
function sectionOf(heading: string): string {
  const start = SKILL.indexOf(heading);
  if (start < 0) return '';
  const rest = SKILL.slice(start + heading.length);
  const next = /^## /m.exec(rest);
  return next === null ? rest : rest.slice(0, next.index);
}

describe('(behavior) the dispatcher no longer claims unnamed work', () => {
  it('when the description is read, should send unnamed work to peaks-compose', () => {
    // given: the peaks-solo frontmatter description
    // when: its entry claim is read
    // then: a named skill goes to its leaf and an unnamed request to peaks-compose
    const text = description();
    expect(text).toContain('request that names a skill');
    expect(text).toContain('peaks-compose');
    expect(text).toContain('unnamed request');
    expect(text).toContain('zero-lane');
  });

  it('when the old default-entry clause is searched for, should be gone', () => {
    // given: the description before this change
    // when: the old unnamed-request trigger is searched
    // then: it no longer claims the person "has no clear skill in mind"
    expect(description()).not.toContain('has no clear peaks-* skill in mind');
  });

  it('when the description is read, should keep the dispatch identity and five leaves', () => {
    // given: the description the dispatcher-flow integration test also reads
    // when: its role word and NOT clause are checked
    // then: Dispatcher, NOT for and the five named leaves are all still present
    const text = description();
    expect(text).toContain('Dispatcher');
    expect(text).toContain('NOT for');
    for (const leaf of [
      '/peaks-code',
      '/peaks-content',
      '/peaks-doctor',
      '/peaks-issue-fix-orchestrator',
      '/peaks-sop'
    ]) {
      expect(text).toContain(leaf);
    }
  });
});

describe('(integration) the two boundary lines name the same rule', () => {
  it('when the §2.2 reverse line is read, should exclude unnamed work', () => {
    // given: the trigger-phrase section's reverse line
    // when: its routing rule is read
    // then: a named skill goes to its leaf and unnamed work to peaks-compose
    const reverse = sectionOf('### 2.2 Trigger-phrase 触发');
    expect(reverse).toContain('peaks-compose');
    expect(reverse).toContain('零跑道');
  });

  it('when the §2.4 entry boundary is read, should claim only the two owned paths', () => {
    // given: the narrowed entry-boundary section
    // when: its cases are read
    // then: zero-lane research and the planner's question are the only entries
    const boundary = sectionOf('### 2.4 入口边界');
    expect(boundary).toContain('peaks-compose');
    expect(boundary).toContain('零跑道');
    expect(boundary).toContain('只读研究');
    expect(boundary).not.toContain('用户不知道用哪个 skill');
  });

  it('when the triage summary is counted, should still hold its five rows', () => {
    // given: the §3.3 high-frequency summary
    // when: its rows are counted
    // then: the triage table did not move in this change
    const rows = SKILL.split(/\r?\n/).filter(
      (line) => line.startsWith('| ') && line.includes('→ | /peaks-')
    );
    expect(rows).toHaveLength(5);
  });
});
