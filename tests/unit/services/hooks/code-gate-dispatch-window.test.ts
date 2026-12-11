// tests/unit/services/hooks/code-gate-dispatch-window.test.ts
//
// The pure half of the dispatch window: `decideGateAction` carries the window
// as an explicit boolean in its one context argument and reads no filesystem.
// The command layer computes it from one helper; this file pins the verdict the
// boolean produces.
//
// `true` opens the six hard-blocked families for every driver, because the
// dispatched sub-agent shares the orchestrator's caller id. `false` and an
// absent argument keep the existing deny exactly. The fast-lane allowance is
// independent of the boolean.
//
// Dimensions covered:
//   - behavior:    allow / deny for each driver and window combination
//   - a11y:        the unchanged deny message carries its marker
//   - render:      omitted — the function returns a verdict; the CLI renders it
//   - integration: omitted — the boolean is injected; the filesystem read is in
//                  the command layer and its helper, pinned by the command file

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { decideGateAction } from '~/src/services/hooks/pre-tool-code-gate.js';

declareDimensions(
  'tests/unit/services/hooks/code-gate-dispatch-window.test.ts',
  ['behavior', 'a11y'],
  [
    { dim: 'render', reason: 'the function returns a verdict; the CLI renders the envelope' },
    {
      dim: 'integration',
      reason: 'the window boolean is injected; the filesystem read is elsewhere'
    }
  ]
);

describe('decideGateAction — the explicit dispatch window', () => {
  it('when the window is open and the driver is peaks-code, should allow a hard-blocked edit', () => {
    // given: the orchestrator's own lease and an open implementer window
    // when: the hard-blocked edit is judged
    // then: the window opens the family
    const roots = { dispatchWindowOpen: true };
    expect(decideGateAction('Edit', { file_path: 'src/x.ts' }, 'peaks-code', roots)).toEqual({
      action: 'allow'
    });
  });

  it('when the window is open and no driver resolves, should allow a hard-blocked edit', () => {
    // given: no caller identity and an open implementer window
    // when: the hard-blocked edit is judged
    // then: the session-scoped window opens the family
    expect(
      decideGateAction('Edit', { file_path: 'src/x.ts' }, null, { dispatchWindowOpen: true })
    ).toEqual({ action: 'allow' });
  });

  it('when the window is closed or absent, should deny a hard-blocked edit for peaks-code', () => {
    // given: the orchestrator's lease and either an explicit closed window or none
    // when: the hard-blocked edit is judged
    // then: both spellings produce the existing deny
    for (const roots of [{ dispatchWindowOpen: false }, undefined]) {
      const verdict = decideGateAction('Edit', { file_path: 'src/x.ts' }, 'peaks-code', roots);
      expect(verdict.action).toBe('deny');
    }
  });

  it('when the window is open, should allow all six hard-blocked families', () => {
    // given: an open implementer window
    // when: one edit per hard-blocked family is judged
    // then: every family opens
    const families = [
      'src/a.ts',
      'tests/unit/a.test.ts',
      'tests/integration/a.test.ts',
      'config/a.json',
      'bin/a.js',
      'scripts/a.sh'
    ];
    const roots = { dispatchWindowOpen: true };
    for (const filePath of families) {
      expect(decideGateAction('Write', { file_path: filePath }, 'peaks-code', roots)).toEqual({
        action: 'allow'
      });
    }
  });

  it('when the window is open but the path is allow-listed, should allow it unchanged', () => {
    // given: an open implementer window
    // when: allow-listed and unlisted paths are judged
    // then: the allow-list keeps deciding them
    const roots = { dispatchWindowOpen: true };
    expect(
      decideGateAction('Edit', { file_path: 'skills/x/SKILL.md' }, 'peaks-code', roots)
    ).toEqual({ action: 'allow' });
    expect(decideGateAction('Edit', { file_path: 'notes.txt' }, 'peaks-code', roots)).toEqual({
      action: 'allow'
    });
  });

  it('when the driver is the fast lane, should allow regardless of the window', () => {
    // given: the fast-lane driver and a closed window
    // when: the hard-blocked edit is judged
    // then: the existing fast-lane allowance is unchanged
    const roots = { dispatchWindowOpen: false };
    expect(decideGateAction('Edit', { file_path: 'src/x.ts' }, 'peaks-race-code', roots)).toEqual({
      action: 'allow'
    });
  });

  it('when the window is closed, should keep the deny message marker and next action', () => {
    // given: a peaks-code driver and a closed window
    // when: the hard-blocked edit is judged
    // then: the a11y contract of the message is unchanged
    const roots = { dispatchWindowOpen: false };
    const verdict = decideGateAction('Edit', { file_path: 'src/x.ts' }, 'peaks-code', roots);
    expect(verdict.action).toBe('deny');
    if (verdict.action !== 'deny') return;
    expect(verdict.message.startsWith('PEAKS_CODE_PROHIBITED_DIRECT_EDIT: ')).toBe(true);
    expect(verdict.message).toContain('peaks sub-agent dispatch rd');
  });
});
