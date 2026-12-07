// tests/unit/skills/skill-statusline-sid-only-marker-24h-overlay.test.ts
//
// rid-statusline-24h-overlay — 12 cases for the 24h overlay: read24hOverlay
// service coverage, buildStatusLineModel integration, format24hSuffix helper
// coverage, renderer integration (PRD AC-1..AC-4) and malformed-shape
// hardening. Split out of skill-statusline-sid-only-marker.test.ts (5.0.8);
// every case is moved verbatim.
//
// Dimensions covered: behavior (service/helper branch selection), integration
// (real fs + buildStatusLineModel), render (renderer output), a11y (ASCII-only
// suffix bytes).

import { describe, expect, it } from 'vitest';
import { declareDimensions } from '../_setup/4dim-template.js';
import {
  buildStatusLineModel,
  read24hOverlay
} from '~/src/services/skills/skill-statusline-service';
import { format24hSuffix, renderStatusLine } from '~/src/services/skills/skill-statusline-renderer';
import {
  CALLER_24H,
  NOW_MS,
  SID_24H,
  STALE_LEASE_START,
  makeOverlayProjectRoot,
  makeSessionBinding,
  runWithNoCallerIdEnv,
  withPinnedClock,
  write24hState,
  writePresenceLease
} from './_skill-statusline-sid-only-marker-helpers.js';

declareDimensions('tests/unit/skills/skill-statusline-sid-only-marker-24h-overlay.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

describe('rid-statusline-24h-overlay — read24hOverlay service layer', () => {
  const projectRoot = makeOverlayProjectRoot();
  const sessionId = SID_24H;

  it('case 1: returns overlay when 24h-state.json exists with valid shape', () => {
    write24hState(projectRoot, sessionId, { state: '24H_ACTIVE' });
    const overlay = read24hOverlay(projectRoot, sessionId);
    expect(overlay).not.toBeNull();
    expect(overlay?.state).toBe('24H_ACTIVE');
  });

  it('case 2: returns null when 24h-state.json does not exist (AC-2 prep)', () => {
    const otherProjectRoot = makeOverlayProjectRoot();
    const overlay = read24hOverlay(otherProjectRoot, sessionId);
    expect(overlay).toBeNull();
  });

  it('case 3: returns null when 24h-state.json is corrupt JSON (AC-3 prep)', () => {
    const otherProjectRoot = makeOverlayProjectRoot();
    write24hState(otherProjectRoot, sessionId, '{not valid json');
    const overlay = read24hOverlay(otherProjectRoot, sessionId);
    expect(overlay).toBeNull();
  });
});

describe('rid-statusline-24h-overlay — buildStatusLineModel integration', () => {
  it('case 4: attaches twentyFourHourState to model when state is active and 24h-state.json exists (AC-1 prep)', () => {
    const projectRoot = makeOverlayProjectRoot();
    makeSessionBinding(projectRoot, SID_24H);
    writePresenceLease(projectRoot, SID_24H, CALLER_24H, 'wf-24h', 'peaks-code', 'full-auto');
    write24hState(projectRoot, SID_24H, { state: '24H_ACTIVE' });
    const stdin = {
      workspace: { current_dir: projectRoot },
      session_id: 'claude-code-outer-24h',
      caller_id: CALLER_24H
    };
    const model = buildStatusLineModel(stdin, NOW_MS);
    expect(model.state).toBe('active');
    expect(model.twentyFourHourState).not.toBeNull();
    expect(model.twentyFourHourState?.state).toBe('24H_ACTIVE');
  });
});

describe('rid-statusline-24h-overlay — format24hSuffix helper', () => {
  const basePalette = {
    active: '*',
    idle: 'o',
    idleStale: 'o',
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

  it('case 5: overlay=null returns empty string (helper-level AC-2 back-compat)', () => {
    const out = format24hSuffix(null, basePalette, 'ascii', true);
    expect(out).toBe('');
  });

  it('case 6: lowercase state conversion — [24h-24h_active]', () => {
    const out = format24hSuffix({ state: '24H_ACTIVE' }, basePalette, 'ascii', true);
    expect(out).toContain('[24h-24h_active]');
  });

  it('case 7: ASCII palette uses " . " inline separator (no Unicode-extra glyphs)', () => {
    const out = format24hSuffix({ state: '24H_ACTIVE' }, basePalette, 'ascii', true);
    expect(out).toContain(' . [24h-24h_active]');
    // No Unicode-extra glyphs: every char is ASCII (< 128).
    for (let i = 0; i < out.length; i++) {
      expect(out.charCodeAt(i)).toBeLessThan(128);
    }
  });
});

describe('rid-statusline-24h-overlay — renderer integration (PRD AC-1..AC-4)', () => {
  it('case 8: AC-1 active + 24H_ACTIVE renders [24h-24h_active] suffix', () => {
    const projectRoot = makeOverlayProjectRoot();
    makeSessionBinding(projectRoot, SID_24H);
    writePresenceLease(projectRoot, SID_24H, CALLER_24H, 'wf-24h', 'peaks-code', 'full-auto');
    write24hState(projectRoot, SID_24H, { state: '24H_ACTIVE' });
    const stdin = {
      workspace: { current_dir: projectRoot },
      session_id: 'claude-code-outer-24h',
      caller_id: CALLER_24H
    };
    const model = buildStatusLineModel(stdin, NOW_MS);
    const out = withPinnedClock(0, () => renderStatusLine(model, { capability: 'ansi-unicode' }));
    expect(model.state).toBe('active');
    expect(out).toContain('peaks-code');
    expect(out).toContain('full-auto');
    expect(out).toContain('[24h-24h_active]');
  });

  it('case 9: AC-2 active + 24h-state.json missing renders no suffix', () => {
    const projectRoot = makeOverlayProjectRoot();
    makeSessionBinding(projectRoot, SID_24H);
    writePresenceLease(projectRoot, SID_24H, CALLER_24H, 'wf-24h', 'peaks-code', 'full-auto');
    // NO 24h-state.json written
    const stdin = {
      workspace: { current_dir: projectRoot },
      session_id: 'claude-code-outer-24h',
      caller_id: CALLER_24H
    };
    const model = buildStatusLineModel(stdin, NOW_MS);
    const out = withPinnedClock(0, () => renderStatusLine(model, { capability: 'ansi-unicode' }));
    expect(model.state).toBe('active');
    expect(out).toContain('peaks-code');
    expect(out).not.toContain('[24h-');
  });

  it('case 10: AC-3 active + corrupt 24h-state.json renders no suffix + no exception', () => {
    const projectRoot = makeOverlayProjectRoot();
    makeSessionBinding(projectRoot, SID_24H);
    writePresenceLease(projectRoot, SID_24H, CALLER_24H, 'wf-24h', 'peaks-code', 'full-auto');
    write24hState(projectRoot, SID_24H, '{not valid json');
    const stdin = {
      workspace: { current_dir: projectRoot },
      session_id: 'claude-code-outer-24h',
      caller_id: CALLER_24H
    };
    expect(() => {
      const model = buildStatusLineModel(stdin, NOW_MS);
      const out = withPinnedClock(0, () => renderStatusLine(model, { capability: 'ansi-unicode' }));
      expect(out).not.toContain('[24h-');
    }).not.toThrow();
  });

  it('case 11: AC-4 stale state renders no 24h suffix (24h overlays only active)', () => {
    const projectRoot = makeOverlayProjectRoot();
    makeSessionBinding(projectRoot, SID_24H);
    // STALE_LEASE_START is > 24h before NOW_MS → stale
    writePresenceLease(
      projectRoot,
      SID_24H,
      'old-outer-24h',
      'wf-stale-24h',
      'peaks-code',
      'full-auto',
      'running',
      STALE_LEASE_START,
      STALE_LEASE_START
    );
    write24hState(projectRoot, SID_24H, { state: '24H_ACTIVE' });
    // callerId mismatch → outer-mismatch branch falls through to idle
    // path → the 24h-state.json file on disk is irrelevant because
    // state is NOT 'active'.
    runWithNoCallerIdEnv(() => {
      // `caller_id` absent, not `null` — same equivalence as the AC2 fixture
      // above: `resolveCallerId` maps both to the same `null` branch.
      const stdin = {
        workspace: { current_dir: projectRoot },
        session_id: 'new-outer-24h'
      };
      const model = buildStatusLineModel(stdin, NOW_MS);
      expect(model.state).toBe('stale');
      const out = withPinnedClock(0, () => renderStatusLine(model, { capability: 'ansi-unicode' }));
      expect(out).not.toContain('[24h-');
    });
  });
});

describe('rid-statusline-24h-overlay — malformed shape hardening (P0-4)', () => {
  it('case 12: read24hOverlay returns null for 4 malformed variants', () => {
    const projectRoot = makeOverlayProjectRoot();
    // (a) { state: '' } — empty string
    write24hState(projectRoot, SID_24H, { state: '' });
    expect(read24hOverlay(projectRoot, SID_24H)).toBeNull();

    // (b) { state: 123 } — wrong type
    write24hState(projectRoot, SID_24H, { state: 123 });
    expect(read24hOverlay(projectRoot, SID_24H)).toBeNull();

    // (c) {} — missing state
    write24hState(projectRoot, SID_24H, {});
    expect(read24hOverlay(projectRoot, SID_24H)).toBeNull();

    // (d) [] — array root, not object
    write24hState(projectRoot, SID_24H, []);
    expect(read24hOverlay(projectRoot, SID_24H)).toBeNull();
  });
});
