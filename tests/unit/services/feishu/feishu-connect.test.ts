// tests/unit/services/feishu/feishu-connect.test.ts
//
// The connect state machine with an injected resolver and runner: pending URL,
// already-connected, untrusted link, device-code resume, status re-check and
// the plain-text URL fallback. No real lark-cli runs.
//
// Dimensions: render and integration are omitted because the service returns a
// typed result and the child process is injected.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { LarkCliResolution } from '../../../../src/services/feishu/lark-cli-resolution.js';
import type {
  RunLarkCliFn,
  RunLarkCliInput,
  RunLarkCliResult
} from '../../../../src/services/feishu/lark-cli-run.js';
import { connectFeishu, type FeishuDeps } from '../../../../src/services/feishu/feishu-service.js';

declareDimensions(
  'tests/unit/services/feishu/feishu-connect.test.ts',
  ['behavior', 'a11y'],
  [
    { dim: 'render', reason: 'the service returns a typed result; the command renders it' },
    { dim: 'integration', reason: 'the resolver and runner are injected; no process runs' }
  ]
);

function installedResolver(): LarkCliResolution {
  return { ok: true, executablePath: '/fake/lark-cli', source: 'path' };
}

function runResult(overrides: Partial<RunLarkCliResult> = {}): RunLarkCliResult {
  return {
    ok: true,
    exitCode: 0,
    stdout: '',
    stderr: '',
    timedOut: false,
    spawnErrorCode: null,
    ...overrides
  };
}

type Keys = Record<string, RunLarkCliResult>;

function scriptedRunner(keys: Keys): { runner: RunLarkCliFn; calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    runner: async (input: RunLarkCliInput) => {
      const key = input.args.join(' ');
      calls.push(key);
      return keys[key] ?? runResult({ ok: false, exitCode: 1, stderr: `unscripted: ${key}` });
    }
  };
}

function depsFor(resolver: () => LarkCliResolution, keys: Keys): FeishuDeps {
  return { resolver, runner: scriptedRunner(keys).runner };
}

describe('Scenario: (behavior) — connect returns the authorization link', () => {
  it('when the user is not authenticated, should return the pending URL and device code', async () => {
    // given: no user identity and a successful no-wait login
    // when: connect runs
    // then: the envelope carries the Feishu URL, a pending state and the device code
    const keys = {
      'auth status --json': runResult({ stdout: '{"identity":"none"}' }),
      'auth login --recommend --no-wait --json': runResult({
        stdout: JSON.stringify({
          verification_url: 'https://open.feishu.cn/authorize?code=abc',
          device_code: 'dc-1',
          expires_in: 600
        })
      })
    };
    const result = await connectFeishu({}, depsFor(installedResolver, keys));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.state).toBe('pending');
      expect(result.data.url).toBe('https://open.feishu.cn/authorize?code=abc');
      expect(result.data.deviceCode).toBe('dc-1');
    }
  });

  it('when the user is already authenticated, should return connected without starting a login', async () => {
    // given: an authenticated status
    // when: connect runs
    // then: no login command is invoked
    const scripted = scriptedRunner({
      'auth status --json': runResult({ stdout: '{"identity":"user"}' })
    });
    const result = await connectFeishu(
      {},
      { resolver: installedResolver, runner: scripted.runner }
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.state).toBe('connected');
    expect(scripted.calls).toEqual(['auth status --json']);
  });

  it('when lark-cli returns a non-Feishu URL, should refuse it', async () => {
    // given: a login response whose link is outside the allowlist
    // when: connect runs
    // then: the URL-trust code is the result
    const keys = {
      'auth status --json': runResult({ stdout: '{"identity":"none"}' }),
      'auth login --recommend --no-wait --json': runResult({
        stdout: JSON.stringify({ verification_url: 'https://evil.example/authorize' })
      })
    };
    const result = await connectFeishu({}, depsFor(installedResolver, keys));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('FEISHU_URL_UNTRUSTED_HOST');
  });
});

describe('Scenario: (behavior) — connect requests specific scopes', () => {
  it('when --scope is given for an authenticated user, should start the device flow without short-circuiting', async () => {
    // given: an authenticated status and a no-wait login that returns a link for the extra scope
    // when: connect runs with --scope
    // then: auth status is not consulted and the pending link requests exactly that scope
    const scripted = scriptedRunner({
      'auth status --json': runResult({ stdout: '{"identity":"user"}' }),
      'auth login --scope minutes:minutes.basic:read --no-wait --json': runResult({
        stdout: JSON.stringify({
          verification_url: 'https://open.feishu.cn/authorize?code=abc',
          device_code: 'dc-2',
          expires_in: 600
        })
      })
    });
    const result = await connectFeishu(
      { scope: 'minutes:minutes.basic:read' },
      { resolver: installedResolver, runner: scripted.runner }
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.state).toBe('pending');
      expect(result.data.url).toBe('https://open.feishu.cn/authorize?code=abc');
      expect(result.data.deviceCode).toBe('dc-2');
      expect(result.data.scopes).toEqual(['minutes:minutes.basic:read']);
    }
    expect(scripted.calls).toEqual([
      'auth login --scope minutes:minutes.basic:read --no-wait --json'
    ]);
  });

  it('when multiple scopes are given, should pass them comma-joined in one --scope argument', async () => {
    // given: two comma-separated scopes
    // when: connect runs with --scope
    // then: one --scope argument carries both tokens in order and the envelope lists them
    const scripted = scriptedRunner({
      'auth status --json': runResult({ stdout: '{"identity":"user"}' }),
      'auth login --scope minutes:minutes.basic:read,vc:note:read --no-wait --json': runResult({
        stdout: JSON.stringify({ verification_url: 'https://open.feishu.cn/authorize?code=abc' })
      })
    });
    const result = await connectFeishu(
      { scope: 'minutes:minutes.basic:read,vc:note:read' },
      { resolver: installedResolver, runner: scripted.runner }
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.scopes).toEqual(['minutes:minutes.basic:read', 'vc:note:read']);
    }
    expect(scripted.calls).toEqual([
      'auth login --scope minutes:minutes.basic:read,vc:note:read --no-wait --json'
    ]);
  });

  it('when the scope value is empty or malformed, should reject it without running lark-cli', async () => {
    // given: empty, whitespace, metacharacter, newline, shell and empty-token values
    // when: connect runs with each --scope value
    // then: every case fails with FEISHU_SCOPE_INVALID and the runner is untouched
    const invalidScopes = [
      '',
      '   ',
      'minutes:minutes.basic:read,',
      'minutes:minutes.basic:read vc:note:read',
      'minutes:minutes.basic:read;rm -rf /',
      'minutes:minutes.basic:read\n--scope x',
      'nocolon',
      'minutes:minutes.basic:read,$(whoami)'
    ];
    for (const scope of invalidScopes) {
      const scripted = scriptedRunner({});
      const result = await connectFeishu(
        { scope },
        { resolver: installedResolver, runner: scripted.runner }
      );
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe('FEISHU_SCOPE_INVALID');
      expect(scripted.calls).toEqual([]);
    }
  });

  it('when connect returns a link, should instruct a clickable hyperlink without QR wording', async () => {
    // given: a no-wait login for a requested scope
    // when: connect runs with --scope
    // then: the instruction asks for a clickable hyperlink and never mentions a QR image
    const keys = {
      'auth login --scope vc:note:read --no-wait --json': runResult({
        stdout: JSON.stringify({
          verification_url: 'https://open.feishu.cn/authorize?code=abc',
          device_code: 'dc-3'
        })
      })
    };
    const result = await connectFeishu({ scope: 'vc:note:read' }, depsFor(installedResolver, keys));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.instruction).toContain('clickable hyperlink');
      expect(result.data.instruction).not.toMatch(/qr/i);
    }
  });
});

describe('Scenario: (a11y) — resume reports only a verified connection', () => {
  it('when the resume succeeds and auth status reports a user, should report connected', async () => {
    // given: a successful resume followed by an authenticated status
    // when: connect runs with the device code
    // then: the state is connected and no URL is returned
    const keys = {
      'auth login --device-code dc-1 --json': runResult({ stdout: '{"ok":true}' }),
      'auth status --json': runResult({ stdout: '{"identity":"user"}' })
    };
    const result = await connectFeishu({ deviceCode: 'dc-1' }, depsFor(installedResolver, keys));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.state).toBe('connected');
      expect(result.data.url).toBeNull();
    }
  });

  it('when the resume exits 0 but auth status reports no user, should not report connected', async () => {
    // given: a resume that exits 0 while the status still says no identity
    // when: connect runs with the device code
    // then: the named authentication failure is returned, not a false success
    const keys = {
      'auth login --device-code dc-1 --json': runResult({ stdout: '{"ok":true}' }),
      'auth status --json': runResult({ stdout: '{"identity":"none"}' })
    };
    const result = await connectFeishu({ deviceCode: 'dc-1' }, depsFor(installedResolver, keys));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('FEISHU_NOT_AUTHENTICATED');
      expect(result.nextActions.join(' ')).toContain('--device-code');
    }
  });

  it('when the resume exits non-zero but auth status reports a user, should report connected with a warning', async () => {
    // given: a scope warning on the resume while the user identity is valid
    // when: connect runs with the device code
    // then: the connection is reported and the warning is redacted
    const keys = {
      'auth login --device-code dc-1 --json': runResult({
        ok: false,
        exitCode: 1,
        stderr: 'missing scope task:task:write access_token=supersecret123'
      }),
      'auth status --json': runResult({ stdout: '{"identity":"user"}' })
    };
    const result = await connectFeishu({ deviceCode: 'dc-1' }, depsFor(installedResolver, keys));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.state).toBe('connected');
      expect(result.warnings.join(' ')).toContain('did not complete successfully');
      expect(result.warnings.join(' ')).not.toContain('supersecret123');
    }
  });

  it('when the resume exits non-zero and no identity is reported, should return the mapped error', async () => {
    // given: a failed resume and a status that still has no identity
    // when: connect runs with the device code
    // then: the mapped CLI error is returned
    const keys = {
      'auth login --device-code dc-1 --json': runResult({
        ok: false,
        exitCode: 1,
        stderr: JSON.stringify({
          ok: false,
          error: { type: 'authorization', subtype: 'missing_scope', message: 'missing scope' }
        })
      }),
      'auth status --json': runResult({ stdout: '{"identity":"none"}' })
    };
    const result = await connectFeishu({ deviceCode: 'dc-1' }, depsFor(installedResolver, keys));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('FEISHU_NOT_AUTHENTICATED');
  });

  it('when the status re-check fails, should return the mapped CLI error', async () => {
    // given: a successful resume followed by a failing status call
    // when: connect runs with the device code
    // then: the status failure is mapped, not collapsed to not-authenticated
    const keys = {
      'auth login --device-code dc-1 --json': runResult({ stdout: '{"ok":true}' }),
      'auth status --json': runResult({ ok: false, timedOut: true, exitCode: null })
    };
    const result = await connectFeishu({ deviceCode: 'dc-1' }, depsFor(installedResolver, keys));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('FEISHU_CLI_TIMEOUT');
  });

  it('when the login output is plain text, should extract the first https URL', async () => {
    // given: a non-JSON login line carrying the authorization link
    // when: connect runs
    // then: the fallback still yields the pending URL without a device code
    const keys = {
      'auth status --json': runResult({ stdout: '{"identity":"none"}' }),
      'auth login --recommend --no-wait --json': runResult({
        stdout: 'Open https://open.feishu.cn/authorize?code=abc to approve'
      })
    };
    const result = await connectFeishu({}, depsFor(installedResolver, keys));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.state).toBe('pending');
      expect(result.data.url).toBe('https://open.feishu.cn/authorize?code=abc');
      expect(result.data.deviceCode).toBeNull();
    }
  });
});
