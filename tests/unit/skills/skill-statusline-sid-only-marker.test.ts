// tests/unit/skills/skill-statusline-sid-only-marker.test.ts
//
// AC1-AC10: the sid-only marker for idle / stale / active states and the
// invalid-presence invariant. Split out of the original file (5.0.8); every
// case is moved verbatim. The rid-statusline-24h-overlay block lives in
// skill-statusline-sid-only-marker-24h-overlay.test.ts.
//
// Dimensions covered: behavior (branch selection), integration (real fs under
// tmpdir), render (exact strings, pinned clock), a11y (pure-ASCII sid).

import { describe, expect, it } from 'vitest';
import { declareDimensions } from '../_setup/4dim-template.js';
import { buildStatusLineModel } from '~/src/services/skills/skill-statusline-service';
import {
  computeRootSuffix,
  renderStatusLine,
  type StatusLineCapability
} from '~/src/services/skills/skill-statusline-renderer';
import {
  CALLER_ACTIVE,
  CALLER_SHELL,
  NOW_MS,
  SID,
  STALE_LEASE_START,
  makeProjectRoot,
  makeSessionBinding,
  runWithNoCallerIdEnv,
  withPinnedClock,
  writePresenceLease
} from './_skill-statusline-sid-only-marker-helpers.js';

declareDimensions('tests/unit/skills/skill-statusline-sid-only-marker.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

describe('AC1 — idle + session bound appends [shortSid]', () => {
  it('renders `Peaks ... empty -> peaks-loop [3fe1be]`', () => {
    // given: a project root with session.json bound, no leases on disk
    //        → buildStatusLineModel resolves state='idle', sessionId set
    // when:  renderStatusLine is called
    // then:  output contains `peaks-loop [3fe1be]` (G1 idle suffix)
    const projectRoot = makeProjectRoot();
    makeSessionBinding(projectRoot, SID);
    const stdin = {
      workspace: { current_dir: projectRoot },
      session_id: 'claude-code-outer',
      caller_id: CALLER_SHELL
    };
    const model = buildStatusLineModel(stdin, NOW_MS);
    expect(model.state).toBe('idle');
    expect(model.sessionId).toBe(SID);
    const out = withPinnedClock(0, () => renderStatusLine(model, { capability: 'ascii' }));
    expect(out).toContain('empty');
    expect(out).toContain('peaks-loop');
    expect(out).toContain('[3fe1be]');
    // Visual consistency (AC10): the project root cell uses the same
    // trailSeparator as the active branch. ASCII trailSeparator is
    // ' -> '. The order is `... peaks-loop [3fe1be]` (no space between
    // `peaks-loop` and `[`).
    expect(out.indexOf('peaks-loop')).toBeLessThan(out.indexOf('[3fe1be]'));
    // Idle must NOT show a peak-skill token.
    expect(out).not.toContain('peaks-code');
  });
});

describe('AC2 — stale + session bound appends [shortSid]', () => {
  it('renders neutral stale text + `peaks-loop [3fe1be]`', () => {
    // Slice rid-statusline-stale-ux AC-1 + AC-2: stale rendering
    // neutralized. The previous slice asserted `expect(out).toContain('stale')`
    // against the legacy `stale <N>h` token; renderStale now emits
    // `(previous session · <human age>)` instead. This test pins the
    // NEW neutral copy and keeps the peaks-code + sid suffix invariants.
    // given: a peaks-code lease whose startedAt + lastHeartbeat are
    //        > 24h before NOW_MS. Stdin does NOT carry a matching
    //        callerId, so the read falls back to the
    //        `callerId === null` branch (which propagates `setAt`
    //        from `startedAt`). That branch is the documented path
    //        for non-IDE callers that have no callerId; the
    //        staleness check then resolves state='stale'.
    // when:  renderStatusLine is called
    // then:  output contains the neutral "(previous session ...)" marker
    //        AND the peaks-code token (C-1 retained) AND the sid
    //        suffix after `peaks-loop`.
    const projectRoot = makeProjectRoot();
    makeSessionBinding(projectRoot, SID);
    writePresenceLease(
      projectRoot,
      SID,
      CALLER_ACTIVE,
      'wf-stale',
      'peaks-code',
      'full-auto',
      'running',
      STALE_LEASE_START,
      STALE_LEASE_START
    );
    runWithNoCallerIdEnv(() => {
      // `caller_id` is intentionally ABSENT rather than `null`. The declared
      // shape (`StatusLineStdin.caller_id?: string` under
      // exactOptionalPropertyTypes) does not admit an explicit `null`, and
      // `resolveCallerId` collapses both spellings to the same branch:
      // `typeof stdin?.caller_id === 'string'` is false for `null` and for
      // absent alike, so both fall through to the (deliberately cleared) env
      // fallback and return `null`. Same convention as
      // skill-statusline-canonical-only.test.ts ("caller_id intentionally
      // absent"). `session_id` must stay — it drives the outer-mismatch branch.
      const stdin = {
        workspace: { current_dir: projectRoot },
        session_id: 'claude-code-outer-stale'
      };
      const model = buildStatusLineModel(stdin, NOW_MS);
      expect(model.state).toBe('stale');
      expect(model.sessionId).toBe(SID);
      const out = withPinnedClock(0, () => renderStatusLine(model, { capability: 'ascii' }));
      // AC-1: neutral copy replaces legacy "stale <Nh>" token.
      expect(out).toContain('previous session');
      expect(out).not.toMatch(/stale \d+[hm]/);
      // C-1: peaks-code skill name still surfaces.
      expect(out).toContain('peaks-code');
      expect(out).toContain('[3fe1be]');
      // Order: neutral marker → peaks-loop → [3fe1be].
      expect(out.indexOf('previous session')).toBeLessThan(out.indexOf('peaks-loop'));
      expect(out.indexOf('peaks-loop')).toBeLessThan(out.indexOf('[3fe1be]'));
    });
  });
});

describe('AC3 — idle + unbound never appends [shortSid]', () => {
  it('renders `Peaks ... empty -> peaks-loop` with no `[3fe1be]`', () => {
    // given: stdin that points at a directory with no `.peaks/`
    //        (no project root, no session binding)
    // when:  buildStatusLineModel + renderStatusLine are called
    // then:  output is `Peaks o empty -> peaks-loop` with NO `[3fe1be]`
    const stdin = {
      workspace: { current_dir: '/nonexistent-no-project-root' },
      session_id: 'claude-code-outer',
      caller_id: CALLER_SHELL
    };
    const model = buildStatusLineModel(stdin, NOW_MS);
    expect(model.state).toBe('idle');
    expect(model.projectRoot).toBeNull();
    expect(model.sessionId).toBeNull();
    const out = withPinnedClock(0, () => renderStatusLine(model, { capability: 'ascii' }));
    expect(out).toContain('empty');
    expect(out).not.toContain('[3fe1be]');
  });

  it('bound session + no project root model still skips sid (defensive)', () => {
    // given: a directly-constructed model with projectRoot=null
    // when:  renderStatusLine is called
    // then:  no sid is appended (computeRootSuffix returns '' when
    //        rootLabelText is empty)
    const model = {
      state: 'idle' as const,
      projectRoot: null,
      presence: null,
      ageMs: null,
      compact: { kind: 'none' as const, filledCells: 0 as const },
      activeLeaf: null,
      sessionId: null,
      twentyFourHourState: null
    };
    const out = withPinnedClock(0, () => renderStatusLine(model, { capability: 'ascii' }));
    expect(out).not.toContain('[3fe1be]');
  });
});

describe('AC4 — invalid-presence never appends [shortSid] (G2 invariant)', () => {
  it('renders `Peaks ! presence unreadable -> peaks-loop` with no sid', () => {
    // given: a model that already carries state='invalid-presence'
    //        (the production case where the lease read threw — covered
    //        by the canonical-only test suite). The renderer must NOT
    //        append `[shortSid]` even when sessionId is set, because
    //        masking the read-error signal would be misleading.
    // when:  renderStatusLine is called
    // then:  output contains `presence unreadable` AND NO `[3fe1be]`
    const model = {
      state: 'invalid-presence' as const,
      projectRoot: '/some/project-root',
      presence: null,
      ageMs: null,
      compact: { kind: 'none' as const, filledCells: 0 as const },
      activeLeaf: null,
      sessionId: SID,
      twentyFourHourState: null
    };
    const out = withPinnedClock(0, () => renderStatusLine(model, { capability: 'ascii' }));
    expect(out).toContain('presence unreadable');
    expect(out).not.toContain('[3fe1be]');
  });

  it("computeRootSuffix skips the sid branch when state='invalid-presence' (helper-level)", () => {
    // Direct unit test for the helper. The invalid-presence branch
    // exits BEFORE the sessionId check; this pins the G2 invariant
    // at the helper level (independent of the renderer's other
    // branches).
    const palette = {
      active: '*',
      idle: 'o',
      warning: '!',
      inlineSeparator: ' . ',
      trailSeparator: ' -> ',
      idleLabel: 'empty',
      invalidMessage: 'presence unreadable',
      compact: {
        queued: '[',
        preparing: '+',
        compacting: '+',
        armed: '~',
        verifying: '+',
        completed: '*',
        failed: 'x'
      },
      barFilled: '#',
      barEmpty: '-',
      ratioArrow: '->'
    };
    const model = {
      state: 'invalid-presence' as const,
      projectRoot: '/some/project-root',
      presence: null,
      ageMs: null,
      compact: { kind: 'none' as const, filledCells: 0 as const },
      activeLeaf: null,
      sessionId: SID,
      twentyFourHourState: null
    };
    const suffix = computeRootSuffix(model, 'peaks-loop', palette);
    expect(suffix).toBe(' -> peaks-loop');
    expect(suffix).not.toContain('[3fe1be]');
  });
});

describe("AC5 — active + lease preserves the prior slice's sid suffix (no regression)", () => {
  it('active lease → `peaks-code` + `[3fe1be]`', () => {
    const projectRoot = makeProjectRoot();
    makeSessionBinding(projectRoot, SID);
    writePresenceLease(projectRoot, SID, CALLER_ACTIVE, 'wf-active', 'peaks-code', 'full-auto');
    const stdin = {
      workspace: { current_dir: projectRoot },
      session_id: 'claude-code-outer-active',
      caller_id: CALLER_ACTIVE
    };
    const model = buildStatusLineModel(stdin, NOW_MS);
    expect(model.state).toBe('active');
    const out = withPinnedClock(0, () => renderStatusLine(model, { capability: 'ascii' }));
    expect(out).toContain('peaks-code');
    expect(out).toContain('[3fe1be]');
  });
});

describe('AC10 — visual consistency across idle/active', () => {
  it('idle and active produce byte-identical sid suffix characters', () => {
    // given: idle and active renderings produced from the same
    //        project root + session binding
    // when:  both are rendered at the same pinned clock
    // then:  the substring `peaks-loop [3fe1be]` appears in BOTH
    //        outputs byte-identically (ASCII brackets, single space
    //        before `[`, no Unicode narrow-space / smart-quote)
    const projectRoot = makeProjectRoot();
    makeSessionBinding(projectRoot, SID);

    // idle path: no lease on disk
    const idleStdin = {
      workspace: { current_dir: projectRoot },
      session_id: 'claude-code-outer',
      caller_id: CALLER_SHELL
    };
    const idleModel = runWithNoCallerIdEnv(() => buildStatusLineModel(idleStdin, NOW_MS));
    expect(idleModel.state).toBe('idle');

    // active path: same project root, with a lease
    writePresenceLease(projectRoot, SID, CALLER_ACTIVE, 'wf-active', 'peaks-code', 'full-auto');
    const activeStdin = {
      workspace: { current_dir: projectRoot },
      session_id: 'claude-code-outer-active',
      caller_id: CALLER_ACTIVE
    };
    const activeModel = buildStatusLineModel(activeStdin, NOW_MS);
    expect(activeModel.state).toBe('active');

    const idleOut = withPinnedClock(0, () =>
      renderStatusLine(idleModel, { capability: 'ascii' as StatusLineCapability })
    );
    const activeOut = withPinnedClock(0, () =>
      renderStatusLine(activeModel, { capability: 'ascii' as StatusLineCapability })
    );
    const idleIdx = idleOut.indexOf('peaks-loop [3fe1be]');
    const activeIdx = activeOut.indexOf('peaks-loop [3fe1be]');
    expect(idleIdx).toBeGreaterThanOrEqual(0);
    expect(activeIdx).toBeGreaterThanOrEqual(0);
    // The slice `peaks-loop [3fe1be]` must be byte-identical in both.
    const idleSlice = idleOut.slice(idleIdx, idleIdx + 'peaks-loop [3fe1be]'.length);
    const activeSlice = activeOut.slice(activeIdx, activeIdx + 'peaks-loop [3fe1be]'.length);
    expect(idleSlice).toBe(activeSlice);
    // ASCII-only check (slice 4be37d08 invariant).
    for (let i = 0; i < idleSlice.length; i++) {
      expect(idleSlice.charCodeAt(i)).toBeLessThan(128);
    }
  });
});
