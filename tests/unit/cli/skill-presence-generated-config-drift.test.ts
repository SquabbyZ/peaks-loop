// tests/unit/cli/skill-presence-generated-config-drift.test.ts
//
// S6 (2026-09-15) — D1: the staleness verdict has to REACH someone.
//
// G4 gives the project a stamp and `detectStaleGeneratedArtifacts` gives a
// decidable answer, but a detector nobody calls is a comment. The brief's D1
// requirement is "let the stale config be discoverable" — and the channel
// chosen is `peaks skill presence`, because AGENTS.md makes it the one peaks
// call the LLM makes at the start of EVERY response. A rule that lives only in
// a SKILL.md body is compacted away; a warning riding the per-turn tool output
// is not (`.peaks/memory/per-turn-obligations-belong-in-per-turn-output.md`).
//
// These tests pin both renderings of that channel: the `--json` envelope the
// LLM parses, and the stderr line a human sees.
//
// Dimensions covered:
//   - render:      the drift notice as the LLM sees it (envelope) and as a
//                  human sees it (stderr)
//   - behavior:    stale vs current branch; the field is absent when current
//   - integration: real commander command + real project tree on disk
//   - a11y:        the notice is a single plain sentence, not a JSON blob
//                  stuffed into a human-facing line

import { Command } from 'commander';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../_setup/io.js';
import { registerSkillCommand } from '../../../src/cli/commands/core/skill-command.js';
import { buildClaudeSettingsLocalJson } from '../../../src/services/workspace/claude-settings-template.js';
import {
  generatedArtifactsStampPath,
  writeGeneratedArtifactsStamp
} from '../../../src/services/workspace/generated-artifacts-stamp.js';

declareDimensions('tests/unit/cli/skill-presence-generated-config-drift.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

// A chdir-free workspace: `_setup/tmp-workspace.ts` calls `process.chdir()`,
// which throws under Stryker's threads pool. Every test here passes
// `--project <path>` explicitly, so none of them needs the cwd.
const roots: string[] = [];
let active: { path: string } | null = null;

function getWs(): { path: string } {
  if (active === null) {
    const path = mkdtempSync(join(tmpdir(), 'peaks-presence-drift-'));
    roots.push(path);
    active = { path };
  }
  return active;
}

afterEach(() => {
  active = null;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

const SID = '2026-11-29-session-0000dd';

/** Bind the project to a session tree, so the context verdict is computable. */
function seedBoundSession(projectRoot: string): void {
  const dir = join(projectRoot, '.peaks', '_runtime');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'session.json'),
    JSON.stringify({ sessionId: SID, projectRoot }, null, 2),
    'utf8'
  );
}

/** A lease under the bound session; options vary its gate and heartbeat age. */
function seedLease(
  projectRoot: string,
  skill: string,
  opts: { gate?: string | number; heartbeatAgeMs?: number } = {}
): void {
  const dir = join(projectRoot, '.peaks', '_runtime', SID, 'leases');
  mkdirSync(dir, { recursive: true });
  const stamp = new Date(Date.now() - (opts.heartbeatAgeMs ?? 0)).toISOString();
  const lease: Record<string, unknown> = {
    callerId: 'caller-a',
    workflowId: 'wf-a',
    graphRef: 'graphs/wf-a.json',
    skill,
    depth: 0,
    startedAt: stamp,
    lastHeartbeat: stamp,
    status: 'running',
    schemaVersion: 1
  };
  if ('gate' in opts) lease.gate = opts.gate;
  writeFileSync(join(dir, 'presence-caller-a-wf-a.json'), JSON.stringify(lease, null, 2), 'utf8');
}

async function runPresenceData(
  projectRoot: string,
  extraArgs: readonly string[] = []
): Promise<Record<string, unknown>> {
  const { stdout } = await runPresence(projectRoot, ['--json', ...extraArgs]);
  const envelope = JSON.parse(stdout) as { command?: string; data: Record<string, unknown> };
  expect(envelope.command).toBe('skill.presence');
  return envelope.data;
}

/** A project that has been initialized: a generated artifact exists on disk. */
function seedGeneratedArtifact(projectRoot: string): void {
  mkdirSync(join(projectRoot, '.claude'), { recursive: true });
  writeFileSync(join(projectRoot, '.claude', 'settings.local.json'), '{}\n', 'utf8');
}

/**
 * A project whose generated artifact still matches the current template.
 *
 * The staleness verdict follows the CONTENT, so "the config is current" has to
 * mean the artifact carries what the current template declares — a stamp alone
 * cannot make it current.
 */
function seedCurrentArtifact(projectRoot: string): void {
  mkdirSync(join(projectRoot, '.claude'), { recursive: true });
  writeFileSync(
    join(projectRoot, '.claude', 'settings.local.json'),
    `${JSON.stringify(buildClaudeSettingsLocalJson(), null, 2)}\n`,
    'utf8'
  );
}

async function runPresence(
  projectRoot: string,
  extraArgs: readonly string[] = []
): Promise<{ stdout: string; stderr: string }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerSkillCommand(program, io);
  await program.parseAsync(['skill', 'presence', '--project', projectRoot, ...extraArgs], {
    from: 'user'
  });
  return { stdout: captured.text(), stderr: captured.stderrText() };
}

describe('Scenario: render — generated-config drift rides `skill presence`', () => {
  it('reports the drift in the --json envelope the LLM reads', async () => {
    const ws = getWs();
    seedGeneratedArtifact(ws.path);
    // Forge the stamp `npm i -g peaks-loop@4.0.40` would have left behind.
    writeGeneratedArtifactsStamp(ws.path, { packageVersion: '4.0.40' });

    const { stdout } = await runPresence(ws.path, ['--json']);
    const envelope = JSON.parse(stdout) as {
      ok: boolean;
      warnings: string[];
      data: {
        generatedArtifacts?: { stale: boolean; reasons: string[]; onDiskPackageVersion: string };
      };
    };

    expect(envelope.ok).toBe(true);
    expect(envelope.data.generatedArtifacts?.stale).toBe(true);
    // The release that wrote the artifacts is reported as information; the
    // CONTENT is what makes the project stale.
    expect(envelope.data.generatedArtifacts?.reasons).toContain('package-upgraded');
    expect(envelope.data.generatedArtifacts?.reasons).toContain('content-drift');
    expect(envelope.data.generatedArtifacts?.onDiskPackageVersion).toBe('4.0.40');
    // The remedy has to be IN the message, not inferable from it — the reader
    // is an LLM that must be able to act without guessing a command.
    expect(envelope.warnings.join('\n')).toContain('4.0.40');
    expect(envelope.warnings.join('\n')).toContain('peaks workspace init');
    // The message has to name the FILE that does not match.
    expect(envelope.warnings.join('\n')).toContain('.claude/settings.local.json');
  });

  it('prints the same notice to stderr for a human running the command by hand', async () => {
    const ws = getWs();
    seedGeneratedArtifact(ws.path);
    writeGeneratedArtifactsStamp(ws.path, { packageVersion: '4.0.40' });

    const { stderr } = await runPresence(ws.path);

    expect(stderr).toContain('produced by peaks-loop 4.0.40');
    expect(stderr).toContain('peaks workspace init');
  });

  it('says NOTHING when the config is current — no field, no warning', async () => {
    const ws = getWs();
    seedCurrentArtifact(ws.path);
    writeGeneratedArtifactsStamp(ws.path);

    const { stdout, stderr } = await runPresence(ws.path, ['--json']);
    const envelope = JSON.parse(stdout) as { data: Record<string, unknown> };

    expect(envelope.data.generatedArtifacts).toBeUndefined();
    expect(stderr).toBe('');
  });

  it('says NOTHING when only the release number moved on and the content still matches', async () => {
    // given: a generated artifact whose content still matches the template
    // when: only the release number recorded in the stamp moved on
    // then: the presence report carries no drift field and no warning
    const ws = getWs();
    seedCurrentArtifact(ws.path);
    writeGeneratedArtifactsStamp(ws.path, { packageVersion: '4.0.40' });

    const { stdout, stderr } = await runPresence(ws.path, ['--json']);
    const envelope = JSON.parse(stdout) as { data: Record<string, unknown> };

    expect(envelope.data.generatedArtifacts).toBeUndefined();
    expect(stderr).toBe('');
  });

  it('reports UNSTAMPED generated config — the population that reported the defect', async () => {
    const ws = getWs();
    seedGeneratedArtifact(ws.path);

    const { stdout } = await runPresence(ws.path, ['--json']);
    const envelope = JSON.parse(stdout) as {
      data: {
        generatedArtifacts?: {
          stale: boolean;
          reasons: string[];
          onDiskPackageVersion: string | null;
        };
      };
    };

    expect(envelope.data.generatedArtifacts?.stale).toBe(true);
    expect(envelope.data.generatedArtifacts?.reasons).toEqual(['unstamped']);
    expect(envelope.data.generatedArtifacts?.onDiskPackageVersion).toBeNull();
  });

  it('says nothing for a project with no generated config at all', async () => {
    const ws = getWs();

    const { stdout } = await runPresence(ws.path, ['--json']);
    const envelope = JSON.parse(stdout) as { data: Record<string, unknown> };

    expect(envelope.data.generatedArtifacts).toBeUndefined();
  });

  it('the stamp file is NOT one of the artifacts it inspects (no self-reference)', async () => {
    const ws = getWs();
    // A stamp with no artifact beside it: the project never generated anything,
    // so there is nothing to be behind.
    writeGeneratedArtifactsStamp(ws.path, { packageVersion: '0.0.1-does-not-exist' });

    const { stdout } = await runPresence(ws.path, ['--json']);
    const envelope = JSON.parse(stdout) as { data: Record<string, unknown> };

    expect(envelope.data.generatedArtifacts).toBeUndefined();
    // Sanity: the stamp really is on disk.
    expect(generatedArtifactsStampPath(ws.path)).toContain('generated-artifacts.json');
  });
});

// An unanchored skill calls no `presence:set`, so `active: false` used to be
// the whole envelope — no ratio, no action, and the loop-hygiene rule keyed on
// `context.action` could never fire. The inactive envelope now names the call
// that fixes it, and carries the real context when the verdict is computable.
describe('Scenario: render — an inactive presence signals anchor-required', () => {
  it('when nothing is active, should name the anchor command', async () => {
    // given: a bound session tree with no lease anywhere
    // when: the presence is read as JSON
    // then: the envelope is still inactive and names the call that anchors it
    seedBoundSession(getWs().path);
    const data = await runPresenceData(getWs().path);
    expect(data.active).toBe(false);
    // Without --check-stale the diagnostic is NOT attached: the anchor signal
    // rides out instead, and no stale count is invented.
    expect('presenceInactive' in data).toBe(false);
    expect('stale' in data).toBe(false);
    expect(data.anchorRequired).toBe(true);
    expect(data.anchorCommand).toBe('peaks skill presence:set <skill>');
  });

  it('when the verdict is computable, should report anchor-required at the real ratio', async () => {
    // given: a bound session and a window the probe can read
    // when: the presence is read as JSON
    // then: the context carries the verdict's own ratio under the anchor action
    seedBoundSession(getWs().path);
    withEnv('CLAUDE_CODE_ENTRYPOINT', 'cli');
    withEnv('CLAUDE_CONTEXT_USAGE_PERCENT', '0.82');
    const data = await runPresenceData(getWs().path);
    const context = data.context as { ratioPct?: string; action?: string };
    expect(context.action).toBe('anchor-required');
    expect(context.ratioPct).toBe('82.0%');
  });

  it('when the verdict cannot be computed, should omit context and keep anchorRequired', async () => {
    // given: a project with no bound session, so no ratio can be read
    // when: the presence is read as JSON
    // then: no context is invented, and the anchor signal still rides out
    const data = await runPresenceData(getWs().path);
    expect('context' in data).toBe(false);
    expect(data.anchorRequired).toBe(true);
  });

  it('when a lease is active, should leave the envelope and its tiers unchanged', async () => {
    // given: a live lease and a window below every threshold
    // when: the presence is read as JSON
    // then: the active envelope carries no anchor fields, and still tiers
    seedBoundSession(getWs().path);
    seedLease(getWs().path, 'peaks-rd');
    withEnv('CLAUDE_CODE_ENTRYPOINT', 'cli');
    withEnv('CLAUDE_CONTEXT_USAGE_PERCENT', '0.10');
    const data = await runPresenceData(getWs().path);
    expect(data.active).toBe(true);
    // Without --check-stale the staleness fields are NOT attached.
    expect('stale' in data).toBe(false);
    expect('staleReason' in data).toBe(false);
    expect('anchorRequired' in data).toBe(false);
    expect('anchorCommand' in data).toBe(false);
    expect((data.context as { action?: string }).action).toBe('none');
  });
});

// The inactive and stale envelopes have their own branches. The cases below
// drive them through the real command so the whole file is measurable without
// a cwd (the cross-session suites that also cover this file call chdir).
describe('Scenario: behavior — the inactive and stale envelopes carry their branches', () => {
  it('when the read is inactive and --check-stale is asked for, should attach the diagnostic and the anchor', async () => {
    // given: a bound session tree holding only a stale lease
    // when: the presence is read as JSON with --check-stale
    // then: the envelope explains why nothing is active and still names the anchor
    const ws = getWs();
    seedBoundSession(ws.path);
    seedLease(ws.path, 'peaks-code', { heartbeatAgeMs: 2 * 60 * 60 * 1000 });
    const data = await runPresenceData(ws.path, ['--check-stale']);
    const inactive = data.presenceInactive as {
      reason?: string;
      leaseCount?: number;
      staleCount?: number;
    };
    expect(data.active).toBe(false);
    expect(data.stale).toBe(true);
    expect(data.staleReason).toBe('no-presence');
    expect(inactive.reason).toBe('all-stale');
    expect(inactive.leaseCount).toBe(1);
    expect(inactive.staleCount).toBe(1);
    expect(data.anchorRequired).toBe(true);
    expect(String(data.anchorCommand)).toContain('peaks skill presence:set');
  });

  it('when a lease is active and --check-stale is asked for, should attach the staleness fields', async () => {
    // given: a bound session tree holding a live lease whose caller id is the current outer session
    // when: the presence is read as JSON with --check-stale
    // then: the envelope reports the lease active and not stale, with no anchor fields
    const ws = getWs();
    seedBoundSession(ws.path);
    seedLease(ws.path, 'peaks-rd', { gate: 'qa-validation' });
    withEnv('CLAUDE_CODE_SESSION_ID', 'caller-a');
    withEnv('CLAUDE_CODE_ENTRYPOINT', 'cli');
    withEnv('CLAUDE_CONTEXT_USAGE_PERCENT', '0.10');
    const data = await runPresenceData(ws.path, ['--check-stale']);
    expect(data.active).toBe(true);
    expect(data.stale).toBe(false);
    expect(data.gate).toBe('qa-validation');
    expect('anchorRequired' in data).toBe(false);
    expect((data.context as { action?: string }).action).toBe('none');
  });

  it('when an active lease records a gate, should project it', async () => {
    // given: a live lease whose gate is a non-empty string
    // when: the presence is read as JSON
    // then: the gate cell carries that string
    const ws = getWs();
    seedBoundSession(ws.path);
    seedLease(ws.path, 'peaks-code', { gate: 'startup' });
    const data = await runPresenceData(ws.path);
    expect(data.active).toBe(true);
    expect(data.gate).toBe('startup');
  });

  it('when an active lease records an empty gate, should project null instead of an empty string', async () => {
    // given: a live lease whose gate is the empty string
    // when: the presence is read as JSON
    // then: the gate cell is null, not an empty string
    const ws = getWs();
    seedBoundSession(ws.path);
    seedLease(ws.path, 'peaks-code', { gate: '' });
    const data = await runPresenceData(ws.path);
    expect(data.active).toBe(true);
    expect(data.gate).toBeNull();
  });

  it('when an active lease records a non-string gate, should project null', async () => {
    // given: a live lease whose gate is a number, not a string
    // when: the presence is read as JSON
    // then: the gate cell is null, so a malformed lease cannot leak a non-string
    const ws = getWs();
    seedBoundSession(ws.path);
    seedLease(ws.path, 'peaks-code', { gate: 42 });
    const data = await runPresenceData(ws.path);
    expect(data.active).toBe(true);
    expect(data.gate).toBeNull();
  });

  it('when a lease is active but no session is bound, should report the lease without inventing a context', async () => {
    // given: a live lease in a project with no session binding, so no ratio is readable
    // when: the presence is read as JSON
    // then: the lease is active, and no context is invented
    const ws = getWs();
    seedLease(ws.path, 'peaks-qa');
    const data = await runPresenceData(ws.path);
    expect(data.active).toBe(true);
    expect(data.skill).toBe('peaks-qa');
    expect('context' in data).toBe(false);
    expect('anchorRequired' in data).toBe(false);
  });
});

describe('Scenario: render — the presence command help names its surface', () => {
  it('when skill presence --help renders, should name the command and its options', () => {
    // given: the skill command tree
    // when: the presence subcommand's help is rendered
    // then: its description and both option help lines are present
    const { io } = makeCapturedIo();
    const program = new Command();
    registerSkillCommand(program, io);
    const skill = program.commands.find((c) => c.name() === 'skill');
    const presence = skill?.commands.find((c) => c.name() === 'presence');
    expect(presence?.description()).toBe(
      'Show the currently active Peaks skill (alias: presence:get)'
    );
    const help = presence?.helpInformation() ?? '';
    expect(help).toContain('slice 002 (v2.15.0)');
    expect(help).toContain('project root (default: cwd)');
  });
});
