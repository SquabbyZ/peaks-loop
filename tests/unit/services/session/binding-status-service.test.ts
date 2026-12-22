// tests/unit/services/session/binding-status-service.test.ts
//
// Read-only binding status: outer-session resolution, source selection
// (canonical / legacy / none), stale detection, table and JSON rendering and
// instance-shape duck typing. Filesystem fixtures live under os.tmpdir().
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  formatJson,
  formatTable,
  isInstanceRecord,
  loadBindingStatus,
  readOuterSessionId,
  resolveOuterSessionId,
  type BindingStatusView
} from '../../../../src/services/session/binding-status-service.js';
import { writeBinding } from '../../../../src/services/session/binding-store.js';
import type {
  Binding,
  InstanceRecord
} from '../../../../src/services/session/binding-store-schema.js';
import { setSessionMeta } from '../../../../src/services/session/session-manager.js';

declareDimensions('tests/unit/services/session/binding-status-service.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const ISO = '2026-01-01T00:00:00.000Z';
const ENV_KEYS = ['PEAKS_OUTER_SESSION_ID', 'CLAUDE_CODE_SESSION_ID'] as const;
const roots: string[] = [];
let savedEnv: Record<string, string | undefined> = {};

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-binding-status-'));
  roots.push(root);
  return root;
}

function makeInstance(overrides: Partial<InstanceRecord> = {}): InstanceRecord {
  return {
    startedAt: ISO,
    roles: ['rd'],
    callerId: 'outer-1#100',
    lastHeartbeat: ISO,
    ...overrides
  };
}

function makeBinding(
  instances: Record<string, InstanceRecord>,
  overrides: Partial<Binding> = {}
): Binding {
  return {
    ownerHint: 'outer-1#100',
    pid: 4242,
    lastHeartbeat: ISO,
    scope: '/tmp/project',
    instances,
    ...overrides
  };
}

function writeCanonicalRaw(root: string, body: string): void {
  const path = join(defaultStateRoot(root), 'session.json');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, 'utf8');
}

function writeLegacyBinding(root: string, binding: Binding): void {
  const path = join(root, '.peaks', '.session.json');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(binding, null, 2), 'utf8');
}

beforeEach(() => {
  savedEnv = {};
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — outer session id resolution', () => {
  it('when env signals are present, should prefer PEAKS_OUTER_SESSION_ID over CLAUDE_CODE_SESSION_ID', () => {
    // given: both outer-session env vars set to different values
    // when: readOuterSessionId runs
    // then: the peaks-specific variable wins
    process.env.PEAKS_OUTER_SESSION_ID = 'peaks-outer';
    process.env.CLAUDE_CODE_SESSION_ID = 'claude-outer';

    expect(readOuterSessionId()).toBe('peaks-outer');
  });

  it('when PEAKS_OUTER_SESSION_ID is empty, should fall back to CLAUDE_CODE_SESSION_ID', () => {
    // given: an empty peaks variable and a non-empty Claude session id
    // when: readOuterSessionId runs
    // then: the Claude session id is returned
    process.env.PEAKS_OUTER_SESSION_ID = '';
    process.env.CLAUDE_CODE_SESSION_ID = 'claude-fallback';

    expect(readOuterSessionId()).toBe('claude-fallback');
  });

  it('when both env signals are absent or empty, should return unknown', () => {
    // given: no outer-session env vars in the process environment
    // when: readOuterSessionId runs
    // then: it reports the unknown sentinel
    expect(readOuterSessionId()).toBe('unknown');

    process.env.CLAUDE_CODE_SESSION_ID = '';
    expect(readOuterSessionId()).toBe('unknown');
  });

  it('when resolveOuterSessionId has an env signal, should return it without consulting session metadata', () => {
    // given: a project root with recorded metadata and an env override
    // when: resolveOuterSessionId runs with the injected env
    // then: the injected env value wins
    const root = tempRoot();
    setSessionMeta(root, 'sess-env', { outerSessionId: 'recorded-outer' });

    expect(resolveOuterSessionId(root, 'sess-env', { PEAKS_OUTER_SESSION_ID: 'env-outer' })).toBe(
      'env-outer'
    );
  });

  it('when env signals are absent, should resolve the recorded non-empty outerSessionId', () => {
    // given: a session with recorded outerSessionId metadata and an empty env
    // when: resolveOuterSessionId runs
    // then: the recorded string is returned
    const root = tempRoot();
    setSessionMeta(root, 'sess-recorded', { outerSessionId: 'recorded-outer' });

    expect(resolveOuterSessionId(root, 'sess-recorded', {})).toBe('recorded-outer');
    expect(
      resolveOuterSessionId(root, 'sess-recorded', {
        PEAKS_OUTER_SESSION_ID: '',
        CLAUDE_CODE_SESSION_ID: ''
      })
    ).toBe('recorded-outer');
  });

  it('when recorded metadata is missing, empty or the session does not exist, should return undefined', () => {
    // given: a session with an empty outerSessionId and a non-existent session id
    // when: resolveOuterSessionId runs for each
    // then: both yield undefined so the caller can use its conservative fallback
    const root = tempRoot();
    setSessionMeta(root, 'sess-empty-outer', { outerSessionId: '' });

    expect(resolveOuterSessionId(root, 'sess-empty-outer', {})).toBeUndefined();
    expect(resolveOuterSessionId(root, 'missing-session', {})).toBeUndefined();
  });

  it('when an injected env has a non-string peaks signal, should fall through to the Claude signal', () => {
    // given: a malformed non-string peaks signal and a valid Claude signal
    // when: resolveOuterSessionId runs with the injected env
    // then: the non-string value is ignored and the Claude signal is used
    const root = tempRoot();
    const env = {
      PEAKS_OUTER_SESSION_ID: 123 as unknown as string,
      CLAUDE_CODE_SESSION_ID: 'claude-valid'
    } as NodeJS.ProcessEnv;

    expect(resolveOuterSessionId(root, 'missing', env)).toBe('claude-valid');
  });
});

describe('integration — loadBindingStatus source and stale detection', () => {
  it('when no binding or session file exists, should report source none, null binding and not stale', () => {
    // given: an empty project root and PEAKS_OUTER_SESSION_ID set
    // when: loadBindingStatus runs
    // then: the view reports none/null/not-stale and echoes the outer session id
    process.env.PEAKS_OUTER_SESSION_ID = 'outer-1';
    const root = tempRoot();

    expect(loadBindingStatus(root)).toEqual({
      binding: null,
      source: 'none',
      projectRoot: root,
      stale: false,
      outerSessionId: 'outer-1'
    });
  });

  it('when only a legacy binding file exists, should report source legacy and evaluate staleness', () => {
    // given: a legacy .peaks/.session.json binding whose caller matches the outer session
    // when: loadBindingStatus runs
    // then: source is legacy and the matching caller keeps stale false
    process.env.PEAKS_OUTER_SESSION_ID = 'legacy-outer';
    const root = tempRoot();
    const binding = makeBinding({
      s1: makeInstance({ callerId: 'legacy-outer#77' })
    });
    writeLegacyBinding(root, binding);

    const view = loadBindingStatus(root);

    expect(view.source).toBe('legacy');
    expect(view.binding).toEqual(binding);
    expect(view.stale).toBe(false);
    expect(view.outerSessionId).toBe('legacy-outer');
  });

  it('when both canonical and legacy files exist, should prefer canonical and detect a stale caller', () => {
    // given: a canonical binding for another session and a legacy binding for the current one
    // when: loadBindingStatus runs
    // then: canonical wins and the canonical caller mismatches the outer session
    process.env.PEAKS_OUTER_SESSION_ID = 'current';
    const root = tempRoot();
    writeBinding(
      root,
      makeBinding({
        s1: makeInstance({ callerId: 'someone-else#1' }),
        s2: makeInstance({ callerId: 'another#2' })
      })
    );
    writeLegacyBinding(root, makeBinding({ s9: makeInstance({ callerId: 'current#99' }) }));

    const view = loadBindingStatus(root);

    expect(view.source).toBe('canonical');
    expect(view.stale).toBe(true);
    expect(Object.keys(view.binding?.instances ?? {})).toEqual(['s1', 's2']);
  });

  it('when any canonical instance caller matches the outer session, should report stale false', () => {
    // given: a canonical binding with one non-matching and one matching caller
    // when: loadBindingStatus runs
    // then: the single matching instance clears the stale flag
    process.env.PEAKS_OUTER_SESSION_ID = 'outer-match';
    const root = tempRoot();
    writeBinding(
      root,
      makeBinding({
        s1: makeInstance({ callerId: 'other#1' }),
        s2: makeInstance({ callerId: 'outer-match#2' })
      })
    );

    const view = loadBindingStatus(root);

    expect(view.source).toBe('canonical');
    expect(view.stale).toBe(false);
  });

  it('when the canonical file is malformed, should report source canonical with a null binding and not stale', () => {
    // given: broken JSON at the canonical session.json path
    // when: loadBindingStatus runs
    // then: the binding reads as null, the source stays canonical and stale is false
    const root = tempRoot();
    writeCanonicalRaw(root, '{broken-json');

    const view = loadBindingStatus(root);

    expect(view.binding).toBeNull();
    expect(view.source).toBe('canonical');
    expect(view.stale).toBe(false);
    expect(view.outerSessionId).toBe('unknown');
  });
});

describe('render — table and JSON views', () => {
  it('when the binding is null or has no instances, should render the empty table string', () => {
    // given: a null-binding view and an empty-instances view
    // when: formatTable runs for each
    // then: both return the empty string with no header row
    const base: BindingStatusView = {
      binding: null,
      source: 'none',
      projectRoot: '/tmp/p',
      stale: false,
      outerSessionId: 'unknown'
    };

    expect(formatTable(base)).toBe('');
    expect(formatTable({ ...base, binding: makeBinding({}) })).toBe('');
  });

  it('when a binding has instances, should render a padded table with header, separator and rows', () => {
    // given: a binding with one instance carrying multiple roles
    // when: formatTable runs
    // then: columns are padded to the widest cell and joined with two spaces
    const heartbeat = '2026-01-01T00:00:00.000Z';
    const view: BindingStatusView = {
      binding: makeBinding(
        {
          s1: makeInstance({
            callerId: 'caller',
            roles: ['rd', 'qa'],
            lastHeartbeat: heartbeat
          })
        },
        { pid: 1234 }
      ),
      source: 'canonical',
      projectRoot: '/tmp/p',
      stale: false,
      outerSessionId: 'outer-1'
    };

    const lines = formatTable(view).split('\n');

    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(
      `sid  callerId  pid   roles  ${'lastHeartbeat'.padEnd(heartbeat.length)}`
    );
    expect(lines[1]).toBe(`---  --------  ----  -----  ${'-'.repeat(heartbeat.length)}`);
    expect(lines[2]).toBe(`s1   caller    1234  rd,qa  ${heartbeat}`);
  });

  it('when multiple instances have varied widths and an empty role list, should size columns over all rows and keep order', () => {
    // given: two instances where the second has a longer sid and no roles
    // when: formatTable runs
    // then: the first column widens to the longer sid and the empty roles cell is blank
    const view: BindingStatusView = {
      binding: makeBinding(
        {
          short: makeInstance({
            callerId: 'c1',
            roles: ['sc'],
            lastHeartbeat: '2026-01-01T00:00:00.000Z'
          }),
          'very-long-sid': makeInstance({
            callerId: 'caller-2',
            roles: [],
            lastHeartbeat: '2026-02-02T00:00:00.000Z'
          })
        },
        { pid: 9 }
      ),
      source: 'canonical',
      projectRoot: '/tmp/p',
      stale: false,
      outerSessionId: 'x'
    };

    const lines = formatTable(view).split('\n');

    expect(lines).toHaveLength(4);
    expect(lines[0]!.startsWith('sid            callerId')).toBe(true);
    expect(lines[2]!.startsWith('short          c1')).toBe(true);
    expect(lines[3]!.startsWith('very-long-sid  caller-2')).toBe(true);
    expect(lines[3]!.includes('     2026-02-02T00:00:00.000Z')).toBe(true);
  });

  it('when formatJson receives null and non-null bindings, should return the five-field envelope', () => {
    // given: a null-binding view and a bound view
    // when: formatJson runs for each
    // then: both carry source, projectRoot, stale, outerSessionId and the binding
    const nullView: BindingStatusView = {
      binding: null,
      source: 'none',
      projectRoot: '/tmp/p',
      stale: false,
      outerSessionId: 'unknown'
    };
    const binding = makeBinding({ s1: makeInstance() });
    const boundView: BindingStatusView = { ...nullView, binding, source: 'canonical', stale: true };

    expect(formatJson(nullView)).toEqual({
      binding: null,
      source: 'none',
      projectRoot: '/tmp/p',
      stale: false,
      outerSessionId: 'unknown'
    });
    expect(formatJson(boundView)).toEqual({
      binding,
      source: 'canonical',
      projectRoot: '/tmp/p',
      stale: true,
      outerSessionId: 'unknown'
    });
  });
});

describe('behavior — instance record duck typing', () => {
  it('when isInstanceRecord receives a complete record, should accept it', () => {
    // given: a complete instance record with extra optional-looking fields
    // when: isInstanceRecord runs
    // then: it returns true
    expect(isInstanceRecord(makeInstance())).toBe(true);
    expect(isInstanceRecord({ ...makeInstance(), extra: 'ignored' })).toBe(true);
  });

  it('when isInstanceRecord receives non-objects or records missing fields, should reject them', () => {
    // given: null, primitives, arrays and records missing each required field
    // when: isInstanceRecord runs for each
    // then: each returns false
    const base = makeInstance();
    const invalid: unknown[] = [
      null,
      'record',
      42,
      [],
      { ...base, startedAt: 1 },
      { ...base, roles: 'rd' },
      { ...base, callerId: 1 },
      { ...base, lastHeartbeat: null }
    ];

    for (const value of invalid) expect(isInstanceRecord(value)).toBe(false);
  });
});
