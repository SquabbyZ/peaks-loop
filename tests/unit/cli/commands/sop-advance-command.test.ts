// tests/unit/cli/commands/sop-advance-command.test.ts
//
// `peaks sop advance` through the registered Commander subcommand: normal
// advance, dry-run preview, gate/phase/not-found/generic refusals. SOP
// manifests and state live in temp project roots with PEAKS_HOME redirected.
// The bypass policy lives in sop-advance-bypass-command.test.ts.
//
// Dimensions covered: render, behavior, a11y, integration.

import { Command } from 'commander';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { registerSopAdvanceCommand } from '../../../../src/cli/commands/sop-advance-command.js';
import { sopStatePath } from '../../../../src/services/sop/sop-paths.js';
import type { SopGate, SopManifest } from '../../../../src/services/sop/sop-types.js';

declareDimensions('tests/unit/cli/commands/sop-advance-command.test.ts', [
  'render',
  'behavior',
  'a11y',
  'integration'
]);

const roots: string[] = [];
const originalPeaksHome = process.env.PEAKS_HOME;
let exitBefore: typeof process.exitCode;

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions: string[];
};

beforeEach(() => {
  exitBefore = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = exitBefore;
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
  if (originalPeaksHome === undefined) {
    delete process.env.PEAKS_HOME;
  } else {
    process.env.PEAKS_HOME = originalPeaksHome;
  }
});

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-sop-advance-cli-'));
  roots.push(root);
  process.env.PEAKS_HOME = join(root, 'home');
  return root;
}

function writeAt(base: string, rel: string, content: string): void {
  const abs = join(base, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
}

function makeManifest(id: string, phases: string[], gates: SopGate[] = []): SopManifest {
  return { id, name: id, phases, gates };
}

function writeSop(root: string, id: string, manifest: SopManifest): void {
  writeAt(root, join('.peaks', 'sops', id, 'sop.json'), JSON.stringify(manifest, null, 2));
}

async function runAdvance(args: readonly string[]): Promise<CapturedIo> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const sop = program.command('sop');
  registerSopAdvanceCommand(sop, io);
  await program.parseAsync(['sop', 'advance', ...args], { from: 'user' });
  return captured;
}

function parseEnvelope(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

describe('behavior — successful advances', () => {
  it('when gates pass, should apply the advance and record state', async () => {
    // given: a single-phase SOP with no gates
    // when: the command advances into draft
    // then: the envelope is ok, exit stays zero and state.json records the phase
    const root = makeProject();
    writeSop(root, 'demo', makeManifest('demo', ['draft']));

    const captured = await runAdvance([
      '--id',
      'demo',
      '--to',
      'draft',
      '--project',
      root,
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('sop.advance');
    expect(envelope.data).toEqual({
      id: 'demo',
      phase: 'draft',
      bypassed: false,
      previousPhase: null,
      applied: true
    });
    expect(envelope.nextActions).toEqual([]);
    const state = JSON.parse(readFileSync(sopStatePath(root, 'demo'), 'utf8')) as unknown;
    expect(state).toEqual({
      currentPhase: 'draft',
      history: [{ phase: 'draft', bypassed: false }]
    });
  });

  it('when --dry-run is given, should preview applied false with a re-run action', async () => {
    // given: a single-phase SOP with no gates
    // when: the command dry-runs into draft
    // then: applied is false, the next action asks to re-run and no state is written
    const root = makeProject();
    writeSop(root, 'demo', makeManifest('demo', ['draft']));

    const captured = await runAdvance([
      '--id',
      'demo',
      '--to',
      'draft',
      '--project',
      root,
      '--dry-run',
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(0);
    expect(envelope.data.applied).toBe(false);
    expect(envelope.nextActions).toEqual([
      'Gates passed; re-run without --dry-run to record the advance'
    ]);
    expect(existsSync(sopStatePath(root, 'demo'))).toBe(false);
  });

  it('when --allow-commands is given, should evaluate a command gate', async () => {
    // given: a phase guarded by a zero-exit command gate
    // when: the command runs with --allow-commands
    // then: the gate passes and the advance is applied
    const root = makeProject();
    writeSop(
      root,
      'cmd-sop',
      makeManifest(
        'cmd-sop',
        ['ready'],
        [
          {
            id: 'cmd',
            phase: 'ready',
            check: { type: 'command', run: [process.execPath, '-e', 'process.exit(0)'] }
          }
        ]
      )
    );

    const captured = await runAdvance([
      '--id',
      'cmd-sop',
      '--to',
      'ready',
      '--project',
      root,
      '--allow-commands',
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(0);
    expect(envelope.data.applied).toBe(true);
  });
});

describe('render — refusals', () => {
  it('when a gate blocks, should emit SOP_GATE_BLOCKED with blockedGates', async () => {
    // given: a phase guarded by a missing file gate
    // when: the command advances into draft
    // then: the failure envelope reports the blocked gate
    const root = makeProject();
    writeSop(
      root,
      'demo',
      makeManifest(
        'demo',
        ['draft'],
        [{ id: 'g', phase: 'draft', check: { type: 'file-exists', path: 'missing.txt' } }]
      )
    );

    const captured = await runAdvance([
      '--id',
      'demo',
      '--to',
      'draft',
      '--project',
      root,
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SOP_GATE_BLOCKED');
    expect(envelope.data.blockedGates).toEqual([
      { gateId: 'g', result: 'fail', reason: 'file "missing.txt" does not exist' }
    ]);
    expect(envelope.nextActions[0]).toContain('Satisfy the blocking gates');
  });

  it('when a phase is skipped, should emit SOP_PHASE_SKIP with expectedNext', async () => {
    // given: a two-phase SOP with no recorded state
    // when: the command tries to jump straight to phase two
    // then: the envelope names the current and expected next phase
    const root = makeProject();
    writeSop(root, 'demo', makeManifest('demo', ['one', 'two']));

    const captured = await runAdvance(['--id', 'demo', '--to', 'two', '--project', root, '--json']);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(1);
    expect(envelope.code).toBe('SOP_PHASE_SKIP');
    expect(envelope.data).toEqual({ id: 'demo', to: 'two', fromPhase: null, expectedNext: 'one' });
    expect(envelope.nextActions[0]).toContain('Advance to "one" first');
  });

  it('when the SOP is missing or the phase undeclared, should emit its SopAdvanceError code', async () => {
    // given: a project whose manifest declares only phase one
    // when: one run targets an unknown SOP and another an undeclared phase
    // then: both report their stable codes with id/to data
    const root = makeProject();
    writeSop(root, 'demo', makeManifest('demo', ['one']));

    const missing = await runAdvance(['--id', 'nope', '--to', 'one', '--project', root, '--json']);
    process.exitCode = 0;
    const invalid = await runAdvance(['--id', 'demo', '--to', 'two', '--project', root, '--json']);

    const missingEnv = parseEnvelope(missing);
    expect(missingEnv.code).toBe('SOP_NOT_FOUND');
    expect(missingEnv.data).toEqual({ id: 'nope', to: 'one' });
    expect(missingEnv.nextActions[0]).toContain('peaks sop lint');
    const invalidEnv = parseEnvelope(invalid);
    expect(invalidEnv.code).toBe('INVALID_PHASE');
    expect(invalidEnv.data).toEqual({ id: 'demo', to: 'two' });
  });

  it('when the manifest is malformed, should emit SOP_ADVANCE_FAILED', async () => {
    // given: a manifest file that is not valid JSON
    // when: the command runs for that SOP
    // then: the generic failure code and the id/to data are printed
    const root = makeProject();
    writeAt(root, join('.peaks', 'sops', 'broken', 'sop.json'), '{not json');

    const captured = await runAdvance([
      '--id',
      'broken',
      '--to',
      'one',
      '--project',
      root,
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(1);
    expect(envelope.code).toBe('SOP_ADVANCE_FAILED');
    expect((envelope.message ?? '').length).toBeGreaterThan(0);
    expect(envelope.data).toEqual({ id: 'broken', to: 'one' });
    expect(envelope.nextActions[0]).toContain('Verify the SOP id and phase');
  });
});
