// tests/unit/services/feishu/feishu-errors.test.ts
//
// Process-error mapping. The adapter must not tell an operator to reinstall
// the CLI for an output-buffer overflow or a permission denial, so each spawn
// error code is pinned to its own named result.
//
// Dimensions: render and integration are omitted because the subject is a pure
// mapping function over a synthetic process result.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  mapLarkFailure,
  type LarkRunFailureInput
} from '../../../../src/services/feishu/feishu-errors.js';

declareDimensions(
  'tests/unit/services/feishu/feishu-errors.test.ts',
  ['behavior', 'a11y'],
  [
    { dim: 'render', reason: 'the mapper returns a discriminated result, not an output surface' },
    { dim: 'integration', reason: 'the process result is synthetic; no child process runs' }
  ]
);

const EXECUTABLE = '/fake/lark-cli';

function spawnError(spawnErrorCode: string): LarkRunFailureInput {
  return {
    ok: false,
    exitCode: null,
    stdout: '',
    stderr: '',
    timedOut: false,
    spawnErrorCode,
    executablePath: EXECUTABLE
  };
}

describe('Scenario: (a11y) — spawn errors map by code', () => {
  it('when the output buffer overflows, should name output-too-large without a reinstall hint', () => {
    // given: a maxBuffer overflow spawn error
    // when: the failure is mapped
    // then: the code is specific and no install action is offered
    const result = mapLarkFailure(spawnError('ERR_CHILD_PROCESS_STDIO_MAXBUFFER'));
    expect(result.code).toBe('FEISHU_CLI_OUTPUT_TOO_LARGE');
    expect(result.nextActions.join(' ')).not.toContain('@larksuite/cli');
  });

  it('when the binary is denied by the OS, should name not-executable without a reinstall hint', () => {
    // given: an EACCES spawn error
    // when: the failure is mapped
    // then: the code is not-executable and no install action is offered
    const result = mapLarkFailure(spawnError('EACCES'));
    expect(result.code).toBe('FEISHU_CLI_NOT_EXECUTABLE');
    expect(result.nextActions.join(' ')).not.toContain('@larksuite/cli');
  });

  it('when the executable is missing, should name not-installed with the install action', () => {
    // given: an ENOENT spawn error
    // when: the failure is mapped
    // then: the code is not-installed and the install action is offered
    const result = mapLarkFailure(spawnError('ENOENT'));
    expect(result.code).toBe('FEISHU_CLI_NOT_INSTALLED');
    expect(result.nextActions.join(' ')).toContain('@larksuite/cli');
  });

  it('when an unrecognized spawn error occurs, should use the exec-failed fallback', () => {
    // given: a spawn error code the mapper does not recognize
    // when: the failure is mapped
    // then: the generic exec-failed code carries the original code and no install hint
    const result = mapLarkFailure(spawnError('EUNKNOWN'));
    expect(result.code).toBe('FEISHU_CLI_EXEC_FAILED');
    expect(result.data.spawnErrorCode).toBe('EUNKNOWN');
    expect(result.nextActions.join(' ')).not.toContain('@larksuite/cli');
  });
});
