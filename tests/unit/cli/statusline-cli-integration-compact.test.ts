// tests/unit/cli/statusline-cli-integration-compact.test.ts
//
// The `statusline compact --json` envelope, the spawned-cwd lifecycle read and
// rendered-label hygiene, split out of statusline-cli-integration.test.ts
// (5.0.7). Every case is moved verbatim; the harness/RPC plumbing lives in the
// sibling helper modules.
//
// Dimensions covered: behavior, integration, a11y.
// Omitted: render (the primary-line composition lives in the render file).

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { declareDimensions } from '../_setup/4dim-template.js';
import { parseCliEnvelope, parseCliEnvelopeWith } from '~/src/cli/cli-envelope';
import type { CompactLifecycleRecord } from '~/src/services/compact-statusline/compact-lifecycle-store';

// The `data` payload `peaks statusline compact --json` returns, read at
// depth >= 2 (`state.kind` / `state.filledCells`). (S12.)
const statuslineCompactPayload = z.looseObject({
  label: z.string(),
  state: z.looseObject({ kind: z.string(), filledCells: z.number() })
});
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../_setup/subprocess-timeouts.js';
import {
  TEST_NOW_MS,
  active,
  basename,
  makeRecord,
  seedLifecycle,
  writePresence,
  writeSessionFile
} from './_statusline-cli-harness.js';
import {
  registerStatuslineSuiteHooks,
  runStatuslineCompact,
  runStatuslineStdin,
  spawnCli,
  stripped
} from './_statusline-cli-rpc.js';

declareDimensions(
  'tests/unit/cli/statusline-cli-integration-compact.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the primary-line composition lives in the render file' }]
);

registerStatuslineSuiteHooks();

describe('Scenario: behavior — `peaks statusline compact --json` emits the documented envelope (rejection #3 fix)', () => {
  it(
    'when invoked, should compact --json: returns the {ok: true, command: "statusline.compact", data: {label, state}} envelope',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: the test setup
      // when:  the function under test is invoked
      // then:  the result matches the expectation
      if (!active) throw new Error('harness not active');
      seedLifecycle(
        active,
        makeRecord({ stage: 'compacting', updatedAt: new Date(TEST_NOW_MS).toISOString() })
      );
      const r = await runStatuslineCompact(active, ['--json']);
      expect(r.status === 0 || r.signal === 'SIGTERM').toBe(true);
      const env = parseCliEnvelopeWith(r.stdout, statuslineCompactPayload);
      expect(env.ok).toBe(true);
      expect(env.command).toBe('statusline.compact');
      expect(typeof env.data.label).toBe('string');
      expect(env.data.label).toBe('compact [████░░░░]');
      expect(env.data.state.kind).toBe('compacting');
      expect(env.data.state.filledCells).toBe(4);
    }
  );

  it(
    'when invoked, should compact --json without --project: still emits the envelope (auto-detect from cwd)',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: the test setup
      // when:  the function under test is invoked
      // then:  the result matches the expectation
      if (!active) throw new Error('harness not active');
      seedLifecycle(
        active,
        makeRecord({ stage: 'queued', updatedAt: new Date(TEST_NOW_MS).toISOString() })
      );
      const r = await spawnCli(
        ['statusline', 'compact', '--session-id', active.sessionId, '--json'],
        { env: {} }
      );
      expect(r.status === 0 || r.signal === 'SIGTERM').toBe(true);
      const env = parseCliEnvelope(r.stdout);
      expect(env.ok).toBe(true);
      expect(env.data.label).toBe('compact [░░░░░░░░]');
    }
  );

  it(
    'when invoked, should compact WITHOUT --json: emits the plain label only (no JSON envelope braces)',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: the test setup
      // when:  the function under test is invoked
      // then:  the result matches the expectation
      if (!active) throw new Error('harness not active');
      seedLifecycle(
        active,
        makeRecord({ stage: 'compacting', updatedAt: new Date(TEST_NOW_MS).toISOString() })
      );
      const r = await runStatuslineCompact(active);
      expect(r.status === 0 || r.signal === 'SIGTERM').toBe(true);
      expect(r.stdout).toBe('compact [████░░░░]\n');
      // No JSON envelope braces; the bar brackets `[` `]` are the compact
      // indicator's framing and are part of the documented plain-text shape.
      expect(r.stdout).not.toMatch(/[{}]/);
    }
  );
});

describe('Scenario: integration — the CLI reads the lifecycle + presence from the spawned cwd (no global state)', () => {
  it(
    'when invoked, should changing the lifecycle record between runs changes the rendered output',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: the test setup
      // when:  the function under test is invoked
      // then:  the result matches the expectation
      if (!active) throw new Error('harness not active');
      seedLifecycle(
        active,
        makeRecord({ stage: 'compacting', updatedAt: new Date(TEST_NOW_MS).toISOString() })
      );
      const first = await runStatuslineCompact(active);
      expect(first.stdout).toBe('compact [████░░░░]\n');

      seedLifecycle(
        active,
        makeRecord({
          stage: 'completed',
          afterRatio: 0.5,
          updatedAt: new Date(TEST_NOW_MS).toISOString()
        })
      );
      const second = await runStatuslineCompact(active);
      expect(second.stdout).toBe('compact [████████] → 0.50\n');
    }
  );

  it(
    'when invoked, should invalid lifecycle JSON surfaces the honest "status unreadable" label, not a fake progress bar',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: the test setup
      // when:  the function under test is invoked
      // then:  the result matches the expectation
      if (!active) throw new Error('harness not active');
      mkdirSync(dirname(active.lifecyclePath), { recursive: true });
      writeFileSync(active.lifecyclePath, '{not valid json', 'utf8');
      const r = await runStatuslineCompact(active);
      expect(r.status === 0 || r.signal === 'SIGTERM').toBe(true);
      expect(r.stdout).not.toMatch(/████/);
      expect(r.stdout).toContain('status unreadable');
    }
  );

  it(
    'when invoked, should primary `peaks statusline` with stdin honors the active-skill presence + root label',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: the test setup
      // when:  the function under test is invoked
      // then:  the result matches the expectation
      if (!active) throw new Error('harness not active');
      writeSessionFile(active);
      writePresence(active, { skill: 'peaks-qa', gate: 'qa-validation' });
      const r = await runStatuslineStdin(active);
      expect(r.status === 0 || r.signal === 'SIGTERM').toBe(true);
      // The canonical lease projection (slice 2026-08-05-statusline-sid-scoped-lease)
      // surfaces `skill` + `mode` only — `gate` is intentionally NOT part of
      // the typed `SkillPresenceLease` (presence-lease-types.ts) and the
      // canonical resolver (active-skill-resolver.ts) does not project it
      // into the statusline model. The QA attention-gate warning glyph +
      // `QA` label render path is therefore NOT exercised by this slice's
      // canonical fixture; the legacy active-skill.json path that surfaced
      // `gate` is removed. We assert the canonical shape: presence skill
      // rendered with the brand glyph, root label appended. (See
      // skill-statusline-renderer.test.ts for the attention-gate render
      // surface, which is unit-tested at the pure renderer level.)
      expect(stripped(r.stdout)).toMatch(/^Peaks [●◐◑◒◓] peaks-qa \[full-auto\] → /);
      expect(stripped(r.stdout)).toContain(basename(active.projectRoot));
    }
  );
});

describe('Scenario: a11y — rendered labels stay single-line English, no `?`, no CLI verb', () => {
  const STAGES: ReadonlyArray<CompactLifecycleRecord['stage']> = [
    'queued',
    'preparing',
    'compacting',
    'verifying',
    'completed',
    'failed'
  ];

  for (const stage of STAGES) {
    it(
      `${stage}: compact output is single-line, no '?', no 'peaks <verb>'`,
      { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
      async () => {
        // given: the test setup
        // when:  the function under test is invoked
        // then:  the result matches the expectation
        if (!active) throw new Error('harness not active');
        const overrides: Partial<CompactLifecycleRecord> =
          stage === 'failed'
            ? {
                failedAt: 'compacting',
                errorSummary: 'integration-test failure',
                updatedAt: new Date(TEST_NOW_MS).toISOString()
              }
            : stage === 'completed'
              ? { afterRatio: 0.42, updatedAt: new Date(TEST_NOW_MS).toISOString() }
              : {};
        seedLifecycle(active, makeRecord({ stage, ...overrides }));
        const r = await runStatuslineCompact(active);
        expect(r.status === 0 || r.signal === 'SIGTERM').toBe(true);
        const line = r.stdout.replace(/\n$/, '');
        expect(line).not.toMatch(/\n/);
        expect(line).not.toMatch(/\?/);
        expect(line).not.toMatch(/\bpeaks\s+(install|uninstall|render|compact|status)\b/);
      }
    );
  }
});
