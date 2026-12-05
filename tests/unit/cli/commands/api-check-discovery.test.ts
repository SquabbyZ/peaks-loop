// tests/unit/cli/commands/api-check-discovery.test.ts
//
// F30 (G27): `peaks api check` discovery handles multi-document and nested
// layouts without silently picking one.
//   - two discoverable documents -> exit 2, code API_CHECK_AMBIGUOUS_DOCUMENT,
//     candidate list + a --doc next action; an explicit --doc still works.
//   - packages/contracts/openapi.yaml is discovered without --doc.
//   - an openapi-looking file under a migrations/ directory is NOT a contract.
//
// Dimensions covered:
//   - behavior:    the discovery decision for each layout
//   - integration: a real on-disk tree through the registered CLI
//   - render:      the candidate list and the --doc guidance
//   - a11y:        the stable ambiguous code and exit status

import { Command } from 'commander';
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerApiCheckCommands } from '../../../../src/cli/commands/api-check-commands.js';
import {
  discoverApiDocuments,
  resolveApiCheckDocument
} from '../../../../src/services/api-check/api-check-document.js';
import { ApiCheckInputError } from '../../../../src/services/api-check/api-check-types.js';

declareDimensions('tests/unit/cli/commands/api-check-discovery.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const VALID = fileURLToPath(
  new URL('../../../fixtures/api-check/valid-openapi.yaml', import.meta.url)
);

type Envelope = {
  ok: boolean;
  code?: string;
  data: { candidates?: string[] };
  nextActions: string[];
};

function newProgram(io: { stdout(s: string): void; stderr(s: string): void }): Command {
  const program = new Command();
  registerApiCheckCommands(program, io);
  return program;
}

async function runJson(
  root: string,
  args: string[]
): Promise<{ exitCode: number | undefined; parsed: Envelope }> {
  const { io, captured } = makeCapturedIo();
  await newProgram(io).parseAsync([...args, '--project', root, '--json'], { from: 'user' });
  return {
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined,
    parsed: JSON.parse(captured.text()) as Envelope
  };
}

describe('Scenario: behavior — discovery finds the standard contract layout', () => {
  const ws = withTmpWorkspacePerTest('peaks-api-discover-');

  it('when only packages/contracts/openapi.yaml exists, should discover it without --doc', () => {
    // given: the common monorepo contract location and no other document
    // when: discovery runs
    // then: the document is the single candidate
    mkdirSync(join(ws().path, 'packages', 'contracts'), { recursive: true });
    copyFileSync(VALID, join(ws().path, 'packages', 'contracts', 'openapi.yaml'));

    const candidates = discoverApiDocuments(ws().path);

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toContain(join('packages', 'contracts', 'openapi.yaml'));
  });

  it('when an openapi file sits under migrations/, should not treat it as a contract', () => {
    // given: a migration directory carrying an openapi-looking fixture
    // when: discovery runs with no other document
    // then: nothing is discovered and the refusal is NO_DOCUMENT_FOUND
    mkdirSync(join(ws().path, 'services', 'probe', 'db', 'migrations'), { recursive: true });
    copyFileSync(VALID, join(ws().path, 'services', 'probe', 'db', 'migrations', 'openapi.yaml'));

    expect(discoverApiDocuments(ws().path)).toEqual([]);
    expect(() => resolveApiCheckDocument({ projectRoot: ws().path })).toThrow(ApiCheckInputError);
  });
});

describe('Scenario: integration — two documents are refused, never silently chosen', () => {
  const ws = withTmpWorkspacePerTest('peaks-api-ambiguous-');

  it('when two documents are discoverable, should exit 2 with the ambiguous code', async () => {
    // given: a root document plus a docs copy
    // when: the CLI runs without --doc
    // then: the ambiguity is named, both candidates are listed, and --doc is offered
    mkdirSync(join(ws().path, 'docs'), { recursive: true });
    copyFileSync(VALID, join(ws().path, 'openapi.yaml'));
    copyFileSync(VALID, join(ws().path, 'docs', 'openapi.yaml'));

    const { exitCode, parsed } = await runJson(ws().path, ['api', 'check']);

    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('API_CHECK_AMBIGUOUS_DOCUMENT');
    expect(parsed.data.candidates).toHaveLength(2);
    expect(parsed.nextActions.join('\n')).toContain('--doc');
  });

  it('when an explicit --doc is given, should evaluate that document despite the ambiguity', async () => {
    // given: the same ambiguous tree
    // when: --doc names the valid root document
    // then: the check runs and exits 0
    mkdirSync(join(ws().path, 'docs'), { recursive: true });
    copyFileSync(VALID, join(ws().path, 'openapi.yaml'));
    copyFileSync(VALID, join(ws().path, 'docs', 'openapi.yaml'));

    const { exitCode, parsed } = await runJson(ws().path, [
      'api',
      'check',
      '--doc',
      join(ws().path, 'openapi.yaml')
    ]);

    expect(exitCode).toBe(0);
    expect(parsed.code).toBe('API_CHECK_OK');
  });
});

describe('Scenario: render — the refusal names both candidates', () => {
  const ws = withTmpWorkspacePerTest('peaks-api-ambiguous-render-');

  it('when adjudicating two documents, should name each relative path', async () => {
    // given: two discoverable documents
    // when: the CLI refusal is read
    // then: both relative paths appear in the candidate list
    mkdirSync(join(ws().path, 'docs'), { recursive: true });
    copyFileSync(VALID, join(ws().path, 'openapi.yaml'));
    copyFileSync(VALID, join(ws().path, 'docs', 'openapi.yaml'));

    const { parsed } = await runJson(ws().path, ['api', 'check']);
    const names = (parsed.data.candidates ?? []).join(' ');

    expect(names).toContain('openapi.yaml');
    expect(names).toContain('docs');
  });
});

describe('Scenario: a11y — unrelated unevaluable runs keep their published code', () => {
  const ws = withTmpWorkspacePerTest('peaks-api-code-');

  afterEach(() => {
    process.exitCode = undefined;
  });

  it('when a document is missing, should keep API_CHECK_UNEVALUABLE', async () => {
    // given: a path with no document
    // when: the CLI runs
    // then: the code is still the published unevaluable token
    const { exitCode, parsed } = await runJson(ws().path, [
      'api',
      'check',
      join(ws().path, 'missing.yaml')
    ]);

    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('API_CHECK_UNEVALUABLE');
  });
});
