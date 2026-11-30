// tests/unit/cli/dispatch-from-dag-role-optional.test.ts
//
// rid-531: `peaks sub-agent dispatch` declared `<role>` as a REQUIRED positional
// even though the `--from-dag` path ignores it — each DAG node carries its own
// role. So `dispatch --from-dag <file>` failed INSIDE commander with
// "missing required argument 'role'" before the action body ever ran, and every
// caller had to pass a throwaway role.
//
// The role is optional now. The warm path still needs one, so omitting it there
// is refused by the action body with MISSING_REQUIRED_ARGUMENT — never defaulted
// silently. Both arms below drive the REAL commander tree and the REAL action
// body, so the argument declaration and the guard are observed together.
//
// Dimension omitted: render — output goes through an injected sink and every
// assertion reads the parsed envelope, not its byte layout.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { parseCliEnvelope } from '~/src/cli/cli-envelope';
import { registerSubAgentCommands } from '~/src/cli/commands/sub-agent-commands.js';
import type { ProgramIO } from '~/src/cli/cli-helpers';

import { makeCapturedIo } from '../_setup/io.js';
import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/cli/dispatch-from-dag-role-optional.test.ts',
  ['behavior', 'integration', 'a11y'],
  [
    {
      dim: 'render',
      reason: 'output goes through an injected sink; assertions read the parsed envelope'
    }
  ]
);

const SESSION_ID = '2026-11-29-session-5c8e65';
const RID = 'rid-531';

let project: string;

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), 'dispatch-role-optional-'));
  process.exitCode = undefined;
});

afterEach(() => {
  process.exitCode = undefined;
  try {
    rmSync(project, { recursive: true, force: true });
  } catch {
    // Windows open-handle race on the tmp dir; reapable either way.
  }
});

/** A one-node DAG fixture; the node names the role the omitted positional lacks. */
function writeDag(): string {
  const file = join(project, 'dag.json');
  writeFileSync(
    file,
    JSON.stringify({ nodes: [{ id: 's1', role: 'rd', prompt: 'p' }], edges: [] }),
    'utf8'
  );
  return file;
}

/** The `peaks sub-agent …` group mounted on a bare program, as the CLI does. */
function makeProgram(io: ProgramIO): Command {
  const program = new Command();
  registerSubAgentCommands(program, io);
  program.exitOverride();
  return program;
}

describe('Scenario: behavior — the role positional is optional, but the warm path still needs one', () => {
  it('when --from-dag is given without a role, should dispatch the DAG and exit 0', async () => {
    // given: a valid one-node DAG on disk and no role positional
    // when: the real dispatch command parses the argv
    // then: commander accepts the argv, the DAG runs, and the omitted role is derived from its nodes
    const dag = writeDag();
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync([
      'node',
      'peaks',
      'sub-agent',
      'dispatch',
      '--from-dag',
      dag,
      '--project',
      project,
      '--session-id',
      SESSION_ID,
      '--request-id',
      RID,
      '--json'
    ]);

    const envelope = parseCliEnvelope(captured.text());
    expect(envelope.ok).toBe(true);
    expect(envelope.data.dispatchCount).toBe(1);
    expect(envelope.data.role).toBe('rd');
    expect(process.exitCode ?? 0).toBe(0);
  });

  it('when neither a role nor --from-dag is given, should refuse with MISSING_REQUIRED_ARGUMENT', async () => {
    // given: the warm path invoked with --prompt but no role and no --from-dag
    // when: the real dispatch command parses the argv
    // then: the envelope names the missing role and the process fails
    const { io, captured } = makeCapturedIo();

    await makeProgram(io).parseAsync([
      'node',
      'peaks',
      'sub-agent',
      'dispatch',
      '--prompt',
      'x',
      '--project',
      project,
      '--json'
    ]);

    const envelope = parseCliEnvelope(captured.text());
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('MISSING_REQUIRED_ARGUMENT');
    expect(String(envelope.message)).toContain('role');
    expect(process.exitCode).toBe(1);
  });
});
