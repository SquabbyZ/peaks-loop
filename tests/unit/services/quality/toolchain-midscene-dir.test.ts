// tests/unit/services/quality/toolchain-midscene-dir.test.ts
//
// The Midscene adapter must not create `<projectRoot>/midscene_run/` by
// default. When `resultDir` is omitted, the argv carries a `--result-dir`
// under `.peaks/_runtime/<sessionId>/quality/midscene`; an explicit `resultDir`
// still resolves and validates through the project root.
//
// Dimensions covered:
//   - behavior:    argv construction for omitted vs explicit resultDir
//   - integration: reads the real session binding file inside the temp project

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { buildToolArgs } from '~/src/services/quality/quality-tool-adapters.js';

declareDimensions(
  'tests/unit/services/quality/toolchain-midscene-dir.test.ts',
  ['behavior', 'integration'],
  [
    {
      dim: 'render',
      reason: 'human-readable output is covered in the tool callers, not the argv builder'
    },
    {
      dim: 'a11y',
      reason:
        'no human-visible message; invalid paths throw QualityInputError and are covered elsewhere'
    }
  ]
);

const SESSION = '2026-12-15-session-quality-dir';
const ws = withTmpWorkspacePerTest('peaks-quality-midscene-');

function root(): string {
  return ws().path;
}

function writeSessionBinding(): void {
  const runtime = join(root(), '.peaks', '_runtime');
  mkdirSync(runtime, { recursive: true });
  writeFileSync(
    join(runtime, 'session.json'),
    JSON.stringify({ sessionId: SESSION, createdAt: new Date().toISOString(), projectRoot: root() })
  );
}

describe('(behavior) Midscene --result-dir containment', () => {
  it('when resultDir is omitted, should default --result-dir under the session quality directory', () => {
    // given: a project whose session binding names a session id
    // when: the Midscene argv is built with only its required input
    // then: --result-dir points under .peaks/_runtime/<sessionId>/quality/midscene
    writeSessionBinding();
    const args = buildToolArgs('midscene', root(), { input: 'case.yaml' });
    const expected = resolve(root(), '.peaks', '_runtime', SESSION, 'quality', 'midscene');

    expect(args).toContain('--result-dir');
    expect(args[args.indexOf('--result-dir') + 1]).toBe(expected);
  });

  it('when an explicit resultDir is supplied, should preserve it resolved inside the project', () => {
    // given: a project with a session binding and an explicit resultDir option
    // when: the Midscene argv is built with resultDir custom/out
    // then: --result-dir carries the resolved explicit path, not the default
    writeSessionBinding();
    const args = buildToolArgs('midscene', root(), { input: 'case.yaml', resultDir: 'custom/out' });
    const expected = resolve(root(), 'custom/out');

    expect(args).toContain('--result-dir');
    expect(args[args.indexOf('--result-dir') + 1]).toBe(expected);
  });
});
