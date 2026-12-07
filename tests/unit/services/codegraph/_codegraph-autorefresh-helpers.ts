// tests/unit/services/codegraph/_codegraph-autorefresh-helpers.ts
//
// Fixtures for `codegraph-autorefresh.test.ts`: a throwaway project root, the
// three process-runner shapes the cases use, and the two `.codegraph/` states.
// Extracted when the test file sat just over the 500-line root-`tests/` cap.
//
// This module is imported STATICALLY by the test file (never from a mock
// factory). It has no `it()` of its own and deliberately no `.test.ts` suffix,
// so the unit config's `tests/unit/**/*.test.ts` collection ignores it.

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';

import {
  CODEGRAPH_DB_NAME,
  CODEGRAPH_MARKER_NAME,
  type CodegraphExecutionResult,
  type CodegraphInvocation
} from '../../../../src/services/codegraph/codegraph-service.js';

export function freshProject(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function okRunner() {
  return vi.fn(async (_invocation: CodegraphInvocation): Promise<CodegraphExecutionResult> => ({
    exitCode: 0,
    stdout: 'indexed\n',
    stderr: ''
  }));
}

export function failingRunner(exitCode: number, stderr = '') {
  return vi.fn(async (_invocation: CodegraphInvocation): Promise<CodegraphExecutionResult> => ({
    exitCode,
    stdout: '',
    stderr
  }));
}

/** Create `.codegraph/` WITH a `codegraph.db` (an initialized schema). */
export function initializedCodegraph(project: string): void {
  mkdirSync(join(project, '.codegraph'), { recursive: true });
  writeFileSync(join(project, '.codegraph', CODEGRAPH_DB_NAME), 'schema\n', 'utf8');
}

/** Create `.codegraph/` carrying ONLY the peaks-loop marker (dangling). */
export function danglingCodegraph(project: string): void {
  mkdirSync(join(project, '.codegraph'), { recursive: true });
  writeFileSync(join(project, '.codegraph', CODEGRAPH_MARKER_NAME), 'peaks-loop-managed\n', 'utf8');
}
