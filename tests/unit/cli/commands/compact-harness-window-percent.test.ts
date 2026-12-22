// tests/unit/cli/commands/compact-harness-window-percent.test.ts
//
// Branch coverage for the PERCENT half of `peaks compact harness-window`: the
// state report read over the adapter's settings file, the one-clause ownership
// description and the --reenable companion clause for every ownership state.
//
// Dimensions covered:
//   - behavior:    every ownership/wording branch
//   - integration: adapter resolution from env and the real settings file
//   - render:      the percent report object and exact sentence wording
//   - a11y:        sentences name the key honestly and never ask a question

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withEnv } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  describePercentHalf,
  describeReenabledPercent,
  readPercentReport,
  type HarnessPercentReport
} from '../../../../src/cli/commands/compact-harness-window-percent.js';

declareDimensions('tests/unit/cli/commands/compact-harness-window-percent.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const KEY = 'CLAUDE_AUTOCOMPACT_PCT_OVERRIDE';
const MARKER = 'PEAKS_HARNESS_PERCENT_WRITTEN';

function report(overrides: Partial<HarnessPercentReport> = {}): HarnessPercentReport {
  return {
    key: KEY,
    percent: 80,
    rawNote: 'the number 80',
    ownership: 'peaks',
    settingsPath: '/tmp/settings.local.json',
    ...overrides
  };
}

function claudeEnv(): void {
  withEnv('CLAUDE_CODE_ENTRYPOINT', 'cli');
  withEnv('CLAUDE_SESSION_ID', undefined);
  withEnv('TRAE_CLI', undefined);
}

function writeSettings(root: string, env: Record<string, string>): void {
  const dir = join(root, '.claude');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'settings.local.json'), `${JSON.stringify({ env })}\n`, 'utf8');
}

describe('behavior — describePercentHalf wording', () => {
  it('when the adapter has no percent knob, should say peaks does not manage it', () => {
    // given: a null percent report
    // when: describePercentHalf renders it
    // then: the sentence names the missing adapter key
    const text = describePercentHalf(null);
    expect(text).toBe(
      'peaks does not manage the percent here: the active IDE adapter declares no auto-compact percent key.'
    );
  });

  it('when the percent is peaks-owned, should name the key and value as its write', () => {
    // given: a peaks-owned report at 80 percent
    // when: describePercentHalf renders it
    // then: the clause shows key=value and that peaks-loop may update it
    const text = describePercentHalf(report({ ownership: 'peaks', percent: 80 }));
    expect(text).toBe(`The percent ${KEY}=80 is peaks-loop's own write; it may update it.`);
  });

  it('when the percent is corrupt, should show the bounded note or the fallback phrase', () => {
    // given: corrupt reports with and without a raw note
    // when: describePercentHalf renders each
    // then: the note is shown when present and a fallback phrase replaces it otherwise
    const withNote = describePercentHalf(
      report({ ownership: 'peaks-corrupt', percent: null, rawNote: 'the number 150' })
    );
    expect(withNote).toContain('holds the number 150');
    expect(withNote).toContain('not a percentage');
    expect(withNote).toContain('--reset');
    const withoutNote = describePercentHalf(
      report({ ownership: 'peaks-corrupt', percent: null, rawNote: null })
    );
    expect(withoutNote).toContain('holds an unreadable value');
  });

  it('when the percent is human-owned, should distinguish a parsed value from a raw note', () => {
    // given: human reports with a parsed value, a note and neither
    // when: describePercentHalf renders each
    // then: the value form states it will not overwrite; raw forms show note or fallback
    expect(
      describePercentHalf(report({ ownership: 'human', percent: 65, rawNote: 'the number 65' }))
    ).toContain(`The percent ${KEY}=65 is not peaks-loop's own write`);
    expect(
      describePercentHalf(report({ ownership: 'human', percent: null, rawNote: 'the number 150' }))
    ).toContain('holds the number 150 and is not peaks-loop');
    expect(
      describePercentHalf(report({ ownership: 'human', percent: null, rawNote: null }))
    ).toContain('holds an unreadable value and is not peaks-loop');
  });

  it('when the marker is stale or absent, should describe the cleanup or the unset state', () => {
    // given: a stale-marker report and an unset none report
    // when: describePercentHalf renders each
    // then: stale names the surviving marker and none says the percent is not set
    const stale = describePercentHalf(report({ ownership: 'stale-marker', percent: null }));
    expect(stale).toContain(`The percent ${KEY} is unset`);
    expect(stale).toContain('provenance marker survives');
    expect(stale).toContain('--reset');
    expect(describePercentHalf(report({ ownership: 'none', percent: null }))).toBe(
      `The percent ${KEY} is not set.`
    );
  });
});

describe('behavior — describeReenabledPercent wording', () => {
  it('when the adapter declares no percent key, should say so after reenable', () => {
    // given: a null percent report
    // when: describeReenabledPercent renders it
    // then: the clause states the adapter declares no percent key
    expect(describeReenabledPercent(null)).toContain('declares no auto-compact percent key');
  });

  it('when the key is unset, should explain that peaks does not restore a removed value', () => {
    // given: a none-owned report
    // when: describeReenabledPercent renders it
    // then: the clause names the key, the probe and that no value is restored
    const text = describeReenabledPercent(report({ ownership: 'none', percent: null }));
    expect(text).toContain(`The percent key ${KEY} is not set`);
    expect(text).toContain('does not restore');
    expect(text).toContain('context-now');
  });

  it('when the percent is peaks-owned, should say the value stands', () => {
    // given: a peaks-owned report at 80
    // when: describeReenabledPercent renders it
    // then: the clause shows the value and that a later probe may update it
    const text = describeReenabledPercent(report({ ownership: 'peaks', percent: 80 }));
    expect(text).toContain(`The percent key ${KEY}=80 is peaks-loop's own write`);
    expect(text).toContain('stands');
  });

  it('when another owner holds a value, should leave it exactly as it is', () => {
    // given: human and stale reports with and without a raw note
    // when: describeReenabledPercent renders each
    // then: the bounded note or fallback is shown and the value is left alone
    const human = describeReenabledPercent(
      report({ ownership: 'human', percent: null, rawNote: 'the number 65' })
    );
    expect(human).toContain('holds the number 65');
    expect(human).toContain('left exactly as it is');
    const fallback = describeReenabledPercent(
      report({ ownership: 'peaks-corrupt', percent: null, rawNote: null })
    );
    expect(fallback).toContain('holds an unreadable value');
    expect(fallback).toContain('left exactly as it is');
  });
});

describe('integration — readPercentReport over the adapter settings file', () => {
  const ws = withTmpWorkspacePerTest('peaks-harness-percent-read-');

  it('when the adapter declares no percent knob, should return null', () => {
    // given: the TRAE adapter selected through the environment
    // when: readPercentReport resolves the threshold location
    // then: no percent report is produced
    withEnv('CLAUDE_CODE_ENTRYPOINT', undefined);
    withEnv('CLAUDE_SESSION_ID', undefined);
    withEnv('TRAE_CLI', '1');
    expect(readPercentReport(ws().path)).toBeNull();
  });

  it('when the settings file is absent, should report none with a null raw note', () => {
    // given: the Claude Code adapter and no settings file
    // when: readPercentReport reads the state
    // then: it reports the key unset and undefined ownership none
    claudeEnv();
    const result = readPercentReport(ws().path);
    expect(result).toEqual({
      key: KEY,
      percent: null,
      rawNote: null,
      ownership: 'none',
      settingsPath: join(ws().path, '.claude', 'settings.local.json')
    });
  });

  it('when a peaks-owned percent is set, should report its value and bounded note', () => {
    // given: matching value and provenance marker rows
    // when: readPercentReport reads the settings file
    // then: the state is peaks-owned with the plain integer note
    claudeEnv();
    writeSettings(ws().path, { [KEY]: '80', [MARKER]: '80' });
    const result = readPercentReport(ws().path);
    expect(result).toMatchObject({
      key: KEY,
      percent: 80,
      rawNote: 'the number 80',
      ownership: 'peaks'
    });
  });

  it('when a human value is set, should report human ownership and never echo a secret', () => {
    // given: a hand-set numeric value and a non-numeric secret-looking value
    // when: readPercentReport reads each
    // then: numeric is human-owned and the unparseable note is bounded
    claudeEnv();
    writeSettings(ws().path, { [KEY]: '65' });
    expect(readPercentReport(ws().path)).toMatchObject({
      percent: 65,
      rawNote: 'the number 65',
      ownership: 'human'
    });
    writeSettings(ws().path, { [KEY]: 'eighty' });
    const unparseable = readPercentReport(ws().path);
    expect(unparseable).toMatchObject({
      percent: null,
      rawNote: 'a value that is not a number (6 chars, not echoed here)',
      ownership: 'human'
    });
    expect(unparseable?.rawNote).not.toContain('eighty');
  });

  it('when a parseable marker sits beside an unreadable value, should report peaks-corrupt', () => {
    // given: an unreadable value and a valid numeric marker
    // when: readPercentReport reads the settings file
    // then: ownership is peaks-corrupt and the raw value is bounded
    claudeEnv();
    writeSettings(ws().path, { [KEY]: 'eighty', [MARKER]: '80' });
    const result = readPercentReport(ws().path);
    expect(result).toMatchObject({
      percent: null,
      rawNote: 'a value that is not a number (6 chars, not echoed here)',
      ownership: 'peaks-corrupt'
    });
  });

  it('when only the provenance marker survives, should report stale-marker with no raw note', () => {
    // given: a marker row without the percent row
    // when: readPercentReport reads the settings file
    // then: ownership is stale-marker and rawNote is null
    claudeEnv();
    writeSettings(ws().path, { [MARKER]: '80' });
    const result = readPercentReport(ws().path);
    expect(result).toMatchObject({ percent: null, rawNote: null, ownership: 'stale-marker' });
  });
});

describe('render and a11y — honest sentences', () => {
  it('when every ownership is described, should name the key plainly and ask no question', () => {
    // given: reports for every ownership state plus the null report
    // when: both describe functions render them
    // then: the key is named where applicable and no sentence contains a question mark
    const states: HarnessPercentReport[] = [
      report({ ownership: 'peaks', percent: 80 }),
      report({ ownership: 'peaks-corrupt', percent: null, rawNote: null }),
      report({ ownership: 'human', percent: 65, rawNote: 'the number 65' }),
      report({ ownership: 'stale-marker', percent: null }),
      report({ ownership: 'none', percent: null })
    ];
    for (const state of states) {
      const half = describePercentHalf(state);
      const reenabled = describeReenabledPercent(state);
      expect(half).toContain(KEY);
      expect(half).not.toContain('?');
      expect(reenabled).toContain(KEY);
      expect(reenabled).not.toContain('?');
    }
    expect(describeReenabledPercent(null)).not.toContain('?');
  });
});
