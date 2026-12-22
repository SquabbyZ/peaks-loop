// tests/unit/services/scan/orphan-doc-orphans.test.ts
//
// Behavior and render coverage for the tech-doc endpoint orphan phase:
// `findDocEndpointOrphans` reads `skills/**/*.md` content, extracts the
// `peaks <subcommand>` endpoints declared in the API inventory section, and
// reports those the CLI does not implement (or that the parent-command table
// already covers), subject to the working-tree/strict visibility gate.
//
// Dimensions covered: behavior, render.
// Omitted:
//   - integration: pure in-memory file maps and virtual paths, no fs/process edge
//   - a11y: returns typed DocEndpointOrphan records, no human-facing CLI text

import { beforeEach, describe, expect, it, vi } from 'vitest';

const extractorHook = vi.hoisted(() => ({
  override: null as null | ((content: string) => string[])
}));

vi.mock('../../../../src/services/scan/orphan-symbols.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/scan/orphan-symbols.js')>();
  return {
    ...actual,
    extractTechDocEndpoints: (content: string) => {
      if (extractorHook.override !== null) return extractorHook.override(content);
      return actual.extractTechDocEndpoints(content);
    }
  };
});

import { declareDimensions } from '../../_setup/4dim-template.js';
import { findDocEndpointOrphans } from '../../../../src/services/scan/orphan-doc-orphans.js';
import type { DeclaredCommands } from '../../../../src/services/scan/orphan-cli-orphans.js';
import type { DocEndpointOrphan, OrphanScope } from '../../../../src/services/scan/orphan-types.js';

declareDimensions(
  'tests/unit/services/scan/orphan-doc-orphans.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'pure in-memory file maps and virtual paths; no filesystem or process edge'
    },
    {
      dim: 'a11y',
      reason: 'returns typed DocEndpointOrphan records; no human-facing CLI text or exit code'
    }
  ]
);

beforeEach(() => {
  extractorHook.override = null;
});

function techDoc(body: string): string {
  return ['# Skill', '', '## Existing API / Component Inventory', body, '', '## Notes', 'end'].join(
    '\n'
  );
}

function scan(input: {
  files: string[];
  fileContents: Map<string, string>;
  declaredCommands?: DeclaredCommands;
  scope?: OrphanScope;
  strict?: boolean;
}): DocEndpointOrphan[] {
  return findDocEndpointOrphans({
    files: input.files,
    fileContents: input.fileContents,
    declaredCommands: input.declaredCommands ?? new Map(),
    scope: input.scope ?? 'all',
    strict: input.strict ?? false
  });
}

describe('behavior — endpoint filtering against declared and parent commands', () => {
  it('when a tech doc declares declared, parent and unknown subcommands, should report only the unknown ones', () => {
    // given: one tech doc naming a declared command, two parent commands and unknown commands
    // when: the doc scan runs in all scope against a declared-command set with known-cmd
    // then: only the undeclared non-parent endpoints are reported
    const content = techDoc(
      [
        'Run `peaks known-cmd`, `peaks request list`, `peaks scan all`,',
        '`peaks ghost-cmd` and `peaks multi word`.'
      ].join('\n')
    );
    const orphans = scan({
      files: ['skills/alpha/SKILL.md'],
      fileContents: new Map([['skills/alpha/SKILL.md', content]]),
      declaredCommands: new Map([['known-cmd', { sourceFile: 'src/cli/commands/known.ts' }]])
    });

    expect(orphans).toEqual([
      { endpoint: 'peaks ghost-cmd', declaredIn: 'tech-doc' },
      { endpoint: 'peaks multi word', declaredIn: 'tech-doc' }
    ]);
  });

  it('when two tech docs declare the same missing endpoint, should deduplicate it', () => {
    // given: two skill docs both naming the same undeclared endpoint
    // when: the doc scan runs
    // then: the endpoint is reported once, not once per file
    const content = techDoc('Call `peaks shared-missing`.');
    const orphans = scan({
      files: ['skills/a/SKILL.md', 'skills/b/reference.md'],
      fileContents: new Map([
        ['skills/a/SKILL.md', content],
        ['skills/b/reference.md', content]
      ])
    });

    expect(orphans).toEqual([{ endpoint: 'peaks shared-missing', declaredIn: 'tech-doc' }]);
  });

  it('when the scope is limited and strict is false, should hide endpoints until all scope or strict mode', () => {
    // given: a tech doc declaring one undeclared endpoint and an empty declared-command set
    // when: scanning under working-tree/git-diff non-strict, all scope, and strict working-tree
    // then: only the all-scope and strict scans report it
    const files = ['skills/alpha/SKILL.md'];
    const fileContents = new Map([['skills/alpha/SKILL.md', techDoc('Use `peaks ghost-cmd`.')]]);

    expect(scan({ files, fileContents, scope: 'working-tree', strict: false })).toEqual([]);
    expect(scan({ files, fileContents, scope: 'git-diff', strict: false })).toEqual([]);
    expect(scan({ files, fileContents, scope: 'all', strict: false })).toEqual([
      { endpoint: 'peaks ghost-cmd', declaredIn: 'tech-doc' }
    ]);
    expect(scan({ files, fileContents, scope: 'working-tree', strict: true })).toEqual([
      { endpoint: 'peaks ghost-cmd', declaredIn: 'tech-doc' }
    ]);
  });

  it('when files are outside skills/, not markdown, or lack content, should ignore them', () => {
    // given: non-skill markdown, non-markdown under skills/, missing and empty content entries
    // when: the doc scan runs
    // then: only the complete skills markdown file contributes endpoints
    const content = techDoc('Run `peaks only-real`.');
    const orphans = scan({
      files: [
        'src/notes.md',
        'nested/skills/guide.md',
        'skills.md',
        'skills/notes.txt',
        'skills/absent.md',
        'skills/empty.md',
        'skills/real/SKILL.md'
      ],
      fileContents: new Map([
        ['src/notes.md', techDoc('Run `peaks wrong-dir`.')],
        ['nested/skills/guide.md', techDoc('Run `peaks nested-wrong`.')],
        ['skills.md', techDoc('Run `peaks flat-wrong`.')],
        ['skills/notes.txt', techDoc('Run `peaks text-wrong`.')],
        ['skills/empty.md', ''],
        ['skills/real/SKILL.md', content]
      ])
    });

    expect(orphans).toEqual([{ endpoint: 'peaks only-real', declaredIn: 'tech-doc' }]);
  });

  it('when a skill markdown has no API inventory section, should return an empty list', () => {
    // given: a skills markdown file with prose but no inventory heading
    // when: the doc scan runs
    // then: no endpoints are reported
    const orphans = scan({
      files: ['skills/alpha/SKILL.md'],
      fileContents: new Map([
        ['skills/alpha/SKILL.md', '# Alpha\n\nRun `peaks ignored-command` somewhere.']
      ])
    });

    expect(orphans).toEqual([]);
  });

  it('when the extractor yields non-peaks or subcommand-less endpoints, should ignore them and still report valid ones', () => {
    // given: an extractor stub returning a non-peaks endpoint, a bare peaks string, an empty subcommand and a valid endpoint
    // when: the doc scan runs
    // then: the malformed endpoints are skipped and only the valid unknown endpoint is reported
    extractorHook.override = () => ['git status', 'peaks', 'peaks ', 'peaks ghost-cmd'];
    const orphans = scan({
      files: ['skills/alpha/SKILL.md'],
      fileContents: new Map([['skills/alpha/SKILL.md', '# stubbed content']])
    });

    expect(orphans).toEqual([{ endpoint: 'peaks ghost-cmd', declaredIn: 'tech-doc' }]);
  });

  it('when no files are supplied, should return an empty orphan list', () => {
    // given: an empty file list and empty content map
    // when: the doc scan runs
    // then: no orphan records are produced
    expect(scan({ files: [], fileContents: new Map() })).toEqual([]);
  });
});

describe('render — orphan record shape', () => {
  it('when an orphan is returned, should expose exactly endpoint and declaredIn', () => {
    // given: one skill doc declaring an unknown endpoint
    // when: the doc scan runs
    // then: the record carries exactly the documented fields
    const [orphan] = scan({
      files: ['skills/alpha/SKILL.md'],
      fileContents: new Map([['skills/alpha/SKILL.md', techDoc('Use `peaks ghost-cmd`.')]])
    });

    expect(orphan).toEqual({ endpoint: 'peaks ghost-cmd', declaredIn: 'tech-doc' });
    expect(Object.keys(orphan ?? {}).sort()).toEqual(['declaredIn', 'endpoint']);
  });
});
