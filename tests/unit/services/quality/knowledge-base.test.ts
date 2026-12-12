// tests/unit/services/quality/knowledge-base.test.ts
//
// The project knowledge base: index routing, stable sections, a miss that asks
// instead of fabricating, missing docs/sections, cross-skill citation refusal,
// sensitive-content redaction, the shipped default base, and the generation
// evidence hook.
//
// Dimensions covered:
//   - behavior:    match/miss, gaps, redaction, generation integration
//   - render:      the parsed sections and routing rules
//   - integration: real Markdown files under a temp project and the shipped base
//   - a11y:        omitted — the CLI envelope is asserted in the knowledge CLI test

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { loadKnowledge, matchKnowledge } from '~/src/services/quality/quality-knowledge-load.js';
import {
  inputFields,
  parseRules,
  parseSections
} from '~/src/services/quality/quality-knowledge-parse.js';
import { generateTestCases } from '~/src/services/quality/quality-testcase-generate.js';

declareDimensions(
  'tests/unit/services/quality/knowledge-base.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'the CLI envelope is asserted in the knowledge CLI test' }]
);

const NOW = '2026-12-13T00:00:00.000Z';
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const ws = withTmpWorkspacePerTest('peaks-knowledge-');
const INDEX = [
  '# Index',
  '',
  '| keyword | doc |',
  '| --- | --- |',
  '| profile, user | interfaces/profile.md |',
  '| database, query | middleware/db.md |'
].join('\n');
const INTERFACE = [
  'kind: interface',
  '# Profile service',
  '## Purpose',
  'Read and update the profile.',
  '## Call method',
  'POST /v1/profile',
  '## Input fields',
  '- displayName: string, required',
  '## Output field tree',
  '- data.id: string'
].join('\n');

function root(): string {
  return ws().path;
}

function writeKb(files: Readonly<Record<string, string>>): void {
  for (const [path, content] of Object.entries(files)) {
    const file = join(root(), '.peaks', 'quality', 'knowledge', path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content, 'utf8');
  }
}

function load(): ReturnType<typeof loadKnowledge> {
  return loadKnowledge({ projectRoot: root() });
}

describe('(behavior) the loader resolves routing rules and reports gaps', () => {
  it('when the index routes a keyword to a doc, should match it', () => {
    // given: an index, an interface doc and a middleware doc
    // when: a profile scenario is matched
    // then: the interface doc is returned and the keyword is recorded
    writeKb({
      'index.md': INDEX,
      'interfaces/profile.md': INTERFACE,
      'middleware/db.md': 'kind: middleware\n# DB\n## Query keywords\n- profile\n'
    });
    const report = load();
    expect(report.status).toBe('ready');
    const match = matchKnowledge(report, 'update the user profile display name');
    expect(match.status).toBe('ready');
    expect(match.matched.map((doc) => doc.path)).toContain('interfaces/profile.md');
    expect(match.keywords).toContain('profile');
  });

  it('when no keyword matches, should be NOT-RUN with an ask and no fabricated doc', () => {
    // given: a loaded base
    // when: an unrelated scenario is matched
    // then: the result is not-run, has no doc and carries a plain-language ask
    writeKb({
      'index.md': INDEX,
      'interfaces/profile.md': INTERFACE,
      'middleware/db.md': 'kind: middleware\n# DB\n## Query keywords\n- profile\n'
    });
    const match = matchKnowledge(load(), 'send an invoice reminder');
    expect(match.status).toBe('not-run');
    expect(match.matched).toEqual([]);
    expect(match.gaps[0]?.kind).toBe('no-route');
    expect(match.gaps[0]?.ask).toContain("don't have that knowledge");
  });

  it('when the index routes to a missing doc, should be NOT-RUN and ask for it', () => {
    // given: an index rule whose doc does not exist
    // when: the base is loaded
    // then: the missing doc is a named gap and the ask names the path
    writeKb({ 'index.md': INDEX });
    const report = load();
    expect(report.status).toBe('not-run');
    expect(report.gaps.map((entry) => entry.kind)).toContain('doc-missing');
    expect(report.gaps[0]?.detail).toContain('interfaces/profile.md');
  });

  it('when an interface doc has no input fields, should report a missing section', () => {
    // given: an interface doc without `## Input fields`
    // when: the base is loaded
    // then: the section gap is returned, never a guessed field list
    writeKb({
      'index.md': INDEX,
      'interfaces/profile.md': 'kind: interface\n# Profile\n## Purpose\nupdate\n',
      'middleware/db.md': 'kind: middleware\n# DB\n## Query keywords\n- profile\n'
    });
    const report = load();
    expect(report.status).toBe('not-run');
    expect(report.gaps.map((entry) => entry.kind)).toContain('section-missing');
  });

  it('when a doc cites a path outside the knowledge root, should refuse it', () => {
    // given: an interface doc citing a skill file outside the base
    // when: the base is loaded
    // then: the cross-skill citation is a gap and the base is not ready
    writeKb({
      'index.md': INDEX,
      'interfaces/profile.md': `${INTERFACE}\nSee \`../../skills/peaks-qa/SKILL.md\`.`,
      'middleware/db.md': 'kind: middleware\n# DB\n## Query keywords\n- profile\n'
    });
    const report = load();
    expect(report.status).toBe('not-run');
    expect(report.gaps.map((entry) => entry.kind)).toContain('cross-skill-citation');
  });

  it('when a doc carries a secret or PII, should redact it and report the gap', () => {
    // given: a doc with an email and a password
    // when: the base is loaded
    // then: the stored doc is redacted, the values are absent and a gap names it
    writeKb({
      'index.md': INDEX,
      'interfaces/profile.md': `${INTERFACE}\nContact user@example.com password=supersecret123`,
      'middleware/db.md': 'kind: middleware\n# DB\n## Query keywords\n- profile\n'
    });
    const report = load();
    expect(report.status).toBe('not-run');
    expect(report.gaps.map((entry) => entry.kind)).toContain('sensitive-content');
    const text = report.docs.map((doc) => doc.redactedText).join('\n');
    expect(text).not.toContain('user@example.com');
    expect(text).not.toContain('supersecret123');
    expect(text).toContain('[REDACTED:');
  });

  it('when the middleware doc has no query keywords, should report a missing section', () => {
    // given: a middleware doc without `## Query keywords`
    // when: the base is loaded
    // then: the section gap is returned
    writeKb({
      'index.md': INDEX,
      'interfaces/profile.md': INTERFACE,
      'middleware/db.md': 'kind: middleware\n# DB\n'
    });
    expect(load().gaps.map((entry) => entry.kind)).toContain('section-missing');
  });
});

describe('(render) the parser reads routing rules and stable sections', () => {
  it('when the index table is parsed, should return one rule per doc', () => {
    // given: an index table with two rules
    // when: the rules are parsed
    // then: the keywords are split and the doc paths are kept
    const rules = parseRules(INDEX);
    expect(rules).toHaveLength(2);
    expect(rules[0]?.keywords).toEqual(['profile', 'user']);
    expect(rules[0]?.docPath).toBe('interfaces/profile.md');
  });

  it('when a doc is parsed, should expose its headings and input fields', () => {
    // given: the interface doc
    // when: its sections and fields are read
    // then: the headings are stable and the field name is extracted
    const sections = parseSections(INTERFACE);
    expect(sections.map((section) => section.heading)).toContain('Input fields');
    const doc = {
      path: 'interfaces/profile.md',
      title: 'Profile service',
      kind: 'interface' as const,
      sections,
      redactedText: INTERFACE
    };
    expect(inputFields(doc)).toEqual(['displayName']);
  });
});

describe('(integration) the shipped base and the generation evidence hook', () => {
  it('when the repository default base is loaded, should be ready without cross-skill citations', () => {
    // given: the shipped `.peaks/quality/knowledge` base
    // when: it is loaded from the repository root
    // then: it is ready and no doc cites a skill file
    const report = loadKnowledge({ projectRoot: REPO_ROOT });
    expect(report.status).toBe('ready');
    expect(report.docs.length).toBeGreaterThanOrEqual(4);
    for (const doc of report.docs) {
      expect(doc.redactedText).not.toContain('skills/');
    }
    const match = matchKnowledge(report, 'update the profile display name');
    expect(match.status).toBe('ready');
    expect(match.matched.some((doc) => doc.kind === 'interface')).toBe(true);
  });

  it('when a matched knowledge base is passed to generation, should record it in evidence', () => {
    // given: a loaded and matched base
    // when: generation runs with the match
    // then: the evidence carries the matched doc and the knowledge status
    writeKb({
      'index.md': INDEX,
      'interfaces/profile.md': INTERFACE,
      'middleware/db.md': 'kind: middleware\n# DB\n## Query keywords\n- profile\n'
    });
    const match = matchKnowledge(load(), 'profile update');
    const outcome = generateTestCases({
      projectRoot: root(),
      requirementText: '# Profile update\n\nPOST /v1/profile\nMaximum length 30 characters.\n',
      threshold: 85,
      now: NOW,
      knowledge: match
    });
    const evidence = JSON.parse(readFileSync(join(root(), outcome.evidencePath), 'utf8')) as {
      knowledge?: { status: string; matched: Array<{ title: string }> };
    };
    expect(evidence.knowledge?.status).toBe('ready');
    expect(evidence.knowledge?.matched.some((doc) => doc.title === 'Profile service')).toBe(true);
  });
});
