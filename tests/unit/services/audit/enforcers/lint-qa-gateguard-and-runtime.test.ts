// tests/unit/services/audit/enforcers/lint-qa-gateguard-and-runtime.test.ts
//
// Behaviour-focused coverage for lint-qa-gateguard-and-runtime.ts: both
// enforcers are peaks-qa-only, read pre-split lines when present and fall back
// to splitting the body, and report precise missing-marker text.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../../_setup/4dim-template.js';
import {
  lintQaGateguardPreflight,
  lintQaRuntimeContract
} from '../../../../../src/services/audit/enforcers/lint-qa-gateguard-and-runtime.js';
import type { SkillFile } from '../../../../../src/services/audit/enforcers/lint-style.js';

declareDimensions('tests/unit/services/audit/enforcers/lint-qa-gateguard-and-runtime.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

function skillFile(name: string, body: string, lines?: readonly string[]): SkillFile {
  return {
    name,
    path: `/skills/${name}/SKILL.md`,
    body,
    lines: lines ?? body.split(/\r?\n/)
  };
}

const ALL_RUNTIME_MARKERS = [
  '## Transition verification gates',
  'If Playwright MCP is unavailable, the LLM checks the page.',
  'When the target repository has openspec/, QA must read the change spec.'
].join('\n');

describe('(behavior) both enforcers ignore skills other than peaks-qa', () => {
  it('when the skill is peaks-rd, should return no gateguard or runtime hits', () => {
    // given: a non-peaks-qa skill with none of the required headings
    // when: both enforcers lint it
    // then: both return empty arrays
    const skill = skillFile('peaks-rd', 'just some body');

    expect(lintQaGateguardPreflight(skill)).toEqual([]);
    expect(lintQaRuntimeContract(skill)).toEqual([]);
  });
});

describe('(render) gateguard preflight hit shape and missing text', () => {
  it('when peaks-qa lacks the gateguard heading, should return the catalog hit', () => {
    // given: a peaks-qa skill body without the heading
    // when: lintQaGateguardPreflight lints it
    // then: it returns the declared hit with file, line and matched text
    const skill = skillFile('peaks-qa', '# peaks-qa\nNo heading here.');

    expect(lintQaGateguardPreflight(skill)).toEqual([
      {
        catalogId: 'rl-qa-gateguard-preflight-001',
        rule: 'peaks-qa SKILL.md must declare the `## Pre-flight: gateguard-fact-force conflict (BLOCKING)` section',
        file: '/skills/peaks-qa/SKILL.md',
        line: 1,
        matchedText: 'missing gateguard pre-flight heading'
      }
    ]);
  });

  it('when the heading appears in pre-split lines with mixed case and spacing, should pass', () => {
    // given: explicit lines carrying the heading case-insensitively
    // when: lintQaGateguardPreflight scans the lines
    // then: no hit is returned
    const skill = skillFile('peaks-qa', 'ignored body', [
      '# peaks-qa',
      'pre-flight:   GATEGUARD-FACT-FORCE CONFLICT'
    ]);

    expect(lintQaGateguardPreflight(skill)).toEqual([]);
  });

  it('when lines is empty, should fall back to splitting the body and find the heading', () => {
    // given: a peaks-qa skill whose lines array is empty but whose body contains the heading
    // when: lintQaGateguardPreflight falls back to body splitting
    // then: no hit is returned
    const skill = skillFile(
      'peaks-qa',
      '## Pre-flight: gateguard-fact-force conflict (BLOCKING)\nbody',
      []
    );

    expect(lintQaGateguardPreflight(skill)).toEqual([]);
  });

  it('when lines is empty and the body lacks the heading, should still report the hit', () => {
    // given: a peaks-qa skill with an empty lines array and no heading in the body
    // when: lintQaGateguardPreflight falls back to body splitting
    // then: the missing-heading hit is returned
    const skill = skillFile('peaks-qa', 'no heading in the body', []);

    expect(lintQaGateguardPreflight(skill)).toHaveLength(1);
  });
});

describe('(integration) runtime contract checks all three markers', () => {
  it('when all three markers are present, should return no hits', () => {
    // given: a peaks-qa skill containing transition, Playwright and OpenSpec markers
    // when: lintQaRuntimeContract lints it
    // then: it returns an empty hit list
    const skill = skillFile('peaks-qa', ALL_RUNTIME_MARKERS);

    expect(lintQaRuntimeContract(skill)).toEqual([]);
  });

  it('when no markers are present, should name all three missing markers in order', () => {
    // given: a peaks-qa skill containing none of the runtime contract markers
    // when: lintQaRuntimeContract lints it
    // then: the single hit lists all three missing markers in order
    const skill = skillFile('peaks-qa', '# peaks-qa\nbody');

    expect(lintQaRuntimeContract(skill)).toEqual([
      {
        catalogId: 'rl-qa-runtime-contract-001',
        rule: 'peaks-qa SKILL.md must declare the runtime contract (transition gates + Playwright MCP + OpenSpec integration)',
        file: '/skills/peaks-qa/SKILL.md',
        line: 1,
        matchedText:
          'missing markers: Transition verification gates, Playwright MCP unavailability handling, OpenSpec integration requirement'
      }
    ]);
  });

  it('when only the transition marker is present, should name only the other two missing markers', () => {
    // given: a peaks-qa skill with only the transition gates marker
    // when: lintQaRuntimeContract lints it
    // then: Playwright and OpenSpec are reported missing and transition is not
    const skill = skillFile('peaks-qa', '## Transition verification gates');

    expect(lintQaRuntimeContract(skill)[0]?.matchedText).toBe(
      'missing markers: Playwright MCP unavailability handling, OpenSpec integration requirement'
    );
  });

  it('when only transition is missing, should name transition alone', () => {
    // given: a peaks-qa skill with Playwright and OpenSpec markers but no transition marker
    // when: lintQaRuntimeContract lints it
    // then: only the transition marker is reported missing
    const skill = skillFile(
      'peaks-qa',
      'if playwright mcp is unavailable; when the target repository has openspec/'
    );

    expect(lintQaRuntimeContract(skill)[0]?.matchedText).toBe(
      'missing markers: Transition verification gates'
    );
  });

  it('when lines is empty, should fall back to body splitting for all markers', () => {
    // given: a peaks-qa skill with an empty lines array and all markers in the body
    // when: lintQaRuntimeContract falls back to body splitting
    // then: no hit is returned
    const skill = skillFile('peaks-qa', ALL_RUNTIME_MARKERS, []);

    expect(lintQaRuntimeContract(skill)).toEqual([]);
  });
});

describe('(a11y) marker text is readable to the skill author', () => {
  it('when the runtime contract fails, should quote the exact rule and file path', () => {
    // given: a peaks-qa skill missing the Playwright marker only
    // when: lintQaRuntimeContract lints it
    // then: the hit rule and file path are readable and name the missing marker
    const skill = skillFile(
      'peaks-qa',
      '## Transition verification gates\nwhen the target repository has openspec/'
    );
    const hit = lintQaRuntimeContract(skill)[0];

    expect(hit?.file).toBe('/skills/peaks-qa/SKILL.md');
    expect(hit?.rule).toContain('runtime contract');
    expect(hit?.matchedText).toBe('missing markers: Playwright MCP unavailability handling');
  });
});
