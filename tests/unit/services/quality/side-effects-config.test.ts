// tests/unit/services/quality/side-effects-config.test.ts
//
// MVU 6/11: the project `sideEffects` config. A valid probe set parses with
// documented defaults; a duplicate name, a URL literal, a non-read-only method,
// an out-of-range timeout, an empty expectation or an invalid JSON path is a
// refusal. A shell or a write verb is NOT refused here — the probe layer refuses
// it before any spawn, so the config keeps the declared shape it was given.
//
// Dimensions covered:
//   - behavior:    valid shapes, defaults, each invalid shape throws
//   - render:      the parsed probe/config object shape
//   - integration: the real .peaks/quality/config.json read path

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { loadQualityConfig } from '~/src/services/quality/quality-config.js';
import { parseSideEffects } from '~/src/services/quality/quality-side-effects-config.js';

declareDimensions(
  'tests/unit/services/quality/side-effects-config.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'no user-facing text here; the CLI test asserts messages' }]
);

const ws = withTmpWorkspacePerTest('peaks-side-effects-config-');

function root(): string {
  return ws().path;
}

function write(rootDir: string, rel: string, content: string): void {
  const file = join(rootDir, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function config(sideEffects: unknown): ReturnType<typeof loadQualityConfig> {
  write(root(), '.peaks/quality/config.json', `${JSON.stringify({ sideEffects }, null, 2)}\n`);
  return loadQualityConfig(root());
}

describe('(behavior) the sideEffects config keeps its contract', () => {
  it('when the block is absent, should default to no probes', () => {
    // given: a config with no sideEffects block
    // when: the quality config loads
    // then: the probe list is empty
    expect(loadQualityConfig(root()).sideEffects.probes).toEqual([]);
  });

  it('when an http probe omits method and timeout, should apply GET and 30000ms', () => {
    // given: a minimal http probe
    // when: the config parses
    // then: the method is GET and the timeout is the documented default
    const parsed = parseSideEffects({
      probes: [{ kind: 'http', name: 'order', urlEnv: 'ORDER_URL', expect: { status: 200 } }]
    });
    expect(parsed.probes[0]).toMatchObject({ method: 'GET', timeoutMs: 30000 });
  });

  it('when names repeat, should refuse the duplicate', () => {
    // given: two probes with the same name
    // when: the config parses
    // then: it refuses rather than silently keeping one
    expect(() =>
      parseSideEffects({
        probes: [
          { kind: 'http', name: 'dup', urlEnv: 'A_URL', expect: { status: 200 } },
          { kind: 'http', name: 'dup', urlEnv: 'B_URL', expect: { status: 200 } }
        ]
      })
    ).toThrowError(/duplicate name/);
  });

  it('when a probe name is too long, should refuse it', () => {
    // given: a name longer than the 128-character cap
    // when: the config parses
    // then: it is refused
    expect(() =>
      parseSideEffects({
        probes: [{ kind: 'http', name: 'a'.repeat(129), urlEnv: 'A_URL', expect: { status: 200 } }]
      })
    ).toThrowError(/at most 128/);
  });

  it('when urlEnv carries a URL literal or a secret, should refuse the name', () => {
    // given: a URL value instead of an env-var name
    // when: the config parses
    // then: it refuses, because a credential must never live in config
    expect(() =>
      parseSideEffects({
        probes: [
          { kind: 'http', name: 'a', urlEnv: 'https://example.test', expect: { status: 200 } }
        ]
      })
    ).toThrowError(/environment variable name/);
  });

  it('when the http method is not GET or HEAD, should refuse it', () => {
    // given: a POST probe
    // when: the config parses
    // then: it refuses because the check must never write
    expect(() =>
      parseSideEffects({
        probes: [
          { kind: 'http', name: 'a', urlEnv: 'A_URL', method: 'POST', expect: { status: 200 } }
        ]
      })
    ).toThrowError(/GET or HEAD/);
  });

  it('when a timeout is out of range, should refuse it', () => {
    // given: zero, fractional and oversized timeouts
    // when: the config parses
    // then: each one is refused
    for (const timeoutMs of [0, 1.5, 120001]) {
      expect(() =>
        parseSideEffects({
          probes: [{ kind: 'http', name: 'a', urlEnv: 'A_URL', timeoutMs, expect: { status: 200 } }]
        })
      ).toThrowError(/timeoutMs/);
    }
  });

  it('when an expectation is empty, should refuse it', () => {
    // given: an http probe with no expectation and a command probe with none
    // when: the config parses
    // then: a probe that cannot be judged is refused
    expect(() =>
      parseSideEffects({ probes: [{ kind: 'http', name: 'a', urlEnv: 'A_URL', expect: {} }] })
    ).toThrowError(/status, jsonPath/);
    expect(() =>
      parseSideEffects({
        probes: [{ kind: 'command', name: 'b', command: ['redis-cli', 'GET', 'k'], expect: {} }]
      })
    ).toThrowError(/exitCode, stdoutJsonPath, stdoutContains/);
  });

  it('when a JSON path is invalid, should refuse it', () => {
    // given: a malformed path and a bare root path
    // when: the config parses
    // then: both are refused before any probe can run, because `$` is the whole body
    expect(() =>
      parseSideEffects({
        probes: [
          {
            kind: 'http',
            name: 'a',
            urlEnv: 'A_URL',
            expect: { jsonPath: { path: 'items[', equals: 'x' } }
          }
        ]
      })
    ).toThrowError(/JSON path/);
    expect(() =>
      parseSideEffects({
        probes: [
          {
            kind: 'http',
            name: 'b',
            urlEnv: 'A_URL',
            expect: { jsonPath: { path: '$', equals: 'x' } }
          }
        ]
      })
    ).toThrowError(/JSON path/);
  });

  it('when a command is not a non-empty argument array, should refuse it', () => {
    // given: a shell string and an empty array
    // when: the config parses
    // then: both are refused
    expect(() =>
      parseSideEffects({
        probes: [
          { kind: 'command', name: 'a', command: 'redis-cli GET k', expect: { exitCode: 0 } }
        ]
      })
    ).toThrowError(/argument array/);
    expect(() =>
      parseSideEffects({
        probes: [{ kind: 'command', name: 'b', command: [], expect: { exitCode: 0 } }]
      })
    ).toThrowError(/argument array/);
  });

  it('when the kind is unknown, should refuse it', () => {
    // given: a probe with an unknown kind
    // when: the config parses
    // then: it names the two supported kinds
    expect(() =>
      parseSideEffects({ probes: [{ kind: 'grpc', name: 'a', expect: { status: 200 } }] })
    ).toThrowError(/http or command/);
  });
});

describe('(render) the parsed sideEffects config has the expected shape', () => {
  it('when a full command probe is given, should carry every field', () => {
    // given: a full command probe
    // when: the config parses
    // then: its declared array and expectations are preserved
    const parsed = parseSideEffects({
      probes: [
        {
          kind: 'command',
          name: 'order-row',
          command: ['psql', '-t', '-A', '-c', 'SELECT count(*) FROM orders'],
          timeoutMs: 5000,
          expect: {
            exitCode: 0,
            stdoutJsonPath: { path: 'rows[0].id', equals: 7 },
            stdoutContains: 'ok'
          }
        }
      ]
    });
    expect(parsed.probes[0]).toEqual({
      kind: 'command',
      name: 'order-row',
      command: ['psql', '-t', '-A', '-c', 'SELECT count(*) FROM orders'],
      timeoutMs: 5000,
      expect: {
        exitCode: 0,
        stdoutJsonPath: { path: 'rows[0].id', equals: '7' },
        stdoutContains: 'ok'
      }
    });
  });
});

describe('(integration) the real config file reaches the sideEffects parser', () => {
  it('when .peaks/quality/config.json carries a sideEffects block, should parse it', () => {
    // given: a real config file on disk
    // when: loadQualityConfig reads it
    // then: the declared probe name and env var are the ones written
    const parsed = config({
      probes: [{ kind: 'http', name: 'queue-depth', urlEnv: 'QUEUE_URL', expect: { status: 200 } }]
    });
    expect(parsed.sideEffects.probes[0]?.name).toBe('queue-depth');
    expect(parsed.sideEffects.probes[0]).toMatchObject({ urlEnv: 'QUEUE_URL', kind: 'http' });
  });
});
