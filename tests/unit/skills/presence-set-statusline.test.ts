// tests/unit/skills/presence-set-statusline.test.ts
//
// `peaks skill presence:set` also ensures the PROJECT-scope Peaks status line
// is installed, so the first presence of any skill can render the status
// header even in an otherwise empty directory. The install is additive:
// idempotent, never forced, project-scope only, and a failure is a warning on
// an ok envelope rather than a failed presence.
//
// Dimensions covered:
//   - behavior:    installed on success, no-op second call, conflict preserved
//   - integration: real temp projects, real `.claude/settings.json`
//   - render:      the warnings array on the skill.presence:set envelope
//   - a11y:        a failed install still exits 0 and names the reason
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import { runSkillPresenceSet } from '../../../src/cli/commands/core/skill-presence-set-command.js';
import { planStatusLineInstall } from '../../../src/services/skills/statusline-settings-service.js';

declareDimensions('tests/unit/skills/presence-set-statusline.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SESSION_ID = 'session-presence-statusline';
const CALLER_ID = 'caller-presence-statusline';
const SKILL = 'peaks-design';

const projects: string[] = [];

afterEach(() => {
  for (const project of projects.splice(0)) rmSync(project, { recursive: true, force: true });
});

function project(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-presence-statusline-'));
  projects.push(root);
  return root;
}

/** Write the project-global binding the way `peaks workspace init` does. */
function bindSession(root: string): void {
  const runtimeDir = join(root, '.peaks', '_runtime');
  mkdirSync(join(runtimeDir, SESSION_ID), { recursive: true });
  writeFileSync(
    join(runtimeDir, 'session.json'),
    JSON.stringify(
      { sessionId: SESSION_ID, createdAt: '2026-12-06T00:00:00.000Z', projectRoot: root },
      null,
      2
    ),
    'utf8'
  );
}

type Envelope = { ok: boolean; warnings: string[]; nextActions: string[] };

async function runPresenceSet(root: string): Promise<{ envelope: Envelope; exitCode: number }> {
  const { io, captured } = makeCapturedIo();
  const previousExitCode = process.exitCode;
  process.exitCode = 0;
  try {
    await runSkillPresenceSet(SKILL, { project: root, json: true, callerId: CALLER_ID }, io);
    return {
      envelope: JSON.parse(captured.text()) as Envelope,
      exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
    };
  } finally {
    process.exitCode = previousExitCode;
  }
}

function settingsBytes(root: string): string {
  return readFileSync(join(root, '.claude', 'settings.json'), 'utf8');
}

describe('Scenario: behavior — a successful presence installs the project status line', () => {
  it('when presence:set succeeds, should write .claude/settings.json with the Peaks statusLine and be a no-op on the second call', async () => {
    // given: a temp project with a bound session and no settings file
    // when: presence:set runs twice
    // then: the first writes the Peaks status line, the second changes nothing
    const root = project();
    bindSession(root);

    const first = await runPresenceSet(root);
    const installed = settingsBytes(root);
    const second = await runPresenceSet(root);

    expect(first.envelope.ok).toBe(true);
    expect(first.envelope.warnings).toHaveLength(0);
    expect(installed).toContain('"command": "peaks statusline"');
    expect(second.envelope.ok).toBe(true);
    expect(settingsBytes(root)).toBe(installed);
    expect(planStatusLineInstall('project', root).alreadyInstalled).toBe(true);
  });
});

describe('Scenario: render — an existing non-Peaks statusLine is preserved and named', () => {
  it('when a user statusLine exists, should keep it and report a named warning', async () => {
    // given: a temp project whose settings already carry a custom statusLine
    // when: presence:set runs
    // then: presence succeeds, the custom entry is untouched, and the warning names it
    const root = project();
    bindSession(root);
    const settingsDir = join(root, '.claude');
    mkdirSync(settingsDir, { recursive: true });
    writeFileSync(
      join(settingsDir, 'settings.json'),
      JSON.stringify(
        {
          permissions: { allow: ['Bash'] },
          statusLine: { type: 'command', command: 'my-custom-status' }
        },
        null,
        2
      ),
      'utf8'
    );

    const result = await runPresenceSet(root);
    const settings = JSON.parse(settingsBytes(root)) as {
      permissions: unknown;
      statusLine: { command: string };
    };

    expect(result.envelope.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(settings.statusLine.command).toBe('my-custom-status');
    expect(settings.permissions).toEqual({ allow: ['Bash'] });
    expect(result.envelope.warnings).toHaveLength(1);
    expect(result.envelope.warnings[0]).toContain('my-custom-status');
    expect(result.envelope.warnings[0]).toContain('NOT installed');
  });
});

describe('Scenario: a11y — a failed install only warns', () => {
  it('when the settings directory cannot be created, should still succeed with a named warning', async () => {
    // given: a temp project whose `.claude` path is a regular file
    // when: presence:set runs
    // then: presence still exits 0 and the warning says the status line could not be installed
    const root = project();
    bindSession(root);
    writeFileSync(join(root, '.claude'), 'not-a-directory', 'utf8');

    const result = await runPresenceSet(root);

    expect(result.envelope.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(existsSync(join(root, '.claude', 'settings.json'))).toBe(false);
    expect(result.envelope.warnings).toHaveLength(1);
    expect(result.envelope.warnings[0]).toContain('Could not install the Peaks status line');
  });
});
