// tests/unit/cli/commands/sop-advance-bypass-command.test.ts
//
// The full `peaks sop advance` bypass policy through the registered Commander
// subcommand: reason requirement, mode restriction (assisted/strict), confirm,
// force-confirm, bypass cap and dry-run accounting. Skill presence is mocked;
// SOP manifests and state live in temp project roots with PEAKS_HOME
// redirected.
//
// Dimensions covered: render, behavior, a11y, integration.

import { Command } from 'commander';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { registerSopAdvanceCommand } from '../../../../src/cli/commands/sop-advance-command.js';
import { getSkillPresence } from '../../../../src/services/skills/skill-presence-service.js';
import type { SkillPresence } from '../../../../src/services/skills/skill-presence-model.js';
import { sopStateDir, sopStatePath } from '../../../../src/services/sop/sop-paths.js';
import type { SopGate, SopManifest } from '../../../../src/services/sop/sop-types.js';

declareDimensions('tests/unit/cli/commands/sop-advance-bypass-command.test.ts', [
  'render',
  'behavior',
  'a11y',
  'integration'
]);

vi.mock('../../../../src/services/skills/skill-presence-service.js', () => ({
  getSkillPresence: vi.fn()
}));

const presenceMock = vi.mocked(getSkillPresence);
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
  presenceMock.mockReset();
  presenceMock.mockReturnValue(null);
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
  const root = mkdtempSync(join(tmpdir(), 'peaks-sop-bypass-cli-'));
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

function bypassCountPath(root: string, id: string): string {
  return join(sopStateDir(root, id), '.bypass-count.json');
}

function presenceWithMode(mode: NonNullable<SkillPresence['mode']>): SkillPresence {
  return { skill: 'peaks-code', mode, setAt: '2026-01-01T00:00:00.000Z' };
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

describe('behavior — bypass policy', () => {
  it('when --allow-incomplete lacks a reason, should refuse with BYPASS_REASON_REQUIRED', async () => {
    // given: a two-phase SOP and bypass flags without --reason
    // when: the command attempts a bypass
    // then: the refusal explains the missing reason
    const root = makeProject();
    writeSop(root, 'demo', makeManifest('demo', ['one', 'two']));

    const captured = await runAdvance([
      '--id',
      'demo',
      '--to',
      'two',
      '--project',
      root,
      '--allow-incomplete',
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(1);
    expect(envelope.code).toBe('BYPASS_REASON_REQUIRED');
    expect(envelope.data).toEqual({ id: 'demo', to: 'two' });
    expect(envelope.nextActions[0]).toContain('Add --reason');
  });

  it('when --reason is only whitespace, should also refuse with BYPASS_REASON_REQUIRED', async () => {
    // given: bypass flags with a blank --reason
    // when: the command attempts a bypass
    // then: the blank reason is rejected the same way
    const root = makeProject();
    writeSop(root, 'demo', makeManifest('demo', ['one', 'two']));

    const captured = await runAdvance([
      '--id',
      'demo',
      '--to',
      'two',
      '--project',
      root,
      '--allow-incomplete',
      '--reason',
      '   ',
      '--json'
    ]);

    expect(parseEnvelope(captured).code).toBe('BYPASS_REASON_REQUIRED');
  });

  it('when mode is assisted and --confirm is absent, should refuse with ALLOW_INCOMPLETE_RESTRICTED', async () => {
    // given: assisted presence and a reason but no --confirm
    // when: the command attempts a bypass
    // then: the refusal names the mode and asks for --confirm
    const root = makeProject();
    writeSop(root, 'demo', makeManifest('demo', ['one', 'two']));
    presenceMock.mockReturnValue(presenceWithMode('assisted'));

    const captured = await runAdvance([
      '--id',
      'demo',
      '--to',
      'two',
      '--project',
      root,
      '--allow-incomplete',
      '--reason',
      'hotfix',
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(1);
    expect(envelope.code).toBe('ALLOW_INCOMPLETE_RESTRICTED');
    expect(envelope.message).toBe('--allow-incomplete requires --confirm in assisted mode');
    expect(envelope.data).toEqual({ id: 'demo', mode: 'assisted' });
    expect(envelope.nextActions).toEqual(['Add --confirm to bypass non-interactively']);
  });

  it('when --force-confirm is set, should bypass mode enforcement without counting', async () => {
    // given: strict presence and force-confirm with a reason
    // when: the command bypasses into phase two
    // then: the bypass is applied with the reason recorded and no counter file appears
    const root = makeProject();
    writeSop(root, 'demo', makeManifest('demo', ['one', 'two']));
    presenceMock.mockReturnValue(presenceWithMode('strict'));

    const captured = await runAdvance([
      '--id',
      'demo',
      '--to',
      'two',
      '--project',
      root,
      '--allow-incomplete',
      '--reason',
      'hotfix',
      '--force-confirm',
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(0);
    expect(envelope.data).toMatchObject({ phase: 'two', bypassed: true, applied: true });
    const state = JSON.parse(readFileSync(sopStatePath(root, 'demo'), 'utf8')) as {
      history: unknown[];
    };
    expect(state.history).toEqual([{ phase: 'two', bypassed: true, reason: 'hotfix' }]);
    expect(existsSync(bypassCountPath(root, 'demo'))).toBe(false);
  });

  it('when presence is null or full-auto, should allow the bypass without counting', async () => {
    // given: a first project with no presence and a second with full-auto presence
    // when: each project bypasses with a reason and no --confirm
    // then: both succeed and neither writes a bypass counter
    const rootA = makeProject();
    writeSop(rootA, 'demo', makeManifest('demo', ['one', 'two']));
    const rootB = makeProject();
    writeSop(rootB, 'demo', makeManifest('demo', ['one', 'two']));

    const nullRun = await runAdvance([
      '--id',
      'demo',
      '--to',
      'two',
      '--project',
      rootA,
      '--allow-incomplete',
      '--reason',
      'hotfix',
      '--json'
    ]);
    presenceMock.mockReturnValue(presenceWithMode('full-auto'));
    const autoRun = await runAdvance([
      '--id',
      'demo',
      '--to',
      'two',
      '--project',
      rootB,
      '--allow-incomplete',
      '--reason',
      'hotfix',
      '--json'
    ]);

    expect(parseEnvelope(nullRun).ok).toBe(true);
    expect(parseEnvelope(autoRun).ok).toBe(true);
    expect(existsSync(bypassCountPath(rootA, 'demo'))).toBe(false);
    expect(existsSync(bypassCountPath(rootB, 'demo'))).toBe(false);
  });

  it('when confirmed in strict mode, should record one bypass', async () => {
    // given: strict presence with --confirm and no dry-run
    // when: the command bypasses into phase two
    // then: the bypass is applied and the counter file reads 1
    const root = makeProject();
    writeSop(root, 'demo', makeManifest('demo', ['one', 'two']));
    presenceMock.mockReturnValue(presenceWithMode('strict'));

    const captured = await runAdvance([
      '--id',
      'demo',
      '--to',
      'two',
      '--project',
      root,
      '--allow-incomplete',
      '--reason',
      'hotfix',
      '--confirm',
      '--json'
    ]);

    expect(parseEnvelope(captured).ok).toBe(true);
    const count = JSON.parse(readFileSync(bypassCountPath(root, 'demo'), 'utf8')) as {
      count: number;
    };
    expect(count.count).toBe(1);
  });

  it('when confirmed with --dry-run, should not consume a bypass', async () => {
    // given: strict presence with --confirm and --dry-run
    // when: the command previews the bypass
    // then: applied is false, the preview action appears and no count is written
    const root = makeProject();
    writeSop(root, 'demo', makeManifest('demo', ['one', 'two']));
    presenceMock.mockReturnValue(presenceWithMode('strict'));

    const captured = await runAdvance([
      '--id',
      'demo',
      '--to',
      'two',
      '--project',
      root,
      '--allow-incomplete',
      '--reason',
      'hotfix',
      '--confirm',
      '--dry-run',
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(envelope.data.applied).toBe(false);
    expect(envelope.nextActions).toEqual([
      'Gates passed; re-run without --dry-run to record the advance'
    ]);
    expect(existsSync(bypassCountPath(root, 'demo'))).toBe(false);
  });

  it('when the bypass cap is reached, should refuse with BYPASS_LIMIT_REACHED', async () => {
    // given: a state dir whose bypass counter is already at 3 and strict presence
    // when: the command attempts a confirmed bypass
    // then: the limit refusal names the cap
    const root = makeProject();
    writeSop(root, 'demo', makeManifest('demo', ['one', 'two']));
    writeAt(
      root,
      join('.peaks', 'sop-state', 'demo', '.bypass-count.json'),
      JSON.stringify({ count: 3 })
    );
    presenceMock.mockReturnValue(presenceWithMode('strict'));

    const captured = await runAdvance([
      '--id',
      'demo',
      '--to',
      'two',
      '--project',
      root,
      '--allow-incomplete',
      '--reason',
      'hotfix',
      '--confirm',
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(1);
    expect(envelope.code).toBe('BYPASS_LIMIT_REACHED');
    expect(envelope.message).toBe('gate bypass limit reached (3 bypasses per SOP)');
    expect(envelope.data).toEqual({ id: 'demo', limit: 3 });
    expect(envelope.nextActions).toEqual(['Satisfy the gates instead of bypassing']);
  });
});
