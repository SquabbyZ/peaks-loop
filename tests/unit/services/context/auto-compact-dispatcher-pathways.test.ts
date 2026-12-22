// tests/unit/services/context/auto-compact-dispatcher-pathways.test.ts
//
// Pathway coverage for dispatchIdeCompact: shell-exec for both targets,
// ide-native main/sub-agent (hook install, repair, idempotence, default path),
// llm-self-compress, noop, unknown future pathways, no compact profile,
// adapter/environment detection, and the env/target defaults.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { dispatchIdeCompact } from '../../../../src/services/context/auto-compact-dispatcher.js';
import { TRAE_ADAPTER } from '../../../../src/services/ide/adapters/trae-adapter.js';
import {
  _resetAdaptersForTesting,
  _setAdapterForTesting
} from '../../../../src/services/ide/ide-registry.js';
import type { IdeAdapter, IdeCompactProfile } from '../../../../src/services/ide/ide-types.js';

declareDimensions('tests/unit/services/context/auto-compact-dispatcher-pathways.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const roots: string[] = [];
let warnSpy: ReturnType<typeof vi.spyOn>;

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-dispatch-pathways-'));
  roots.push(root);
  return root;
}

function traeAdapter(
  compact: IdeCompactProfile | undefined,
  withLocalSettings = false
): IdeAdapter {
  const settings: IdeAdapter['settings'] = withLocalSettings
    ? { ...TRAE_ADAPTER.settings, localSettingsFileName: 'settings.local.json' }
    : { ...TRAE_ADAPTER.settings };
  return compact === undefined
    ? { ...TRAE_ADAPTER, settings }
    : { ...TRAE_ADAPTER, settings, compact };
}

function compactProfile(
  pathway: string,
  overrides: Partial<IdeCompactProfile> = {}
): IdeCompactProfile {
  return {
    envVarForContextPercent: 'TRAE_CONTEXT_USAGE_PERCENT',
    compactCommand: 'trae --compact',
    compactPathway: pathway as IdeCompactProfile['compactPathway'],
    ...overrides
  };
}

beforeEach(() => {
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  _resetAdaptersForTesting();
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — shell-exec and ide-native sub-agent pathways', () => {
  it('when a shell-exec adapter receives the main target, should defer to llm-self-compress with a warning', async () => {
    // given: a trae adapter declaring the deprecated shell-exec pathway
    // when: dispatchIdeCompact runs for target main
    // then: the response is ok on llm-self-compress and the deprecation warning names the adapter
    _setAdapterForTesting('trae', traeAdapter(compactProfile('shell-exec')));
    const root = makeRoot();
    const result = await dispatchIdeCompact({
      projectRoot: root,
      sessionId: 'sid',
      env: { TRAE_CLI: '1' },
      target: 'main'
    });

    expect(result.ok).toBe(true);
    expect(result.ide).toBe('trae');
    expect(result.pathway).toBe('llm-self-compress');
    expect(result.message).toContain("Main-session target on shell-exec adapter 'trae'");
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("shell-exec pathway is deprecated on adapter 'trae' (target='main')")
    );
  });

  it('when a shell-exec adapter receives the sub-agent target, should return the deprecated envelope with the command', async () => {
    // given: a trae adapter declaring shell-exec
    // when: dispatchIdeCompact runs for target sub-agent
    // then: the result keeps the shell-exec pathway and names the compact command
    _setAdapterForTesting('trae', traeAdapter(compactProfile('shell-exec')));
    const root = makeRoot();
    const result = await dispatchIdeCompact({
      projectRoot: root,
      sessionId: 'sid',
      env: { TRAE_CLI: '1' },
      target: 'sub-agent'
    });

    expect(result.ok).toBe(true);
    expect(result.pathway).toBe('shell-exec');
    expect(result.message).toContain("command 'trae --compact'");
    expect(warnSpy).toHaveBeenCalled();
  });

  it('when an ide-native adapter receives the sub-agent target, should fall back to shell-exec without writing a hook', async () => {
    // given: a trae adapter declaring ide-native and a temp project root
    // when: dispatchIdeCompact runs for target sub-agent
    // then: the response is the deprecated shell-exec fallback and no settings file is written
    const adapter = traeAdapter(compactProfile('ide-native'), true);
    _setAdapterForTesting('trae', adapter);
    const root = makeRoot();
    const result = await dispatchIdeCompact({
      projectRoot: root,
      sessionId: 'sid',
      env: { TRAE_CLI: '1' },
      target: 'sub-agent'
    });

    expect(result.ok).toBe(true);
    expect(result.pathway).toBe('shell-exec');
    expect(result.message).toContain('shell-exec fallback is deprecated');
    expect(result.message).toContain("command 'trae --compact'");
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("sub-agent shell-exec fallback is deprecated on adapter 'trae'")
    );
    expect(existsSync(join(root, '.trae', 'settings.local.json'))).toBe(false);
  });
});

describe('integration — ide-native hook install and repair', () => {
  it('when an ide-native main dispatch runs twice, should install then report already-installed', async () => {
    // given: an ide-native adapter with a local settings file and a temp project root
    // when: dispatchIdeCompact runs twice for target main
    // then: the first installs the hook and reports installed, the second reports already-installed
    _setAdapterForTesting('trae', traeAdapter(compactProfile('ide-native'), true));
    const root = makeRoot();
    const first = await dispatchIdeCompact({
      projectRoot: root,
      sessionId: 'sid',
      env: { TRAE_CLI: '1' },
      target: 'main'
    });
    const second = await dispatchIdeCompact({
      projectRoot: root,
      sessionId: 'sid',
      env: { TRAE_CLI: '1' },
      target: 'main'
    });

    const settingsPath = join(root, '.trae', 'settings.local.json');
    expect(first.ok).toBe(true);
    expect(first.ide).toBe('trae');
    expect(first.pathway).toBe('ide-native');
    expect(first.message).toContain('Auto-compact PreToolUse hook installed at');
    expect(first.message).toContain(settingsPath);
    expect(first.message).toContain('TRAE_CONTEXT_USAGE_PERCENT');
    expect(second.message).toContain('Auto-compact PreToolUse hook already installed at');
    expect(readFileSync(settingsPath, 'utf8')).toContain('peaks code auto-compact --project .');
  });

  it('when the installed hook entry is stale, should repair it and report updated', async () => {
    // given: a pre-existing settings file whose Bash|Task hook carries a stale command
    // when: dispatchIdeCompact dispatches an ide-native main compact
    // then: the stale entry is rewritten and the result reports REPAIRED
    _setAdapterForTesting('trae', traeAdapter(compactProfile('ide-native'), true));
    const root = makeRoot();
    mkdirSync(join(root, '.trae'), { recursive: true });
    const settingsPath = join(root, '.trae', 'settings.local.json');
    writeFileSync(
      settingsPath,
      JSON.stringify({
        hooks: {
          PreToolUse: [
            {
              matcher: 'Bash|Task',
              hooks: [{ type: 'command', command: 'stale-old-command' }]
            }
          ]
        }
      }),
      'utf8'
    );

    const result = await dispatchIdeCompact({
      projectRoot: root,
      sessionId: 'sid',
      env: { TRAE_CLI: '1' },
      target: 'main'
    });

    const written = readFileSync(settingsPath, 'utf8');
    expect(result.message).toContain('Auto-compact PreToolUse hook REPAIRED at');
    expect(result.message).toContain(settingsPath);
    expect(written).toContain('peaks code auto-compact --project .');
    expect(written).not.toContain('stale-old-command');
  });

  it('when the adapter declares no local settings filename, should fall back to the installer default path', async () => {
    // given: an ide-native adapter without localSettingsFileName
    // when: dispatchIdeCompact dispatches target main
    // then: the hook lands at the default .claude/settings.local.json path
    _setAdapterForTesting('trae', traeAdapter(compactProfile('ide-native'), false));
    const root = makeRoot();
    const result = await dispatchIdeCompact({
      projectRoot: root,
      sessionId: 'sid',
      env: { TRAE_CLI: '1' },
      target: 'main'
    });

    const defaultPath = join(root, '.claude', 'settings.local.json');
    expect(result.ok).toBe(true);
    expect(result.message).toContain(defaultPath);
    expect(existsSync(defaultPath)).toBe(true);
  });
});

describe('render — passive pathway outcomes', () => {
  it('when the adapter declares llm-self-compress, should return ok true with the llm pathway', async () => {
    // given: an adapter whose compact pathway is llm-self-compress
    // when: dispatchIdeCompact runs
    // then: the result echoes ok true and the llm-self-compress pathway
    _setAdapterForTesting('trae', traeAdapter(compactProfile('llm-self-compress')));
    const result = await dispatchIdeCompact({
      projectRoot: makeRoot(),
      sessionId: 'sid',
      env: { TRAE_CLI: '1' }
    });

    expect(result).toEqual({
      ok: true,
      ide: 'trae',
      pathway: 'llm-self-compress',
      message: "Adapter 'trae' uses LLM-self-compress; LLM will summarize on next turn."
    });
  });

  it('when the adapter explicitly opts out, should return ok false noop with the opt-out message', async () => {
    // given: an adapter whose compact pathway is noop
    // when: dispatchIdeCompact runs
    // then: the result is ok false on the noop pathway naming the explicit opt-out
    _setAdapterForTesting('trae', traeAdapter(compactProfile('noop')));
    const result = await dispatchIdeCompact({
      projectRoot: makeRoot(),
      sessionId: 'sid',
      env: { TRAE_CLI: '1' }
    });

    expect(result).toEqual({
      ok: false,
      ide: 'trae',
      pathway: 'noop',
      message: "Adapter 'trae' explicitly opted out of auto-compact."
    });
  });

  it('when the compact pathway is an unknown value, should fall through to noop and name it', async () => {
    // given: an adapter carrying a future compactPathway value
    // when: dispatchIdeCompact runs
    // then: the default branch returns ok false noop naming the unknown pathway
    _setAdapterForTesting('trae', traeAdapter(compactProfile('quantum-compact')));
    const result = await dispatchIdeCompact({
      projectRoot: makeRoot(),
      sessionId: 'sid',
      env: { TRAE_CLI: '1' }
    });

    expect(result).toEqual({
      ok: false,
      ide: 'trae',
      pathway: 'noop',
      message: "Unknown compact pathway 'quantum-compact' for adapter 'trae'."
    });
  });

  it('when the adapter has no compact profile, should refuse with the no-profile message', async () => {
    // given: the default trae adapter, which declares no compact profile
    // when: dispatchIdeCompact runs
    // then: the result is ok false noop explaining no profile is registered
    const result = await dispatchIdeCompact({
      projectRoot: makeRoot(),
      sessionId: 'sid',
      env: { TRAE_CLI: '1' }
    });

    expect(result).toEqual({
      ok: false,
      ide: 'trae',
      pathway: 'noop',
      message: "IDE 'trae' has no registered compact profile; cannot dispatch."
    });
  });
});

describe('behavior — environment detection and defaults', () => {
  it('when no env is provided, should read process.env and default target to main', async () => {
    // given: IDE marker variables removed from process.env and no env on the input
    // when: dispatchIdeCompact runs without env or target
    // then: unknown detection falls back to claude-code and installs its hook for the main target
    const keys = ['CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_SESSION_ID', 'TRAE_CLI', 'OPENCODE'];
    const previous = new Map<string, string | undefined>();
    for (const key of keys) {
      previous.set(key, process.env[key]);
      delete process.env[key];
    }
    try {
      const root = makeRoot();
      const result = await dispatchIdeCompact({ projectRoot: root, sessionId: 'sid' });

      expect(result.ok).toBe(true);
      expect(result.ide).toBe('claude-code');
      expect(result.pathway).toBe('ide-native');
      expect(existsSync(join(root, '.claude', 'settings.local.json'))).toBe(true);
    } finally {
      for (const key of keys) {
        const value = previous.get(key);
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});
