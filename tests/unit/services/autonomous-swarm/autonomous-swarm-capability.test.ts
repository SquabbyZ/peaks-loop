// tests/unit/services/autonomous-swarm/autonomous-swarm-capability.test.ts
//
// Coverage for planCapabilityReuse: absent docs directory, absent or unreadable
// docs, bullet parsing (including CRLF and malformed lines), source trust
// levels, and the 50-entry truncation cap.
//
// Dimensions covered: behavior, integration, render.
// Omitted: a11y (returns structured capability metadata with no human-facing
// text or exit code).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { planCapabilityReuse } from '../../../../src/services/autonomous-swarm/autonomous-swarm-capability.js';

declareDimensions(
  'tests/unit/services/autonomous-swarm/autonomous-swarm-capability.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason: 'returns structured capability metadata; no human-facing text or exit code'
    }
  ]
);

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-swarm-capability-'));
  roots.push(root);
  return root;
}

function writeDoc(root: string, name: string, content: string): void {
  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(join(root, 'docs', name), content, 'utf8');
}

function manyBullets(count: number, prefix: string): string {
  return Array.from({ length: count }, (_, i) => `- ${prefix}-${i}: purpose ${i}`).join('\n');
}

describe('integration — docs directory and file boundary', () => {
  it('when the docs directory is absent, should return an empty untruncated result', () => {
    // given: a workspace with no docs directory
    // when: planCapabilityReuse runs
    // then: no entries, no truncation and no warnings are returned
    const root = makeRoot();

    const result = planCapabilityReuse({ workspaceRoot: root });

    expect(result).toEqual({ entries: [], truncated: false, warnings: [] });
  });

  it('when the docs directory is empty, should return an empty untruncated result', () => {
    // given: a workspace whose docs directory exists but has no files
    // when: planCapabilityReuse runs
    // then: both docs are treated as absent
    const root = makeRoot();
    mkdirSync(join(root, 'docs'), { recursive: true });

    const result = planCapabilityReuse({ workspaceRoot: root });

    expect(result).toEqual({ entries: [], truncated: false, warnings: [] });
  });

  it('when one capability doc is missing, should skip it and parse the other', () => {
    // given: only accessRepo.md exists
    // when: planCapabilityReuse runs
    // then: only access-repo entries are returned
    const root = makeRoot();
    writeDoc(root, 'accessRepo.md', '- local-tool: Local capability\n');

    const result = planCapabilityReuse({ workspaceRoot: root });

    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]?.source).toBe('accessRepo.md');
    expect(result.truncated).toBe(false);
    expect(result.warnings).toEqual([]);
  });

  it('when a doc path is a directory, should treat the read failure as an absent doc', () => {
    // given: docs/accessRepo.md is a directory and mcpServer.md is a valid file
    // when: planCapabilityReuse runs
    // then: the unreadable doc is skipped and the MCP doc is still parsed
    const root = makeRoot();
    mkdirSync(join(root, 'docs', 'accessRepo.md'), { recursive: true });
    writeDoc(root, 'mcpServer.md', '- remote-tool: Remote capability\n');

    const result = planCapabilityReuse({ workspaceRoot: root });

    expect(result.entries).toEqual([
      {
        source: 'mcpServer.md',
        purpose: 'Remote capability',
        trustLevel: 'external',
        activation: 'metadata-only — read from mcpServer.md, never invoked',
        risk: 'external'
      }
    ]);
  });

  it('when a doc uses CRLF line endings, should parse every bullet', () => {
    // given: an accessRepo.md body with Windows line endings
    // when: planCapabilityReuse runs
    // then: both bullets are parsed without stray carriage returns
    const root = makeRoot();
    writeDoc(
      root,
      'accessRepo.md',
      '# Access\r\n* web-search: Search the web\r\n- code: Run code\r\n'
    );

    const result = planCapabilityReuse({ workspaceRoot: root });

    expect(result.entries.map((entry) => entry.purpose)).toEqual(['Search the web', 'Run code']);
    expect(result.entries.map((entry) => entry.source)).toEqual(['accessRepo.md', 'accessRepo.md']);
  });
});

describe('behavior — bullet parsing and source ordering', () => {
  it('when both docs contain bullets, should parse entries in source order with trust levels', () => {
    // given: accessRepo.md bullets (including malformed lines and indentation) and mcpServer.md
    // when: planCapabilityReuse runs
    // then: valid bullets are parsed in file order and malformed lines are ignored
    const root = makeRoot();
    writeDoc(
      root,
      'accessRepo.md',
      [
        '# Access repo',
        '',
        '- tool-core: Core workspace tool',
        '* notation:  Rich text note  ',
        '   - indented-tool: Indented purpose',
        'not a bullet',
        '- missing-colon',
        '- bad name: has space in name',
        '- : no name',
        '- empty-purpose:',
        '- extra: purpose: with colon'
      ].join('\n')
    );
    writeDoc(root, 'mcpServer.md', '- remote-api: Calls the external API\n');

    const result = planCapabilityReuse({ workspaceRoot: root });

    expect(result).toEqual({
      entries: [
        {
          source: 'accessRepo.md',
          purpose: 'Core workspace tool',
          trustLevel: 'internal',
          activation: 'metadata-only — read from accessRepo.md, never invoked',
          risk: 'internal'
        },
        {
          source: 'accessRepo.md',
          purpose: 'Rich text note',
          trustLevel: 'internal',
          activation: 'metadata-only — read from accessRepo.md, never invoked',
          risk: 'internal'
        },
        {
          source: 'accessRepo.md',
          purpose: 'Indented purpose',
          trustLevel: 'internal',
          activation: 'metadata-only — read from accessRepo.md, never invoked',
          risk: 'internal'
        },
        {
          source: 'accessRepo.md',
          purpose: 'purpose: with colon',
          trustLevel: 'internal',
          activation: 'metadata-only — read from accessRepo.md, never invoked',
          risk: 'internal'
        },
        {
          source: 'mcpServer.md',
          purpose: 'Calls the external API',
          trustLevel: 'external',
          activation: 'metadata-only — read from mcpServer.md, never invoked',
          risk: 'external'
        }
      ],
      truncated: false,
      warnings: []
    });
  });

  it('when a doc has exactly the 50-entry cap, should mark the result truncated', () => {
    // given: a doc with exactly 50 valid bullets
    // when: planCapabilityReuse runs
    // then: 50 entries are returned with a TRUNCATED warning
    const root = makeRoot();
    writeDoc(root, 'accessRepo.md', manyBullets(50, 'cap'));

    const result = planCapabilityReuse({ workspaceRoot: root });

    expect(result.entries).toHaveLength(50);
    expect(result.truncated).toBe(true);
    expect(result.warnings).toEqual(['TRUNCATED']);
  });

  it('when a doc exceeds the 50-entry cap, should stop collecting and skip later docs', () => {
    // given: 51 bullets in accessRepo.md and one bullet in mcpServer.md
    // when: planCapabilityReuse runs
    // then: only the first 50 access-repo entries are kept and the MCP doc is not read
    const root = makeRoot();
    writeDoc(root, 'accessRepo.md', manyBullets(51, 'cap'));
    writeDoc(root, 'mcpServer.md', '- remote-api: Never reached\n');

    const result = planCapabilityReuse({ workspaceRoot: root });

    expect(result.entries).toHaveLength(50);
    expect(result.entries.some((entry) => entry.source === 'mcpServer.md')).toBe(false);
    expect(result.entries[49]?.purpose).toBe('purpose 49');
    expect(result.truncated).toBe(true);
    expect(result.warnings).toEqual(['TRUNCATED']);
  });
});

describe('render — capability entry shape', () => {
  it('when a capability is parsed, should expose only the five metadata-only fields', () => {
    // given: one valid capability bullet
    // when: planCapabilityReuse returns
    // then: the entry carries exactly the expected keys and types
    const root = makeRoot();
    writeDoc(root, 'accessRepo.md', '- only-tool: Only purpose\n');

    const result = planCapabilityReuse({ workspaceRoot: root });
    const entry = result.entries[0];

    expect(Object.keys(entry ?? {}).sort()).toEqual([
      'activation',
      'purpose',
      'risk',
      'source',
      'trustLevel'
    ]);
    expect(entry?.activation).toContain('metadata-only');
    expect(result.truncated).toBe(false);
  });
});
