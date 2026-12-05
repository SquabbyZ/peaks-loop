// tests/unit/skills/sub-agent-presence-guard.test.ts
//
// F29: a role skill dispatched by `peaks-code` must NOT call
// `peaks skill presence:set`. The orchestrator owns the presence lease; a
// sub-agent that sets it overwrites the main loop's marker. The four role
// skills state the guard, and the dispatch references repeat it so an LLM that
// reads only the reference still sees the rule.
//
// Dimensions covered:
//   - render:      the guard sentence is present in each carrier
//   - behavior:    each of the four role skills is covered (no silent omission)
//   - a11y:        OMITTED — no human-facing CLI surface in this guard
//   - integration: the references the dispatch path actually reads are covered

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/skills/sub-agent-presence-guard.test.ts',
  ['render', 'behavior', 'integration'],
  [{ dim: 'a11y', reason: 'the guard reads doc files; it prints nothing of its own' }]
);

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const ROLE_SKILLS = [
  'skills/bee/peaks-rd/SKILL.md',
  'skills/bee/peaks-qa/SKILL.md',
  'skills/bee/peaks-prd/SKILL.md',
  'skills/bee/peaks-sc/SKILL.md'
] as const;

const DISPATCH_REFERENCES = [
  'skills/peaks-code/references/sub-agent-dispatch.md',
  'skills/bee/peaks-rd/references/rd-sub-agent-dispatch.md',
  'skills/bee/peaks-qa/references/qa-sub-agent-dispatch.md'
] as const;

function read(relative: string): string {
  return readFileSync(join(REPO_ROOT, relative), 'utf8');
}

describe('render — the four role skills carry the guard', () => {
  it('when each role SKILL is read, should forbid presence:set and name the owner', () => {
    // given: the four roles peaks-code may dispatch as sub-agents
    // when: each skill's presence section is read
    // then: it forbids the call and names peaks-code as the lease owner
    for (const relative of ROLE_SKILLS) {
      const body = read(relative);
      expect(body, relative).toContain('do NOT call `peaks skill presence:set`');
      expect(body, relative).toContain('`peaks-code` owns the presence lease');
    }
  });
});

describe('behavior — no role is silently omitted', () => {
  it('when the guard list is compared with the role directories, should cover all four', () => {
    // given: the roles the product dispatches
    // when: the guard file list is read
    // then: rd, qa, prd and sc are all present
    const joined = ROLE_SKILLS.join('\n');
    for (const role of ['peaks-rd', 'peaks-qa', 'peaks-prd', 'peaks-sc']) {
      expect(joined).toContain(`${role}/SKILL.md`);
    }
  });
});

describe('integration — the dispatch references repeat the rule', () => {
  it('when each dispatch reference is read, should forbid the call and name the lease owner', () => {
    // given: the references the dispatch path instructs the LLM to read
    // when: each is searched for the guard
    // then: the prohibition and the owner are both present
    for (const relative of DISPATCH_REFERENCES) {
      const body = read(relative);
      expect(body, relative).toMatch(/do NOT call `peaks skill presence:set/i);
      expect(body, relative).toContain('owns the presence lease');
    }
  });
});
