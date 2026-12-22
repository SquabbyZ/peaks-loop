// tests/unit/cli/commands/sop-register-command.test.ts
//
// `peaks sop register` through the registered Commander subcommand: project and
// global registration, dry-run preview, command-gate escalation, not-found,
// invalid lint and malformed-manifest refusals, and both output modes. SOP
// manifests and registries live in temp roots with PEAKS_HOME redirected.

import { Command } from 'commander';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { registerSopRegisterCommand } from '../../../../src/cli/commands/sop-register-command.js';
import type { SopGate, SopManifest } from '../../../../src/services/sop/sop-types.js';

declareDimensions('tests/unit/cli/commands/sop-register-command.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const roots: string[] = [];
const originalPeaksHome = process.env.PEAKS_HOME;
let savedExitCode: string | number | null | undefined;

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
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

function makeRoots(): { project: string; home: string } {
  const root = mkdtempSync(join(tmpdir(), 'peaks-sop-register-cli-'));
  roots.push(root);
  const project = join(root, 'project');
  const home = join(root, 'home');
  mkdirSync(project, { recursive: true });
  mkdirSync(home, { recursive: true });
  process.env.PEAKS_HOME = home;
  return { project, home };
}

function writeAt(base: string, rel: string, content: string): void {
  const abs = join(base, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
}

function fileGateManifest(id: string): SopManifest {
  return {
    id,
    name: id,
    phases: ['draft'],
    gates: [{ id: 'g1', phase: 'draft', check: { type: 'file-exists', path: 'README.md' } }]
  };
}

function commandGateManifest(id: string): SopManifest {
  const gates: SopGate[] = [
    { id: 'g1', phase: 'draft', check: { type: 'command', run: ['echo', 'ok'] } }
  ];
  return { id, name: id, phases: ['draft'], gates };
}

function writeProjectSop(project: string, id: string, manifest: SopManifest): void {
  writeAt(project, join('.peaks', 'sops', id, 'sop.json'), JSON.stringify(manifest, null, 2));
}

function writeGlobalSop(home: string, id: string, manifest: SopManifest): void {
  writeAt(home, join('sops', id, 'sop.json'), JSON.stringify(manifest, null, 2));
}

async function runRegister(args: readonly string[]): Promise<{
  captured: CapturedIo;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const sop = program.command('sop');
  registerSopRegisterCommand(sop, io);
  process.exitCode = 0;
  await program.parseAsync(['sop', 'register', ...args], { from: 'user' });
  return {
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

describe('(integration) project and global registry writes', () => {
  it('when a valid project SOP is registered, should write the project registry and report applied true', async () => {
    // given: a valid project SOP manifest
    // when: sop register runs with --project and --json
    // then: the envelope is ok, applied true, scope project and registry.json holds the gate
    const { project } = makeRoots();
    writeProjectSop(project, 'demo', fileGateManifest('demo'));

    const { captured, exitCode } = await runRegister([
      '--id',
      'demo',
      '--project',
      project,
      '--json'
    ]);

    expect(exitCode).toBe(0);
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'sop.register',
      nextActions: [],
      data: {
        id: 'demo',
        scope: 'project',
        applied: true,
        gateCount: 1,
        registered: {
          id: 'demo',
          path: 'sops/demo/sop.json',
          gates: [
            {
              ref: 'demo/g1',
              gateId: 'g1',
              sopId: 'demo',
              phase: 'draft',
              transition: 'demo:draft'
            }
          ]
        }
      }
    });
    const registryPath = join(project, '.peaks', 'sops', 'registry.json');
    const registry = JSON.parse(readFileSync(registryPath, 'utf8')) as {
      sops: Array<{ id: string }>;
      gateCount: number;
    };
    expect(registry.sops.map((sop) => sop.id)).toEqual(['demo']);
    expect(registry.gateCount).toBe(1);
  });

  it('when dry-run is passed, should preview applied false without writing registry.json', async () => {
    // given: a valid project SOP manifest and --dry-run
    // when: sop register runs with --json
    // then: applied is false, the re-run action is present and no registry exists
    const { project } = makeRoots();
    writeProjectSop(project, 'preview', fileGateManifest('preview'));

    const { captured, exitCode } = await runRegister([
      '--id',
      'preview',
      '--project',
      project,
      '--dry-run',
      '--json'
    ]);

    expect(exitCode).toBe(0);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.applied).toBe(false);
    expect(envelope.nextActions).toEqual(['Re-run without --dry-run to write registry.json']);
    expect(existsSync(join(project, '.peaks', 'sops', 'registry.json'))).toBe(false);
  });

  it('when --project is omitted in text mode, should register into the global Peaks home', async () => {
    // given: a valid global SOP manifest under the redirected PEAKS_HOME
    // when: sop register runs without --project or --json
    // then: the scope is global, stdout prints the data and the global registry is written
    const { home } = makeRoots();
    writeGlobalSop(home, 'global-sop', fileGateManifest('global-sop'));

    const { captured, exitCode } = await runRegister(['--id', 'global-sop']);

    expect(exitCode).toBe(0);
    const data = JSON.parse(captured.text()) as Record<string, unknown>;
    expect(data).toMatchObject({ id: 'global-sop', scope: 'global', applied: true });
    expect(existsSync(join(home, 'sops', 'registry.json'))).toBe(true);
  });
});

describe('(behavior) validation and allow-commands escalation', () => {
  it('when a command gate is registered, should require --allow-commands to succeed', async () => {
    // given: a SOP with a command gate
    // when: sop register runs without then with --allow-commands
    // then: the first is refused SOP_INVALID and the second is applied
    const { project } = makeRoots();
    writeProjectSop(project, 'cmd-sop', commandGateManifest('cmd-sop'));

    const refused = await runRegister(['--id', 'cmd-sop', '--project', project, '--json']);
    expect(refused.exitCode).toBe(1);
    expect(envelopeOf(refused.captured)).toMatchObject({
      ok: false,
      command: 'sop.register',
      code: 'SOP_INVALID',
      data: { id: 'cmd-sop' },
      nextActions: ['Run peaks sop lint to see why the SOP is not registrable']
    });

    const allowed = await runRegister([
      '--id',
      'cmd-sop',
      '--project',
      project,
      '--allow-commands',
      '--json'
    ]);
    expect(allowed.exitCode).toBe(0);
    expect(envelopeOf(allowed.captured)).toMatchObject({
      ok: true,
      data: { id: 'cmd-sop', applied: true, scope: 'project' }
    });
  });
});

describe('(a11y) not-found, malformed and text-mode failures', () => {
  it('when the SOP does not exist, should report SOP_NOT_FOUND on stderr without --json', async () => {
    // given: an empty project with no manifest
    // when: sop register runs without --json
    // then: stdout stays empty, stderr names SOP_NOT_FOUND and exit code is 1
    const { project } = makeRoots();

    const { captured, exitCode } = await runRegister(['--id', 'missing', '--project', project]);

    expect(exitCode).toBe(1);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain('SOP_NOT_FOUND:');
    expect(captured.stderrText()).toContain('No SOP found for id "missing"');
    expect(captured.stderrText()).toContain(
      '- Run peaks sop lint to see why the SOP is not registrable'
    );
  });

  it('when the manifest JSON is malformed, should report SOP_REGISTER_FAILED', async () => {
    // given: a project SOP manifest containing invalid JSON
    // when: sop register runs with --json
    // then: the non-SopRegisterError catch maps it to SOP_REGISTER_FAILED and exit 1
    const { project } = makeRoots();
    writeAt(project, join('.peaks', 'sops', 'broken', 'sop.json'), '{not-json');

    const { captured, exitCode } = await runRegister([
      '--id',
      'broken',
      '--project',
      project,
      '--json'
    ]);

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'sop.register',
      code: 'SOP_REGISTER_FAILED',
      data: { id: 'broken' }
    });
  });
});
