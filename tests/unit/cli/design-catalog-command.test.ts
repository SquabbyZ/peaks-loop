// tests/unit/cli/design-catalog-command.test.ts
//
// The `design system catalog|fetch` and `design template catalog|fetch` mounts:
// four leaves on the existing `design` parent, their help surface, a local
// catalog envelope and the slug refusal exit code.
//
// Dimensions covered:
//   - render:      the registered help and the JSON envelope
//   - behavior:    the local catalog run and the slug refusal
//   - a11y:        a refusal exits 2 with a stable code
//   - integration: omitted — the on-disk/GitHub matrix lives in the design suite
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import { registerDesignCommands } from '../../../src/cli/commands/design-commands.js';
import {
  registerDesignSystemCommand,
  runDesignSystemCatalog,
  runDesignSystemFetch
} from '../../../src/cli/commands/design-system-command.js';
import { registerDesignTemplateCommand } from '../../../src/cli/commands/design-template-command.js';

declareDimensions(
  'tests/unit/cli/design-catalog-command.test.ts',
  ['render', 'behavior', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'the on-disk and injected GitHub matrix lives in open-design-catalog/fetch.test.ts'
    }
  ]
);

const SESSION = 'sid-1';
const roots: string[] = [];
type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  data: { entries?: { id: string; source: string }[]; source?: string };
};

afterEach(() => {
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function workspace(): string {
  const created = mkdtempSync(join(tmpdir(), 'peaks-od-cli-'));
  roots.push(created);
  return created;
}

function registered(): Command {
  const program = new Command();
  const io = makeCapturedIo().io;
  registerDesignCommands(program, io);
  registerDesignSystemCommand(program, io);
  registerDesignTemplateCommand(program, io);
  return program;
}

function leaf(parent: string, leafName: string): Command {
  const program = registered();
  const design = program.commands.find((command) => command.name() === 'design');
  const group = design?.commands.find((command) => command.name() === parent);
  const command = group?.commands.find((entry) => entry.name() === leafName);
  if (command === undefined) throw new Error(`design ${parent} ${leafName} is not registered`);
  return command;
}

function localSystem(root: string): void {
  const dir = join(root, 'design-systems', 'alpha');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'manifest.json'),
    JSON.stringify({
      schemaVersion: 'od-design-system-project/v1',
      id: 'alpha',
      name: 'Alpha',
      category: 'Productivity & SaaS',
      source: {},
      files: { design: 'DESIGN.md', tokens: 'tokens.css' }
    })
  );
}

let savedExitCode: typeof process.exitCode;
beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});
afterEach(() => {
  process.exitCode = savedExitCode;
});

describe('Scenario: render — the registered leaves', () => {
  it('when the command tree renders, should expose both leaves on both parents', () => {
    // given: the design parent with the system and template registers
    // when: each leaf help is rendered
    // then: the expected flags appear and no top-level command was added
    expect(leaf('system', 'catalog').helpInformation()).toContain('--source');
    expect(leaf('system', 'fetch').helpInformation()).toContain('--slug <slug>');
    expect(leaf('template', 'catalog').helpInformation()).toContain('--dir <path>');
    expect(leaf('template', 'fetch').helpInformation()).toContain('--with-assets');
    const program = registered();
    expect(program.commands.some((command) => command.name() === 'template')).toBe(false);
  });
});

describe('Scenario: behavior — the local catalog envelope', () => {
  it('when a local systems tree is catalogued, should print the entries and exit 0', async () => {
    // given: a local package
    // when: the system catalog runs as JSON
    // then: the envelope names the entry with source local and exits 0
    const root = workspace();
    localSystem(root);
    const { io, captured } = makeCapturedIo();
    await runDesignSystemCatalog(
      { project: root, dir: root, source: 'local', sessionId: SESSION, json: true },
      io
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('design.system.catalog');
    expect(envelope.data.source).toBe('local');
    expect(envelope.data.entries?.[0]?.id).toBe('alpha');
    expect(process.exitCode).toBe(0);
  });
});

describe('Scenario: a11y — refusals carry a stable code', () => {
  it('when the slug is not a strict slug, should print the refusal and exit 2', async () => {
    // given: a slug with spaces
    // when: the system fetch runs as JSON
    // then: the refusal code is the slug code and the exit code is 2
    const { io, captured } = makeCapturedIo();
    await runDesignSystemFetch(
      { project: workspace(), slug: 'Not A Slug', sessionId: SESSION, json: true },
      io
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_FETCH_SLUG_INVALID');
    expect(process.exitCode).toBe(2);
  });
});
