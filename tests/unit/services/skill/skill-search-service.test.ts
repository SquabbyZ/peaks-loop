// tests/unit/services/skill/skill-search-service.test.ts
//
// Behaviour of the skill-pool search service: schema validation, visibility
// filtering, AND-composed tag/domain/query filters, substring scoring, trigger
// extraction and metadata degradation. The registry listing is mocked to a
// controlled fixture while SKILL.md metadata is read from real temp files.
//
// Dimensions covered: behavior, integration.
// Omitted: render (returns a structured result array, no renderer) and a11y
// (no terminal or UI surface; names/descriptions are asserted as data).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { skillsDir } from 'peaks-loop-shared/paths';
import {
  __skillsDirForTests,
  searchSkills,
  SkillSearchInputSchema,
  SkillSearchResultSchema,
  type SkillSearchResult
} from '../../../../src/services/skill/skill-search-service.js';

type FixtureSkill = {
  name: string;
  description: string;
  directory: string;
  skillPath: string;
  visibility?: string;
};

const control = vi.hoisted(() => ({
  skills: [] as FixtureSkill[]
}));

vi.mock('../../../../src/services/skills/skill-registry.js', () => ({
  listSkills: async () => control.skills
}));

declareDimensions(
  'tests/unit/services/skill/skill-search-service.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'returns a typed result array with no output renderer' },
    { dim: 'a11y', reason: 'no terminal or UI surface; assertions are on structured data' }
  ]
);

const roots: string[] = [];

function tempDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-skill-search-'));
  roots.push(root);
  return root;
}

function writeText(filePath: string, body: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, body, 'utf8');
}

function skillFile(name: string, metadata: { tags?: string; domain?: string }): string {
  const metadataLines: string[] = [];
  if (metadata.tags !== undefined) metadataLines.push(`  tags: ${metadata.tags}`);
  if (metadata.domain !== undefined) metadataLines.push(`  domain: ${metadata.domain}`);
  const lines = [
    '---',
    `name: ${name}`,
    `description: Fixture skill ${name}`,
    ...(metadataLines.length > 0 ? ['metadata:', ...metadataLines] : []),
    '---',
    ''
  ];
  return lines.join('\n');
}

function entry(
  root: string,
  name: string,
  description: string,
  directory: string,
  visibility?: string
): FixtureSkill {
  return {
    name,
    description,
    directory,
    skillPath: join(root, directory, 'SKILL.md'),
    ...(visibility !== undefined ? { visibility } : {})
  };
}

function buildFixture(root: string): FixtureSkill[] {
  writeText(
    join(root, 'alpha-code', 'SKILL.md'),
    skillFile('alpha-code', { tags: 'orchestrator, code', domain: 'code' })
  );
  writeText(
    join(root, 'zeta-code', 'SKILL.md'),
    skillFile('zeta-code', { tags: 'code', domain: 'code' })
  );
  writeText(
    join(root, 'beta-solo', 'SKILL.md'),
    skillFile('beta-solo', { tags: 'triage, solo', domain: 'triage' })
  );
  writeText(
    join(root, 'peaks-doctor', 'SKILL.md'),
    skillFile('peaks-doctor', { tags: 'doctor', domain: 'doctor' })
  );
  writeText(
    join(root, 'gamma-plain', 'SKILL.md'),
    skillFile('gamma-plain', { tags: ' , alpha , , beta', domain: 'content' })
  );
  writeText(join(root, 'eta-only', 'SKILL.md'), skillFile('eta-only', {}));
  writeText(join(root, 'epsilon-bad', 'SKILL.md'), 'no frontmatter at all\n');
  return [
    entry(
      root,
      'alpha-code',
      'Use when coding. Triggers on `/peaks-code`, "write code". Also runs code checks.',
      'alpha-code'
    ),
    entry(root, 'zeta-code', 'Another code helper.', 'zeta-code'),
    entry(
      root,
      'beta-solo',
      'Triage helper for requests. Triggers on "solo", `triage`.',
      'beta-solo'
    ),
    entry(root, 'peaks-doctor', 'Doctor skill. Triggers on "doctor".', 'peaks-doctor', 'internal'),
    entry(root, 'gamma-plain', 'Plain description with no trigger marker.', 'gamma-plain'),
    entry(root, 'eta-only', 'Triggers on "only"', 'eta-only'),
    entry(root, 'delta-broken', 'Broken metadata. Triggers on "broken".', 'delta-missing'),
    entry(root, 'epsilon-bad', 'Malformed skill. Triggers on "malformed".', 'epsilon-bad')
  ];
}

let root = '';

beforeEach(() => {
  root = tempDir();
  control.skills = buildFixture(root);
});

afterEach(() => {
  control.skills = [];
  for (const temp of roots.splice(0)) rmSync(temp, { recursive: true, force: true });
});

describe('behavior — schema validation, filters and scoring', () => {
  it('when schema defaults apply, should default limit to twenty and includeInternal to false', () => {
    // given: a minimal valid input with only a query
    // when: the schema parses it
    // then: defaults fill limit and includeInternal
    const parsed = SkillSearchInputSchema.parse({ query: 'code' });
    expect(parsed).toEqual({ query: 'code', limit: 20, includeInternal: false });
  });

  it('when no filter is supplied, should reject the input with the at-least-one message', async () => {
    // given: an empty search input
    // when: searchSkills validates it
    // then: the promise rejects with the schema guidance
    await expect(searchSkills({})).rejects.toThrow(
      /At least one of --query \/ --tag \/ --domain is required/
    );
    await expect(searchSkills({ query: 'code', limit: 0 })).rejects.toThrow();
  });

  it('when a query matches descriptions and triggers, should score and sort matches while hiding internal skills', async () => {
    // given: the fixture pool with two code-domain skills and one internal doctor skill
    // when: searching for "code"
    // then: both code skills return in score order with the expected math
    const results = await searchSkills({ query: 'code' });
    expect(results.map((result) => result.name)).toEqual(['alpha-code', 'zeta-code']);
    expect(results.map((result) => result.matchScore)).toEqual([0.625, 0.1667]);
    expect(SkillSearchResultSchema.array().parse(results)).toEqual(results);
    expect(results[0]).toEqual({
      name: 'alpha-code',
      description:
        'Use when coding. Triggers on `/peaks-code`, "write code". Also runs code checks.',
      triggers: ['/peaks-code', 'write code'],
      tags: ['orchestrator', 'code'],
      domain: 'code',
      matchScore: 0.625
    });
  });

  it('when the only match is internal, should hide it unless includeInternal is true', async () => {
    // given: an internal peaks-doctor skill matching the query doctor
    // when: searching with and without includeInternal
    // then: the default search is empty and the opt-in returns the internal skill
    expect(await searchSkills({ query: 'doctor' })).toEqual([]);
    const included = await searchSkills({ query: 'doctor', includeInternal: true });
    expect(included.map((result) => result.name)).toEqual(['peaks-doctor']);
    expect(included[0]?.tags).toEqual(['doctor']);
    expect(included[0]?.domain).toBe('doctor');
  });

  it('when a query matches nothing, should return an empty array', async () => {
    // given: a query string absent from every fixture description and trigger
    // when: searching for it
    // then: the result is an empty array rather than an error
    expect(await searchSkills({ query: 'zzzz-no-match' })).toEqual([]);
  });

  it('when tag and domain filters are combined, should match tags case-insensitively and require all filters to agree', async () => {
    // given: fixture skills carrying orchestrator, triage, code and content tags/domains
    // when: searching with individual and combined filters
    // then: tags match case-insensitively and domain plus tag filters compose with AND
    expect((await searchSkills({ tag: 'ORCHESTRATOR' })).map((r) => r.name)).toEqual([
      'alpha-code'
    ]);
    expect(await searchSkills({ tag: 'orchestrator', domain: 'triage' })).toEqual([]);
    expect((await searchSkills({ domain: 'triage' })).map((r) => r.name)).toEqual(['beta-solo']);
    expect(await searchSkills({ tag: 'missing-tag' })).toEqual([]);
  });

  it('when tag metadata has empty entries and surrounding spaces, should trim and filter them', async () => {
    // given: gamma-plain whose tags line is " , alpha , , beta" and domain content
    // when: searching by the alpha tag
    // then: the trimmed tag matches and empty entries are dropped
    const results = await searchSkills({ tag: 'alpha' });
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      name: 'gamma-plain',
      tags: ['alpha', 'beta'],
      domain: 'content',
      triggers: [],
      matchScore: 1
    });
  });

  it('when no query is given, should assign full score and sort ties by name and respect limit', async () => {
    // given: two code-domain skills that both score 1 without a query
    // when: searching by domain and by domain with limit one
    // then: results sort by name ascending and limit truncates to the first
    const all = await searchSkills({ domain: 'code' });
    expect(all.map((result) => result.name)).toEqual(['alpha-code', 'zeta-code']);
    expect(all.every((result) => result.matchScore === 1)).toBe(true);
    const limited = await searchSkills({ domain: 'code', limit: 1 });
    expect(limited.map((result) => result.name)).toEqual(['alpha-code']);
  });

  it('when a skill metadata file is missing or malformed, should still return it with empty metadata', async () => {
    // given: delta-broken with a missing file and epsilon-bad with invalid frontmatter
    // when: searching for each description keyword
    // then: both are returned with empty tags and domain while triggers still parse
    const broken = await searchSkills({ query: 'broken' });
    expect(broken).toHaveLength(1);
    expect(broken[0]).toMatchObject({
      name: 'delta-broken',
      tags: [],
      domain: '',
      triggers: ['broken']
    });
    const malformed = await searchSkills({ query: 'malformed' });
    expect(malformed).toHaveLength(1);
    expect(malformed[0]).toMatchObject({
      name: 'epsilon-bad',
      tags: [],
      domain: '',
      triggers: ['malformed']
    });
  });

  it('when a description ends right after a trigger token, should extract the tokens without a period', async () => {
    // given: eta-only whose description is Triggers on "only" with no trailing period
    // when: searching for only
    // then: the trigger list contains the single token
    const results = await searchSkills({ query: 'only' });
    expect(results).toHaveLength(1);
    expect(results[0]?.triggers).toEqual(['only']);
    expect(results[0]?.tags).toEqual([]);
    expect(results[0]?.domain).toBe('');
  });
});

describe('integration — on-disk metadata reading and test export', () => {
  it('when metadata is read from disk files, should expose the skillsDir re-export for tests', () => {
    // given: the service module's test-only export
    // when: compared with the shared skillsDir constant
    // then: both resolve to the same directory string
    expect(__skillsDirForTests).toBe(skillsDir);
  });

  it('when results are produced from disk-backed metadata, should keep the typed result shape', async () => {
    // given: a search across the fixture pool
    // when: results are parsed by the result schema
    // then: every result carries the required fields with valid ranges
    const results: SkillSearchResult[] = await searchSkills({ tag: 'code' });
    const parsed = SkillSearchResultSchema.array().parse(results);
    expect(parsed.map((result) => result.name)).toEqual(['alpha-code', 'zeta-code']);
    for (const result of parsed) {
      expect(result.matchScore).toBeGreaterThanOrEqual(0);
      expect(result.matchScore).toBeLessThanOrEqual(1);
    }
  });
});
