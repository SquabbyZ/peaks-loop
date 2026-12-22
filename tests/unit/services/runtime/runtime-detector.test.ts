// tests/unit/services/runtime/runtime-detector.test.ts
//
// Behavior coverage for runtime vendor detection: env sentinels, home-dir
// sentinel directories, detection precedence, and the diagnostic reasons.
//
// Dimensions covered: behavior (first-match ordering + reasons), integration
// (real temp home directories inspected through node:fs), a11y (diagnostic
// reason text names the matched sentinel).
// Omitted: render (detection returns a plain result object, no rendered output).

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { detectRuntime } from '../../../../src/services/runtime/runtime-detector.js';

declareDimensions(
  'tests/unit/services/runtime/runtime-detector.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'detection returns a structured object, not rendered output' }]
);

const EMPTY_ENV: NodeJS.ProcessEnv = {};

let home: string;
let claudeHome: string;
let codexHome: string;
let copilotHome: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'peaks-runtime-plain-'));
  claudeHome = mkdtempSync(join(tmpdir(), 'peaks-runtime-claude-'));
  codexHome = mkdtempSync(join(tmpdir(), 'peaks-runtime-codex-'));
  copilotHome = mkdtempSync(join(tmpdir(), 'peaks-runtime-copilot-'));
  mkdirSync(join(claudeHome, '.claude'), { recursive: true });
  mkdirSync(join(codexHome, '.codex'), { recursive: true });
  mkdirSync(join(copilotHome, '.copilot'), { recursive: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
  rmSync(claudeHome, { recursive: true, force: true });
  rmSync(codexHome, { recursive: true, force: true });
  rmSync(copilotHome, { recursive: true, force: true });
});

describe('behavior — env sentinels and precedence', () => {
  it('when CLAUDE_CODE is 1 or true, should detect claude-code ahead of other vendors', () => {
    // given: both codex and copilot signals are present alongside CLAUDE_CODE
    // when: runtime detection runs
    // then: claude-code wins for both accepted truthy values
    for (const value of ['1', 'true']) {
      const result = detectRuntime({
        env: {
          CLAUDE_CODE: value,
          CLAUDE_CODE_ENTRYPOINT: 'cli',
          CODEX_HOME: '/tmp/codex',
          GITHUB_COPILOT: '1'
        },
        home
      });
      expect(result).toEqual({
        vendor: 'claude-code',
        reason: 'CLAUDE_CODE_ENTRYPOINT / CLAUDE_CODE / ~/.claude matched'
      });
    }
  });

  it('when CLAUDE_CODE_ENTRYPOINT is non-empty, should detect claude-code even when CLAUDE_CODE is not true', () => {
    // given: only the entrypoint env var is set to a non-empty value
    // when: runtime detection runs
    // then: claude-code is reported with its sentinel reason
    expect(
      detectRuntime({ env: { CLAUDE_CODE: '0', CLAUDE_CODE_ENTRYPOINT: 'claude' }, home })
    ).toEqual({
      vendor: 'claude-code',
      reason: 'CLAUDE_CODE_ENTRYPOINT / CLAUDE_CODE / ~/.claude matched'
    });
  });

  it('when CLAUDE_CODE values are not truthy and entrypoint is empty, should not detect claude-code from env', () => {
    // given: CLAUDE_CODE values other than 1/true and an empty entrypoint
    // when: runtime detection runs in an empty home
    // then: the result falls through to unknown
    for (const value of ['0', 'false', 'yes', '']) {
      const result = detectRuntime({
        env: { CLAUDE_CODE: value, CLAUDE_CODE_ENTRYPOINT: '' },
        home
      });
      expect(result).toEqual({ vendor: 'unknown', reason: 'no vendor sentinel detected' });
    }
  });

  it('when CODEX_HOME is non-empty, should detect codex after claude-code misses', () => {
    // given: only CODEX_HOME is set to a non-empty path
    // when: runtime detection runs
    // then: codex is reported
    expect(detectRuntime({ env: { CODEX_HOME: '/custom/codex' }, home })).toEqual({
      vendor: 'codex',
      reason: 'CODEX_HOME / ~/.codex matched'
    });
  });

  it('when CODEX_HOME is empty, should ignore it and continue detection', () => {
    // given: an empty CODEX_HOME plus a GITHUB_COPILOT sentinel
    // when: runtime detection runs
    // then: detection falls through to copilot
    expect(detectRuntime({ env: { CODEX_HOME: '', GITHUB_COPILOT: '1' }, home })).toEqual({
      vendor: 'copilot',
      reason: 'GITHUB_COPILOT / ~/.copilot matched'
    });
  });

  it('when GITHUB_COPILOT is 1 or true, should detect copilot', () => {
    // given: GITHUB_COPILOT set to each accepted truthy value
    // when: runtime detection runs
    // then: copilot is reported
    for (const value of ['1', 'true']) {
      expect(detectRuntime({ env: { GITHUB_COPILOT: value }, home })).toEqual({
        vendor: 'copilot',
        reason: 'GITHUB_COPILOT / ~/.copilot matched'
      });
    }
  });

  it('when GITHUB_COPILOT is neither 1 nor true and no home sentinel exists, should return unknown', () => {
    // given: a non-truthy GITHUB_COPILOT value and empty home directory
    // when: runtime detection runs
    // then: unknown is reported with the no-sentinel reason
    for (const value of ['0', 'false', 'yes', '']) {
      expect(detectRuntime({ env: { GITHUB_COPILOT: value }, home })).toEqual({
        vendor: 'unknown',
        reason: 'no vendor sentinel detected'
      });
    }
  });

  it('when multiple vendors are detected, should honour claude-code then codex then copilot order', () => {
    // given: codex and copilot env signals, then only a copilot env signal
    // when: runtime detection runs
    // then: the earlier vendor in the fixed order wins
    expect(detectRuntime({ env: { CODEX_HOME: '/codex', GITHUB_COPILOT: '1' }, home })).toEqual({
      vendor: 'codex',
      reason: 'CODEX_HOME / ~/.codex matched'
    });
    expect(detectRuntime({ env: { GITHUB_COPILOT: '1' }, home }).vendor).toBe('copilot');
  });
});

describe('integration — home-dir sentinel directories', () => {
  it('when the home directory contains .claude, should detect claude-code without env sentinels', () => {
    // given: a temp home with a .claude directory and empty env
    // when: runtime detection runs
    // then: claude-code is detected from the filesystem sentinel
    expect(detectRuntime({ env: EMPTY_ENV, home: claudeHome })).toEqual({
      vendor: 'claude-code',
      reason: 'CLAUDE_CODE_ENTRYPOINT / CLAUDE_CODE / ~/.claude matched'
    });
  });

  it('when the home directory contains only .codex, should detect codex', () => {
    // given: a temp home with a .codex directory and empty env
    // when: runtime detection runs
    // then: codex is detected from the filesystem sentinel
    expect(detectRuntime({ env: EMPTY_ENV, home: codexHome })).toEqual({
      vendor: 'codex',
      reason: 'CODEX_HOME / ~/.codex matched'
    });
  });

  it('when the home directory contains only .copilot, should detect copilot', () => {
    // given: a temp home with a .copilot directory and empty env
    // when: runtime detection runs
    // then: copilot is detected from the filesystem sentinel
    expect(detectRuntime({ env: EMPTY_ENV, home: copilotHome })).toEqual({
      vendor: 'copilot',
      reason: 'GITHUB_COPILOT / ~/.copilot matched'
    });
  });

  it('when the home path is empty and env is empty, should skip filesystem checks and return unknown', () => {
    // given: an explicitly empty home string and no vendor env vars
    // when: runtime detection runs
    // then: no sentinel lookup occurs and unknown is returned
    expect(detectRuntime({ env: EMPTY_ENV, home: '' })).toEqual({
      vendor: 'unknown',
      reason: 'no vendor sentinel detected'
    });
  });

  it('when opts.env and opts.home are omitted, should fall back to process env and process env home', () => {
    // given: process env carrying a CLAUDE_CODE sentinel and a CODEX_HOME sentinel
    // when: runtime detection runs with no options
    // then: process env drives the result
    vi.stubEnv('CLAUDE_CODE', '1');
    vi.stubEnv('CODEX_HOME', '');
    expect(detectRuntime()).toEqual({
      vendor: 'claude-code',
      reason: 'CLAUDE_CODE_ENTRYPOINT / CLAUDE_CODE / ~/.claude matched'
    });

    // given: CLAUDE_CODE cleared, a temp HOME without .claude, and CODEX_HOME in process env
    // when: runtime detection runs with no options
    // then: codex is detected from process env
    vi.stubEnv('CLAUDE_CODE', '');
    vi.stubEnv('CLAUDE_CODE_ENTRYPOINT', '');
    vi.stubEnv('HOME', home);
    vi.stubEnv('CODEX_HOME', '/tmp/codex');
    expect(detectRuntime()).toEqual({
      vendor: 'codex',
      reason: 'CODEX_HOME / ~/.codex matched'
    });

    // given: claude and codex signals cleared and GITHUB_COPILOT set in process env
    // when: runtime detection runs with no options
    // then: copilot is detected from process env
    vi.stubEnv('CODEX_HOME', '');
    vi.stubEnv('GITHUB_COPILOT', '1');
    expect(detectRuntime()).toEqual({
      vendor: 'copilot',
      reason: 'GITHUB_COPILOT / ~/.copilot matched'
    });
  });

  it('when opts.home is omitted, should inspect the HOME process env directory', () => {
    // given: vendor env vars cleared and HOME pointing at a temp .codex home
    // when: runtime detection runs without opts.home
    // then: the HOME sentinel directory yields codex
    vi.stubEnv('CLAUDE_CODE', '');
    vi.stubEnv('CLAUDE_CODE_ENTRYPOINT', '');
    vi.stubEnv('CODEX_HOME', '');
    vi.stubEnv('GITHUB_COPILOT', '');
    vi.stubEnv('HOME', codexHome);
    expect(detectRuntime({ env: {} })).toEqual({
      vendor: 'codex',
      reason: 'CODEX_HOME / ~/.codex matched'
    });
  });

  it('when HOME is unset, should inspect the USERPROFILE process env directory', () => {
    // given: HOME removed from process env and USERPROFILE pointing at a temp .copilot home
    // when: runtime detection runs without opts.home
    // then: the USERPROFILE sentinel directory yields copilot
    const savedHome = process.env.HOME;
    const savedProfile = process.env.USERPROFILE;
    try {
      vi.stubEnv('CLAUDE_CODE', '');
      vi.stubEnv('CLAUDE_CODE_ENTRYPOINT', '');
      vi.stubEnv('CODEX_HOME', '');
      vi.stubEnv('GITHUB_COPILOT', '');
      delete process.env.HOME;
      vi.stubEnv('USERPROFILE', copilotHome);
      expect(detectRuntime({ env: {} })).toEqual({
        vendor: 'copilot',
        reason: 'GITHUB_COPILOT / ~/.copilot matched'
      });
    } finally {
      if (savedHome !== undefined) process.env.HOME = savedHome;
      if (savedProfile !== undefined) process.env.USERPROFILE = savedProfile;
    }
  });

  it('when neither HOME nor USERPROFILE is set, should treat home as empty and return unknown', () => {
    // given: HOME and USERPROFILE both removed from process env
    // when: runtime detection runs without opts.home
    // then: the empty home skips filesystem checks and returns unknown
    const savedHome = process.env.HOME;
    const savedProfile = process.env.USERPROFILE;
    try {
      vi.stubEnv('CLAUDE_CODE', '');
      vi.stubEnv('CLAUDE_CODE_ENTRYPOINT', '');
      vi.stubEnv('CODEX_HOME', '');
      vi.stubEnv('GITHUB_COPILOT', '');
      delete process.env.HOME;
      delete process.env.USERPROFILE;
      expect(detectRuntime({ env: {} })).toEqual({
        vendor: 'unknown',
        reason: 'no vendor sentinel detected'
      });
    } finally {
      if (savedHome !== undefined) process.env.HOME = savedHome;
      if (savedProfile !== undefined) process.env.USERPROFILE = savedProfile;
    }
  });
});

describe('a11y — diagnostic reason text', () => {
  it('when each vendor is detected, should report the sentinel family that matched', () => {
    // given: env or filesystem sentinels for every supported vendor
    // when: runtime detection runs
    // then: each reason names the sentinel family used for the verdict
    expect(detectRuntime({ env: { CLAUDE_CODE: 'true' }, home }).reason).toContain(
      'CLAUDE_CODE_ENTRYPOINT / CLAUDE_CODE / ~/.claude'
    );
    expect(detectRuntime({ env: { CODEX_HOME: '/codex' }, home }).reason).toContain(
      'CODEX_HOME / ~/.codex'
    );
    expect(detectRuntime({ env: { GITHUB_COPILOT: 'true' }, home }).reason).toContain(
      'GITHUB_COPILOT / ~/.copilot'
    );
    expect(detectRuntime({ env: {}, home }).reason).toBe('no vendor sentinel detected');
  });
});
