// tests/unit/services/doctor/gateguard-conflict.test.ts
//
// Behaviour of the gateguard-fact-force conflict doctor check: PreToolUse entry
// extraction from global and project settings, malformed settings tolerance,
// .peaks skip detection across hook needles, the unrouted failure message and
// the default on-disk probe with an isolated temporary home directory.
//
// Dimensions covered: behavior, integration.
// Omitted: render (returns structured DoctorCheck records, no renderer) and
// a11y (messages are structured data with no terminal or exit-code surface).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  check,
  collectGateguardEntries
} from '../../../../src/services/doctor/doctor-service/checks/gateguard-conflict.js';
import type {
  DoctorCheck,
  DoctorContext,
  DoctorOptions,
  GateguardProbeResult
} from '../../../../src/services/doctor/doctor-service/types.js';

const sandbox = vi.hoisted(() => ({ home: '' }));

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, homedir: () => sandbox.home };
});

declareDimensions(
  'tests/unit/services/doctor/gateguard-conflict.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'check.run returns structured DoctorCheck data, no renderer' },
    {
      dim: 'a11y',
      reason: 'check messages are structured data with no terminal or exit-code surface'
    }
  ]
);

const roots: string[] = [];

function tempDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-gateguard-'));
  roots.push(root);
  return root;
}

function writeSettings(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, 'utf8');
}

function probe(overrides: Partial<GateguardProbeResult> = {}): GateguardProbeResult {
  return {
    globalSettingsPath: '/home/tester/.claude/settings.json',
    globalSettings: null,
    projectSettingsPath: '/work/app/.claude/settings.json',
    projectSettings: null,
    ...overrides
  };
}

function settingsWith(entries: unknown[]): Record<string, unknown> {
  return { hooks: { PreToolUse: entries } };
}

function commandHook(command: string, matcher?: unknown): Record<string, unknown> {
  const entry: Record<string, unknown> = {
    hooks: [{ type: 'command', command }]
  };
  if (matcher !== undefined) entry['matcher'] = matcher;
  return entry;
}

function context(
  options: DoctorOptions,
  projectRootResolver: () => string | null = () => null
): DoctorContext {
  return {
    options,
    registry: { skills: [], failures: [] },
    skills: [],
    schemaRoot: '',
    presence: null,
    workspaceInitialized: false,
    statusLineInstalled: false,
    platform: 'linux',
    resolvedL3Root: '',
    projectRootResolver,
    isValidSessionId: () => true,
    accumulatedChecks: []
  };
}

function runCheck(
  options: DoctorOptions,
  projectRootResolver: () => string | null = () => null
): readonly DoctorCheck[] {
  return check.run(context(options, projectRootResolver)) as readonly DoctorCheck[];
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  sandbox.home = '';
});

describe('behavior — entry extraction, skip detection and check verdicts', () => {
  it('when settings are absent or have malformed shapes, should return no entries', () => {
    // given: a list of settings payloads with missing, null or invalid shapes
    // when: collectGateguardEntries inspects each payload
    // then: every malformed shape yields an empty location list
    const malformed: unknown[] = [
      null,
      'text',
      42,
      {},
      { hooks: null },
      { hooks: 'nope' },
      { hooks: {} },
      { hooks: { PreToolUse: {} } },
      {
        hooks: {
          PreToolUse: [
            null,
            'entry',
            { matcher: 5 },
            { hooks: 'no' },
            {
              hooks: [
                null,
                'hook',
                { type: 5, command: 5 },
                { command: '' },
                { command: 'echo hi' }
              ]
            }
          ]
        }
      }
    ];

    for (const globalSettings of malformed) {
      expect(
        collectGateguardEntries(
          probe({ globalSettings, projectSettingsPath: null, projectSettings: null })
        )
      ).toEqual([]);
    }
  });

  it('when a PreToolUse entry has a gateguard hook, should return normalized global then project locations', () => {
    // given: global entries with valid, omitted and non-string fields plus a project entry
    // when: collectGateguardEntries inspects the probe
    // then: matching entries are kept in order with only string fields and optional matchers
    const globalSettings = settingsWith([
      { matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'npx GATEGUARD-fact-force' }] },
      { hooks: [{ command: 'fact_force' }] },
      { matcher: 123, hooks: [{ type: 5, command: 'a fact-force' }, null, 'x'] }
    ]);
    const projectSettings = settingsWith([
      { matcher: 'Write', hooks: [{ type: 'command', command: 'gateguard' }] }
    ]);

    const locations = collectGateguardEntries(probe({ globalSettings, projectSettings }));

    expect(locations).toHaveLength(4);
    expect(locations[0]).toEqual({
      source: 'global',
      sourcePath: '/home/tester/.claude/settings.json',
      entry: {
        matcher: 'Edit|Write',
        hooks: [{ type: 'command', command: 'npx GATEGUARD-fact-force' }]
      }
    });
    expect(locations[1]?.entry).toEqual({ hooks: [{ command: 'fact_force' }] });
    expect('matcher' in (locations[1]?.entry ?? {})).toBe(false);
    expect(locations[2]?.entry).toEqual({ hooks: [{ command: 'a fact-force' }] });
    expect('matcher' in (locations[2]?.entry ?? {})).toBe(false);
    expect(locations[3]).toEqual({
      source: 'project',
      sourcePath: '/work/app/.claude/settings.json',
      entry: { matcher: 'Write', hooks: [{ type: 'command', command: 'gateguard' }] }
    });
  });

  it('when the probe has no global or project paths, should fall back for global and skip project', () => {
    // given: matching hooks in both payloads but null paths for both sources
    // when: collectGateguardEntries inspects the probe
    // then: only the global location survives under the fallback source path
    const hook = settingsWith([commandHook('gateguard-fact-force', 'Edit')]);

    const locations = collectGateguardEntries(
      probe({
        globalSettingsPath: null,
        globalSettings: hook,
        projectSettingsPath: null,
        projectSettings: hook
      })
    );

    expect(locations).toHaveLength(1);
    expect(locations[0]?.source).toBe('global');
    expect(locations[0]?.sourcePath).toBe('~/.claude/settings.json');
  });

  it('when a gateguard hook already skips peaks through any accepted spelling, should pass', () => {
    // given: hooks routed by matcher or by each supported skip needle
    // when: check.run evaluates the injected probe
    // then: the check is ok and reports that a skip pattern is configured
    const skipped = [
      commandHook('gateguard-fact-force', '.PEAKS/**'),
      commandHook('gateguard-fact-force .peaks'),
      { hooks: [{ command: 'gateguard-fact-force peaks-skip' }] },
      { hooks: [{ command: 'gateguard-fact-force skip-glob' }] },
      { hooks: [{ command: 'gateguard-fact-force --skip' }] },
      { hooks: [{ type: 'command' }, { command: 'gateguard-fact-force skip_paths' }] }
    ];
    const injected = probe({
      globalSettings: settingsWith(skipped),
      projectSettings: settingsWith([commandHook('fact-force --skip', 'Write')])
    });

    const result = runCheck({ gateguardProbe: () => injected });

    expect(check.name).toBe('gateguard-conflict');
    expect(result).toHaveLength(1);
    expect(result[0]?.id).toBe('integration:gateguard-peaks-conflict');
    expect(result[0]?.ok).toBe(true);
    expect(result[0]?.message).toContain(
      'installed in global + global + global + global + global + global + project'
    );
    expect(result[0]?.message).toContain('.peaks/** skip pattern is configured');
  });

  it('when unrouted hooks are installed, should fail and list deduplicated sources and matchers', () => {
    // given: two global entries in one file plus one project entry, all without skips
    // when: check.run evaluates the injected probe
    // then: the failure message lists each source path once, matchers with * fallback, and the workaround
    const globalSettings = settingsWith([
      commandHook('npx gateguard-fact-force', 'Edit|Write'),
      { hooks: [{ type: 'command', command: 'gateguard-fact-force' }] }
    ]);
    const projectSettings = settingsWith([commandHook('fact_force', 'Write')]);
    const injected = probe({
      globalSettingsPath: '/tmp/global/settings.json',
      globalSettings,
      projectSettingsPath: '/tmp/project/settings.json',
      projectSettings
    });

    const result = runCheck({ gateguardProbe: () => injected });

    expect(result).toHaveLength(1);
    expect(result[0]?.ok).toBe(false);
    expect(result[0]?.message).toContain(
      '(/tmp/global/settings.json + /tmp/project/settings.json, matcher: Edit|Write, *, Write)'
    );
    expect(result[0]?.message).toContain('ECC_DISABLED_HOOKS=pre:edit-write:gateguard-fact-force');
  });

  it('when some hooks are routed and others are not, should report only the unrouted source', () => {
    // given: a routed global hook and an unrouted project hook
    // when: check.run evaluates the injected probe
    // then: the failure names the project path only
    const injected = probe({
      globalSettingsPath: '/tmp/global/settings.json',
      globalSettings: settingsWith([commandHook('gateguard-fact-force', '.peaks/**')]),
      projectSettingsPath: '/tmp/project/settings.json',
      projectSettings: settingsWith([commandHook('gateguard-fact-force', 'Edit')])
    });

    const result = runCheck({ gateguardProbe: () => injected });

    expect(result[0]?.ok).toBe(false);
    expect(result[0]?.message).toContain('/tmp/project/settings.json, matcher: Edit');
    expect(result[0]?.message).not.toContain('/tmp/global/settings.json');
  });

  it('when no gateguard hook is installed, should report ok with the no-hook message', () => {
    // given: a probe with no PreToolUse hooks in either settings file
    // when: check.run evaluates the injected probe
    // then: the check passes and states no hook was detected
    const injected = probe({
      globalSettings: settingsWith([commandHook('echo hello', 'Edit')])
    });

    const result = runCheck({ gateguardProbe: () => injected });

    expect(result[0]?.ok).toBe(true);
    expect(result[0]?.message).toContain('No gateguard-fact-force PreToolUse hook detected');
  });

  it('when the probe throws, should return an ok skip message with the error text', () => {
    // given: an injected probe that throws an Error
    // when: check.run invokes the probe
    // then: the failure is caught and reported as a skipped check
    const result = runCheck({
      gateguardProbe: () => {
        throw new Error('probe exploded');
      }
    });

    expect(result[0]?.ok).toBe(true);
    expect(result[0]?.message).toBe('gateguard probe failed (probe exploded); skipping check');
  });
});

describe('integration — default on-disk probe with a temporary home', () => {
  it('when global settings contain a gateguard hook and no project root exists, should report global failure', () => {
    // given: a temporary home with a gateguard hook and a null project root resolver
    // when: check.run uses the default probe
    // then: the global settings path is the reported source
    const home = tempDir();
    sandbox.home = home;
    const globalPath = join(home, '.claude', 'settings.json');
    writeSettings(
      globalPath,
      JSON.stringify(settingsWith([commandHook('gateguard-fact-force', 'Edit')]))
    );

    const result = runCheck({}, () => null);

    expect(result[0]?.ok).toBe(false);
    expect(result[0]?.message).toContain(`${globalPath}, matcher: Edit`);
  });

  it('when project settings are malformed JSON and global settings are missing, should pass as no hook', () => {
    // given: an empty temporary home and a project settings file with invalid JSON
    // when: check.run uses the default probe with a non-null project root
    // then: both unreadable payloads resolve to no entries
    const home = tempDir();
    const projectRoot = tempDir();
    sandbox.home = home;
    writeSettings(join(projectRoot, '.claude', 'settings.json'), '{ not valid json');

    const result = runCheck({}, () => projectRoot);

    expect(result[0]?.ok).toBe(true);
    expect(result[0]?.message).toContain('No gateguard-fact-force PreToolUse hook detected');
  });

  it('when project settings contain a gateguard hook, should report the project settings path', () => {
    // given: an empty temporary home and a project settings file with a hook
    // when: check.run uses the default probe with a non-null project root
    // then: the project file is detected and fails the check
    const home = tempDir();
    const projectRoot = tempDir();
    sandbox.home = home;
    const projectPath = join(projectRoot, '.claude', 'settings.json');
    writeSettings(
      projectPath,
      JSON.stringify(settingsWith([{ hooks: [{ command: 'fact_force' }] }]))
    );

    const result = runCheck({}, () => projectRoot);

    expect(result[0]?.ok).toBe(false);
    expect(result[0]?.message).toContain(`${projectPath}, matcher: *`);
  });
});
