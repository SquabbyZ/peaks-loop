// tests/unit/cli/_code-control-helpers.ts
//
// Shared fixtures for the `peaks code control` suites. This is NOT a test file:
// it holds no `it()` call, so the unit config (`tests/unit/**/*.test.ts`) does
// not collect it.

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { Command } from 'commander';

import { registerCodeControlCommands } from '~/src/cli/commands/code-control-commands.js';
import type { ControlContract } from '~/src/services/control/control-contract-types.js';
import { contractStorePath } from '~/src/services/control/contract-store.js';

/** A throwaway project root; the store writes under it. */
export function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), 'peaks-control-cli-'));
}

/** A stdout sink that records every chunk the command emits. */
export interface Capture {
  readonly write: (text: string) => void;
  readonly text: () => string;
}

export function capture(): Capture {
  let buffer = '';
  return {
    write: (text: string) => {
      buffer += text;
    },
    text: () => buffer
  };
}

/** The control group as `peaks code control` registers it. */
export function makeProgram(sink?: (text: string) => void): Command {
  const program = new Command();
  const code = program.command('code', { hidden: true });
  const io = sink === undefined ? {} : { stdout: sink };
  registerCodeControlCommands(code, io as never);
  program.exitOverride();
  return program;
}

export const PREFIX = ['node', 'peaks', 'code', 'control'];

/** A complete contract that reads back as valid, with overridable fields. */
export function aContract(overrides: Partial<ControlContract> = {}): ControlContract {
  return {
    lane: 'peaks-code',
    controlledQuantity: 'correctness',
    constraint: 'single slice',
    failureCost: 'needs-discovery',
    evidenceDensity: 'pre-and-post',
    declaredAt: '2026-11-29T00:00:00.000Z',
    criteriaSetVersion: '0123456789abcdef',
    ...overrides
  };
}

/** Write a raw document straight into a lane's store slot, bypassing validation. */
export function writeRawDocument(root: string, lane: string, document: unknown): void {
  writeRawText(root, lane, JSON.stringify(document, null, 2));
}

/** Write arbitrary text straight into a lane's store slot, bypassing validation. */
export function writeRawText(root: string, lane: string, text: string): void {
  const file = contractStorePath(root, lane);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, 'utf8');
}

/** The subcommand with the given name, or a loud failure. */
export function subcommand(parent: Command, name: string): Command {
  const found = parent.commands.find((command) => command.name() === name);
  if (found === undefined) throw new Error(`subcommand ${name} is not registered`);
  return found;
}

/** The option with the given flags, or a loud failure. */
export function optionOf(command: Command, flags: string) {
  const found = command.options.find((option) => option.flags === flags);
  if (found === undefined) throw new Error(`option ${flags} is not registered`);
  return found;
}
