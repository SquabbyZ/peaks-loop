// tests/unit/services/openspec/openspec-validate-service.test.ts
//
// Validation of an openspec change: internal lint rules (change-id format,
// proposal existence, empty Why warning, missing What Changes/Acceptance
// errors), external openspec-CLI preference, fallback when the CLI is missing,
// and default root resolution.
//
// Dimensions covered: behavior, integration, render, a11y.
// The a11y dimension covers structured error messages and rule names asserted
// as data; there is no terminal or UI surface in this service.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  validateOpenSpecChange,
  type ExternalRunner,
  type OpenSpecValidationResult
} from '../../../../src/services/openspec/openspec-validate-service.js';

declareDimensions('tests/unit/services/openspec/openspec-validate-service.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

const VALID_PROPOSAL = [
  '# Change',
  '',
  '## Why',
  'Needed for validation.',
  '',
  '## What Changes',
  '- Add a thing',
  '',
  '## Acceptance Criteria',
  '- The thing works'
].join('\n');

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-openspec-validate-'));
  roots.push(root);
  return root;
}

function changeDir(root: string, changeId: string): string {
  return join(root, 'openspec', 'changes', changeId);
}

function writeChange(root: string, changeId: string, proposal: string | null): void {
  const dir = changeDir(root, changeId);
  mkdirSync(dir, { recursive: true });
  if (proposal !== null) {
    writeFileSync(join(dir, 'proposal.md'), proposal, 'utf8');
  }
}

function expectResult(result: OpenSpecValidationResult | null): OpenSpecValidationResult {
  if (result === null) throw new Error('expected a validation result, received null');
  return result;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — internal validation', () => {
  it('when the change directory is missing, should return null', async () => {
    // given: an openspec root with no matching change directory
    // when: the change is validated internally
    // then: the result is null
    const root = makeRoot();
    expect(
      await validateOpenSpecChange('missing', { openspecRoot: join(root, 'openspec') })
    ).toBeNull();
  });

  it('when a valid change has all proposal sections, should pass with no issues', async () => {
    // given: a change directory with a complete proposal
    // when: the change is validated internally
    // then: it is valid with source internal and no issues
    const root = makeRoot();
    writeChange(root, 'valid-change', VALID_PROPOSAL);
    const result = expectResult(
      await validateOpenSpecChange('valid-change', { openspecRoot: join(root, 'openspec') })
    );
    expect(result).toEqual({
      changeId: 'valid-change',
      valid: true,
      source: 'internal',
      issues: []
    });
  });

  it('when the change id has invalid characters, should report a change-id-format error', async () => {
    // given: a directory named with an invalid change id and a valid proposal
    // when: the change is validated internally
    // then: a change-id-format error invalidates the result
    const root = makeRoot();
    writeChange(root, 'bad id!', VALID_PROPOSAL);
    const result = expectResult(
      await validateOpenSpecChange('bad id!', { openspecRoot: join(root, 'openspec') })
    );
    expect(result.valid).toBe(false);
    expect(result.source).toBe('internal');
    expect(result.issues).toEqual([
      {
        level: 'error',
        rule: 'change-id-format',
        message: 'changeId bad id! does not match [A-Za-z0-9][A-Za-z0-9._-]*'
      }
    ]);
  });

  it('when the change directory exists without proposal.md, should report proposal-exists only', async () => {
    // given: an existing change directory with no proposal file
    // when: the change is validated internally
    // then: the sole issue is the missing-proposal error
    const root = makeRoot();
    writeChange(root, 'no-proposal', null);
    const result = expectResult(
      await validateOpenSpecChange('no-proposal', { openspecRoot: join(root, 'openspec') })
    );
    expect(result.valid).toBe(false);
    expect(result.issues).toEqual([
      { level: 'error', rule: 'proposal-exists', message: 'proposal.md is missing' }
    ]);
  });

  it('when Why, What Changes and Acceptance Criteria are empty, should report one warning and two errors', async () => {
    // given: a proposal with no Why text and no bullets in the required sections
    // when: the change is validated internally
    // then: the warning and both errors are reported in order and the change is invalid
    const root = makeRoot();
    writeChange(
      root,
      'empty-sections',
      [
        '# Change',
        '',
        '## Why',
        '',
        '## What Changes',
        'prose only',
        '',
        '## Acceptance Criteria',
        'text'
      ].join('\n')
    );
    const result = expectResult(
      await validateOpenSpecChange('empty-sections', { openspecRoot: join(root, 'openspec') })
    );
    expect(result.valid).toBe(false);
    expect(result.issues).toEqual([
      { level: 'warning', rule: 'why-non-empty', message: 'Why section is empty' },
      {
        level: 'error',
        rule: 'what-changes-non-empty',
        message: 'What Changes section has no bullets'
      },
      {
        level: 'error',
        rule: 'acceptance-non-empty',
        message: 'Acceptance Criteria section has no bullets'
      }
    ]);
  });

  it('when only Why is empty, should stay valid with a single warning', async () => {
    // given: a proposal missing Why text but having both required bullet sections
    // when: the change is validated internally
    // then: the warning is listed but valid remains true
    const root = makeRoot();
    writeChange(
      root,
      'warning-only',
      [
        '# Change',
        '',
        '## What Changes',
        '- kept bullet',
        '',
        '## Acceptance Criteria',
        '- accepted'
      ].join('\n')
    );
    const result = expectResult(
      await validateOpenSpecChange('warning-only', { openspecRoot: join(root, 'openspec') })
    );
    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([
      { level: 'warning', rule: 'why-non-empty', message: 'Why section is empty' }
    ]);
  });

  it('when options omit openspecRoot, should resolve changes under the current working directory', async () => {
    // given: a temp directory holding openspec/changes/<id>/proposal.md used as cwd
    // when: the change is validated without an explicit root
    // then: the default root finds and validates the change
    const root = makeRoot();
    writeChange(root, 'default-root', VALID_PROPOSAL);
    vi.spyOn(process, 'cwd').mockReturnValue(root);
    const result = expectResult(await validateOpenSpecChange('default-root'));
    expect(result.valid).toBe(true);
    expect(result.source).toBe('internal');
  });
});

describe('behavior — external CLI preference and fallback', () => {
  it('when the external CLI is available and succeeds, should return CLI output with no issues', async () => {
    // given: an external runner that records calls and reports a successful validation
    // when: validation prefers the external CLI
    // then: source is openspec-cli, output combines stdout and stderr, and the command is passed through
    const root = makeRoot();
    const calls: Array<{ command: string; args: string[] }> = [];
    const runner: ExternalRunner = async (command, args) => {
      calls.push({ command, args });
      return { available: true, exitCode: 0, stdout: 'stdout line', stderr: 'stderr line' };
    };
    const result = expectResult(
      await validateOpenSpecChange('external-ok', {
        openspecRoot: join(root, 'openspec'),
        preferExternal: true,
        externalRunner: runner
      })
    );
    expect(calls).toEqual([{ command: 'openspec', args: ['validate', 'external-ok'] }]);
    expect(result).toEqual({
      changeId: 'external-ok',
      valid: true,
      source: 'openspec-cli',
      issues: [],
      cliOutput: 'stdout line\nstderr line'
    });
  });

  it('when the external CLI emits no output and succeeds, should report an empty cliOutput', async () => {
    // given: an external runner reporting success with empty streams
    // when: validation prefers the external CLI
    // then: cliOutput is the empty string and no issues are reported
    const root = makeRoot();
    const result = expectResult(
      await validateOpenSpecChange('external-empty', {
        openspecRoot: join(root, 'openspec'),
        preferExternal: true,
        externalRunner: async () => ({
          available: true,
          exitCode: 0,
          stdout: '',
          stderr: ''
        })
      })
    );
    expect(result.valid).toBe(true);
    expect(result.cliOutput).toBe('');
    expect(result.issues).toEqual([]);
  });

  it('when the external CLI fails with an exit code, should report openspec-cli-failed', async () => {
    // given: external runners returning non-zero and null exit codes with stderr output
    // when: validation prefers the external CLI for each
    // then: both are invalid with the exit code rendered in the error message
    const root = makeRoot();
    const failing: ExternalRunner = async () => ({
      available: true,
      exitCode: 2,
      stdout: 'bad output',
      stderr: ''
    });
    const nullCode: ExternalRunner = async () => ({
      available: true,
      exitCode: null,
      stdout: '',
      stderr: 'crash'
    });
    const first = expectResult(
      await validateOpenSpecChange('fail-code', {
        openspecRoot: join(root, 'openspec'),
        preferExternal: true,
        externalRunner: failing
      })
    );
    const second = expectResult(
      await validateOpenSpecChange('null-code', {
        openspecRoot: join(root, 'openspec'),
        preferExternal: true,
        externalRunner: nullCode
      })
    );
    expect(first.valid).toBe(false);
    expect(first.cliOutput).toBe('bad output');
    expect(first.issues).toEqual([
      {
        level: 'error',
        rule: 'openspec-cli-failed',
        message: 'openspec validate exited with code 2'
      }
    ]);
    expect(second.valid).toBe(false);
    expect(second.cliOutput).toBe('crash');
    expect(second.issues).toEqual([
      {
        level: 'error',
        rule: 'openspec-cli-failed',
        message: 'openspec validate exited with code null'
      }
    ]);
  });

  it('when the external CLI is unavailable and the change exists, should fall back to internal lint with a warning', async () => {
    // given: an unavailable external runner and a change whose proposal has no bullets
    // when: validation prefers the external CLI
    // then: source becomes internal, a fallback warning precedes the internal issues
    const root = makeRoot();
    writeChange(
      root,
      'fallback',
      ['# Change', '', '## Why', 'Reason', '', '## What Changes', 'none'].join('\n')
    );
    const result = expectResult(
      await validateOpenSpecChange('fallback', {
        openspecRoot: join(root, 'openspec'),
        preferExternal: true,
        externalRunner: async () => ({
          available: false,
          exitCode: null,
          stdout: '',
          stderr: ''
        })
      })
    );
    expect(result.source).toBe('internal');
    expect(result.valid).toBe(false);
    expect(result.issues[0]).toEqual({
      level: 'warning',
      rule: 'openspec-cli-unavailable',
      message: 'openspec CLI not found, fell back to internal lint'
    });
    expect(result.issues).toHaveLength(3);
    expect(result.issues[1]?.rule).toBe('what-changes-non-empty');
    expect(result.issues[2]?.rule).toBe('acceptance-non-empty');
  });

  it('when the external CLI is unavailable and the change is missing, should return null', async () => {
    // given: an unavailable external runner and no change directory
    // when: validation prefers the external CLI
    // then: the internal fallback also finds nothing and returns null
    const root = makeRoot();
    const result = await validateOpenSpecChange('no-such-change', {
      openspecRoot: join(root, 'openspec'),
      preferExternal: true,
      externalRunner: async () => ({
        available: false,
        exitCode: null,
        stdout: '',
        stderr: ''
      })
    });
    expect(result).toBeNull();
  });

  it('when no externalRunner is provided, should use the unavailable default runner and fall back', async () => {
    // given: a valid change and preferExternal with no injected runner
    // when: validation runs
    // then: the default runner reports unavailable and internal lint passes with a fallback warning
    const root = makeRoot();
    writeChange(root, 'default-runner', VALID_PROPOSAL);
    const result = expectResult(
      await validateOpenSpecChange('default-runner', {
        openspecRoot: join(root, 'openspec'),
        preferExternal: true
      })
    );
    expect(result.source).toBe('internal');
    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([
      {
        level: 'warning',
        rule: 'openspec-cli-unavailable',
        message: 'openspec CLI not found, fell back to internal lint'
      }
    ]);
  });

  it('when preferExternal is false, should ignore a provided externalRunner and run internal lint', async () => {
    // given: a valid change and an external runner that fails the test if called
    // when: validation runs without preferring the external CLI
    // then: the runner is never invoked and internal validation passes
    const root = makeRoot();
    writeChange(root, 'internal-only', VALID_PROPOSAL);
    let calls = 0;
    const runner: ExternalRunner = async () => {
      calls += 1;
      return { available: true, exitCode: 1, stdout: '', stderr: '' };
    };
    const result = expectResult(
      await validateOpenSpecChange('internal-only', {
        openspecRoot: join(root, 'openspec'),
        preferExternal: false,
        externalRunner: runner
      })
    );
    expect(calls).toBe(0);
    expect(result.source).toBe('internal');
    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([]);
  });
});
