// tests/unit/cli/commands/skill-visibility.test.ts
//
// `peaks skill:visibility` and listSkillsVisibility: marketplace parsing
// (object entries, string entries, missing names/skills), public/internal
// resolution, JSON vs TSV output, name filtering and file-read failures.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

import {
  listSkillsVisibility,
  registerSkillVisibilityCommand,
  type SkillVisibility
} from '../../../../src/cli/commands/skill-visibility.js';

declareDimensions('tests/unit/cli/commands/skill-visibility.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const roots: string[] = [];
let writeSpy: ReturnType<typeof vi.spyOn>;
let output: string[];
let savedExitCode: typeof process.exitCode;

function makeRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-skill-visibility-'));
  roots.push(root);
  return root;
}

function writeMarketplace(root: string, body: unknown): void {
  const pluginDir = join(root, '.claude-plugin');
  mkdirSync(pluginDir, { recursive: true });
  writeFileSync(join(pluginDir, 'marketplace.json'), JSON.stringify(body), 'utf8');
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  output = [];
  writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
    output.push(String(chunk));
    return true;
  }) as unknown as typeof process.stdout.write);
});

afterEach(() => {
  writeSpy.mockRestore();
  process.exitCode = savedExitCode;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

function runVisibilityOn(root: string, args: readonly string[]): Promise<string> {
  output = [];
  const program = new Command();
  program.exitOverride();
  registerSkillVisibilityCommand(program, root);
  return program
    .parseAsync(['skill:visibility', ...args], { from: 'user' })
    .then(() => output.join(''));
}

describe('(behavior) visibility resolution', () => {
  it('when entries mix object and string forms, should map visibility correctly', () => {
    // given: a marketplace with default, explicit-public, internal, nameless and string entries
    // when: listSkillsVisibility reads the repository root
    // then: each entry maps to its resolved name and visibility
    const root = makeRepo();
    writeMarketplace(root, {
      plugins: [
        {
          skills: [
            { name: 'alpha' },
            { name: 'beta', userInvocable: true },
            { name: 'gamma', userInvocable: false },
            {},
            'skills/delta'
          ]
        }
      ]
    });
    const result = listSkillsVisibility(root);
    expect(result).toEqual<SkillVisibility[]>([
      { name: 'alpha', userInvocable: true, visibility: 'public' },
      { name: 'beta', userInvocable: true, visibility: 'public' },
      { name: 'gamma', userInvocable: false, visibility: 'internal' },
      { name: '', userInvocable: true, visibility: 'public' },
      { name: 'delta', userInvocable: true, visibility: 'public' }
    ]);
  });

  it('when the marketplace has no plugins or no skills, should return an empty list', () => {
    // given: two repositories, one with an empty object and one with an empty plugin
    // when: listSkillsVisibility reads both
    // then: both resolve to zero skills
    const empty = makeRepo();
    writeMarketplace(empty, {});
    expect(listSkillsVisibility(empty)).toEqual([]);
    const plugin = makeRepo();
    writeMarketplace(plugin, { plugins: [{}] });
    expect(listSkillsVisibility(plugin)).toEqual([]);
  });
});

describe('(render) visibility output formats', () => {
  it('when --json is passed, should emit a parseable ok envelope with all skills', async () => {
    // given: a marketplace with one public and one internal skill
    // when: skill:visibility runs with --json
    // then: stdout is an ok JSON envelope listing both skills
    const root = makeRepo();
    writeMarketplace(root, {
      plugins: [
        {
          skills: [
            { name: 'public-skill', userInvocable: true },
            { name: 'internal-skill', userInvocable: false }
          ]
        }
      ]
    });
    const text = await runVisibilityOn(root, ['--json']);
    const parsed = JSON.parse(text) as { ok: boolean; skills: SkillVisibility[] };
    expect(parsed.ok).toBe(true);
    expect(parsed.skills.map((skill) => skill.name)).toEqual(['public-skill', 'internal-skill']);
    expect(parsed.skills[1]?.visibility).toBe('internal');
  });

  it('when --json is passed with a matching --name, should return only that skill', async () => {
    // given: a marketplace with two skills
    // when: skill:visibility runs with --name targeting the second
    // then: the envelope carries only the named skill
    const root = makeRepo();
    writeMarketplace(root, {
      plugins: [{ skills: [{ name: 'one' }, { name: 'two', userInvocable: false }] }]
    });
    const text = await runVisibilityOn(root, ['--name', 'two', '--json']);
    const parsed = JSON.parse(text) as { ok: boolean; skills: SkillVisibility[] };
    expect(parsed.skills).toEqual([{ name: 'two', userInvocable: false, visibility: 'internal' }]);
  });

  it('when --name does not match any skill, should emit an empty skills list', async () => {
    // given: a marketplace with one skill
    // when: skill:visibility runs with --name missing
    // then: the JSON envelope lists no skills
    const root = makeRepo();
    writeMarketplace(root, { plugins: [{ skills: [{ name: 'only' }] }] });
    const parsed = JSON.parse(await runVisibilityOn(root, ['--name', 'missing', '--json'])) as {
      ok: boolean;
      skills: SkillVisibility[];
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.skills).toEqual([]);
  });

  it('when --json is omitted, should print one TSV line per skill', async () => {
    // given: a marketplace with public and internal skills
    // when: skill:visibility runs with --list
    // then: stdout is tab-separated name and visibility lines
    const root = makeRepo();
    writeMarketplace(root, {
      plugins: [{ skills: [{ name: 'pub' }, { name: 'priv', userInvocable: false }] }]
    });
    const text = await runVisibilityOn(root, ['--list']);
    expect(text).toBe('pub\tpublic\npriv\tinternal\n');
  });

  it('when --name filters in TSV mode, should print only the matching line', async () => {
    // given: a marketplace with two public skills
    // when: skill:visibility runs with --name alpha and no JSON
    // then: only alpha's TSV line is written
    const root = makeRepo();
    writeMarketplace(root, { plugins: [{ skills: [{ name: 'alpha' }, { name: 'beta' }] }] });
    expect(await runVisibilityOn(root, ['--name', 'alpha'])).toBe('alpha\tpublic\n');
  });
});

describe('(integration) marketplace file reading', () => {
  it('when the marketplace file is missing, should throw from listSkillsVisibility', () => {
    // given: an empty repository root with no marketplace file
    // when: listSkillsVisibility reads it
    // then: the missing file surfaces as a thrown error
    const root = makeRepo();
    expect(() => listSkillsVisibility(root)).toThrow();
  });

  it('when the marketplace file is malformed JSON, should throw a parse error', () => {
    // given: a marketplace file containing invalid JSON
    // when: listSkillsVisibility reads it
    // then: the parse failure throws instead of returning defaults
    const root = makeRepo();
    const pluginDir = join(root, '.claude-plugin');
    mkdirSync(pluginDir, { recursive: true });
    writeFileSync(join(pluginDir, 'marketplace.json'), '{not-json', 'utf8');
    expect(() => listSkillsVisibility(root)).toThrow();
  });
});

describe('(a11y) registered command surface', () => {
  it('when the command runs with a missing repository, should surface the read error', async () => {
    // given: a repository without a marketplace file
    // when: skill:visibility runs through the registered command
    // then: the thrown read error reaches the caller
    const root = makeRepo();
    await expect(runVisibilityOn(root, ['--json'])).rejects.toThrow();
  });

  it('when the command is registered, should expose its options and description', () => {
    // given: a fresh commander program
    // when: registerSkillVisibilityCommand installs the command
    // then: the command name, options and description are present
    const program = new Command();
    registerSkillVisibilityCommand(program, makeRepo());
    const cmd = program.commands.find((entry) => entry.name() === 'skill:visibility');
    expect(cmd?.description()).toBe('List skill visibility (public vs internal)');
    const help = cmd?.helpInformation() ?? '';
    expect(help).toContain('--list');
    expect(help).toContain('--name <name>');
    expect(help).toContain('--json');
  });
});
