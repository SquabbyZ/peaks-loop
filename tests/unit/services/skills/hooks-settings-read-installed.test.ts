// tests/unit/services/skills/hooks-settings-read-installed.test.ts
//
// Behavior and render coverage for reading actually-installed peaks-managed
// hook entries from a settings object: rejecting malformed hooks roots,
// walking every event key, filtering non-managed entries, selecting the
// matcher/sentinel pair per managed entry, per-IDE legacy sentinel sets, and
// tolerating sparse or partially malformed entry shapes.
//
// Dimensions covered: behavior, render.
// Omitted:
//   - integration: pure in-memory settings-object walk, no fs or process edge
//   - a11y: returns typed matcher/sentinel rows, no user-facing text or exit code

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { readInstalledEntriesFromSettings } from '../../../../src/services/skills/hooks-settings-read-installed.js';

declareDimensions(
  'tests/unit/services/skills/hooks-settings-read-installed.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'pure in-memory settings-object walk, no fs or process edge' },
    { dim: 'a11y', reason: 'returns typed matcher/sentinel rows, no user-facing text or exit code' }
  ]
);

function settingsWith(hooks: unknown): Record<string, unknown> {
  return { hooks };
}

function entry(matcher: unknown, ...commands: ReadonlyArray<unknown>): Record<string, unknown> {
  return {
    matcher,
    hooks: commands.map((command) => ({ type: 'command', command }))
  };
}

describe('behavior — malformed hooks roots', () => {
  it('when settings carry no usable hooks object, should return an empty list', () => {
    // given: settings with absent, null, primitive, array and empty hooks values
    // when: readInstalledEntriesFromSettings runs for each
    // then: every malformed or empty root yields no rows
    const cases: Record<string, unknown>[] = [
      {},
      { hooks: undefined },
      { hooks: null },
      { hooks: 'bad' },
      { hooks: 42 },
      { hooks: true },
      { hooks: [] },
      { hooks: {} }
    ];

    for (const settings of cases) {
      expect(readInstalledEntriesFromSettings(settings, 'claude-code')).toEqual([]);
    }
  });
});

describe('behavior — walking events and selecting installed entries', () => {
  it('when managed and non-managed entries are mixed across events, should report only valid matcher and sentinel pairs', () => {
    // given: a settings object with managed entries on PreToolUse and SessionStart plus malformed/ignored entries
    // when: readInstalledEntriesFromSettings runs for claude-code
    // then: only managed entries with non-empty string matchers are returned in event order
    const settings = settingsWith({
      PreToolUse: [
        entry('Bash', 'peaks gate enforce --json'),
        entry('Edit|Write|MultiEdit', 'peaks code-gate --project "${CLAUDE_PROJECT_DIR}"'),
        entry('', 'peaks session primer'),
        entry(123, 'peaks session primer'),
        entry('Bash', 'echo not managed'),
        { matcher: 'Bash', hooks: [] },
        { matcher: 'Bash', hooks: 'not-an-array' },
        entry('Bash', 42),
        null
      ],
      SessionStart: [
        entry('compact', 'peaks compact settle'),
        entry('Legacy', 'peaks progress start --json')
      ],
      NotAnArray: { matcher: 'Bash', hooks: [{ command: 'peaks gate enforce' }] }
    });

    const rows = readInstalledEntriesFromSettings(settings, 'claude-code');

    expect(rows).toEqual([
      { matcher: 'Bash', sentinel: 'peaks gate enforce' },
      { matcher: 'Edit|Write|MultiEdit', sentinel: 'peaks code-gate' },
      { matcher: 'compact', sentinel: 'peaks compact settle' },
      { matcher: 'Legacy', sentinel: 'peaks progress start' }
    ]);
  });

  it('when an entry has multiple handlers, should take the first handler and the first matching sentinel in sentinel order', () => {
    // given: a multi-handler managed entry plus a command containing two sentinels
    // when: readInstalledEntriesFromSettings runs for claude-code
    // then: the sentinel comes from the first handler and the earliest sentinel in the configured list wins
    const settings = settingsWith({
      PreToolUse: [
        entry('Multi', 'peaks outer-cache write', 'peaks gate enforce'),
        entry('Both', 'peaks code-gate && peaks gate enforce')
      ]
    });

    const rows = readInstalledEntriesFromSettings(settings, 'claude-code');

    expect(rows).toEqual([
      { matcher: 'Multi', sentinel: 'peaks outer-cache write' },
      { matcher: 'Both', sentinel: 'peaks gate enforce' }
    ]);
  });

  it('when the ide is trae, should use trae sentinels and ignore claude-only sentinels', () => {
    // given: trae settings with hook handle, progress start and gate enforce entries
    // when: readInstalledEntriesFromSettings runs for trae
    // then: hook handle and progress start are reported while gate enforce is ignored
    const settings = settingsWith({
      beforeToolCall: [
        entry('terminal', 'peaks hook handle --project "${TRAE_PROJECT_DIR}"'),
        entry('terminal', 'peaks gate enforce --json'),
        entry('terminal', 'peaks progress start')
      ]
    });

    const rows = readInstalledEntriesFromSettings(settings, 'trae');

    expect(rows).toEqual([
      { matcher: 'terminal', sentinel: 'peaks hook handle' },
      { matcher: 'terminal', sentinel: 'peaks progress start' }
    ]);
  });

  it('when the ide uses the base sentinel set, should recognize gate enforce and code-gate entries', () => {
    // given: cursor settings with a gate enforce entry and a hook handle entry
    // when: readInstalledEntriesFromSettings runs for cursor
    // then: the base sentinel set reports gate enforce and ignores the trae-only hook handle command
    const settings = settingsWith({
      PreToolUse: [
        entry('Bash', 'peaks gate enforce --project "${CURSOR_PROJECT_DIR}"'),
        entry('Bash', 'peaks hook handle --project "${CURSOR_PROJECT_DIR}"'),
        entry('Edit', 'peaks code-gate --project "${CURSOR_PROJECT_DIR}"')
      ]
    });

    const rows = readInstalledEntriesFromSettings(settings, 'cursor');

    expect(rows).toEqual([
      { matcher: 'Bash', sentinel: 'peaks gate enforce' },
      { matcher: 'Edit', sentinel: 'peaks code-gate' }
    ]);
  });

  it('when a managed entry has a sparse hooks array, should skip it without throwing', () => {
    // given: a settings object whose managed entry has a sparse handler array with no first handler
    // when: readInstalledEntriesFromSettings runs
    // then: the entry is skipped because no sentinel can be found
    const sparseHandlers = new Array<unknown>(1);
    const settings = settingsWith({
      PreToolUse: [{ matcher: 'Bash', hooks: sparseHandlers }]
    });

    expect(readInstalledEntriesFromSettings(settings, 'claude-code')).toEqual([]);
  });
});

describe('render — installed-entry row shape', () => {
  it('when a managed entry is reported, should expose exactly matcher and sentinel strings', () => {
    // given: a single managed SessionStart entry
    // when: readInstalledEntriesFromSettings runs
    // then: the row has exactly matcher and sentinel keys with string values
    const settings = settingsWith({
      SessionStart: [entry('startup', 'peaks session primer')]
    });

    const rows = readInstalledEntriesFromSettings(settings, 'claude-code');

    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({ matcher: 'startup', sentinel: 'peaks session primer' });
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual(['matcher', 'sentinel']);
  });
});
