// tests/unit/services/classify/classify-service.test.ts
//
// Behavior coverage for the L1a task classification service: heuristic signal
// detection, conservatism promotion/demotion, user override, rationale text,
// and the audit entry shape.
//
// Dimensions covered: behavior (level decisions, gate sets, override, clock),
// a11y (rationale / override reason text).
// Omitted: render (returns structured objects, not rendered output),
// integration (pure function with an injectable clock and no fs/network).

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { classifyTask } from '../../../../src/services/classify/classify-service.js';
import {
  TASK_LEVELS,
  TASK_LEVEL_GATE_SETS,
  type ClassifySignals,
  type TaskLevel
} from '../../../../src/services/classify/classify-types.js';

declareDimensions(
  'tests/unit/services/classify/classify-service.test.ts',
  ['behavior', 'a11y'],
  [
    { dim: 'render', reason: 'returns typed classification objects, not rendered output' },
    { dim: 'integration', reason: 'pure function with clock injection and no fs/network boundary' }
  ]
);

function signals(overrides: Partial<ClassifySignals> = {}): ClassifySignals {
  return {
    filesChanged: 1,
    linesChanged: 1,
    touchesDependencies: false,
    touchesMigrationScripts: false,
    isPureRefactor: false,
    keywords: [],
    ...overrides
  };
}

describe('behavior — heuristic level detection', () => {
  it('when migration scripts are touched, should classify as migration even for a tiny diff', () => {
    // given: a one-file diff that touches migration scripts
    // when: the task is classified with default conservatism
    // then: migration wins over every other rule
    const result = classifyTask(
      {
        signals: signals({ touchesMigrationScripts: true, filesChanged: 1, linesChanged: 1 }),
        conservatism: 'default'
      },
      10,
      100
    );
    expect(result.level).toBe('migration');
    expect(result.gateSet).toEqual(TASK_LEVEL_GATE_SETS.migration);
  });

  it('when dependencies are touched with a migration keyword, should classify as migration', () => {
    // given: dependency changes plus a schema keyword in mixed case
    // when: the task is classified
    // then: the migration keyword branch yields migration
    const result = classifyTask({
      signals: signals({ touchesDependencies: true, keywords: ['SCHEMA'] }),
      conservatism: 'default'
    });
    expect(result.level).toBe('migration');
    expect(result.rationale).toContain('touches dependencies');
    expect(result.rationale).toContain('keywords: SCHEMA');
  });

  it('when dependencies are touched without a migration keyword, should still classify as migration', () => {
    // given: dependency changes with an unrelated keyword
    // when: the task is classified
    // then: dependency changes alone trigger migration
    const result = classifyTask({
      signals: signals({ touchesDependencies: true, keywords: ['fix'] }),
      conservatism: 'default'
    });
    expect(result.level).toBe('migration');
  });

  it('when a pure refactor exceeds 50 lines without dependencies, should classify as refactor', () => {
    // given: a pure refactor above the line threshold and no dependency touch
    // when: the task is classified
    // then: the refactor threshold branch wins
    const result = classifyTask({
      signals: signals({ touchesDependencies: false, isPureRefactor: true, linesChanged: 51 }),
      conservatism: 'default'
    });
    expect(result.level).toBe('refactor');
    expect(result.rationale).toContain('pure refactor (no behavior change)');
  });

  it('when a refactor keyword is present with a pure refactor under 50 lines, should classify as refactor', () => {
    // given: a small change marked pure refactor with a rename keyword
    // when: the task is classified
    // then: the keyword plus refactor flag yields refactor
    const result = classifyTask({
      signals: signals({
        touchesDependencies: false,
        isPureRefactor: true,
        linesChanged: 10,
        keywords: ['Rename']
      }),
      conservatism: 'default'
    });
    expect(result.level).toBe('refactor');
  });

  it('when a refactor keyword is present without a pure refactor, should not classify as refactor', () => {
    // given: a tiny non-refactor diff carrying a rename keyword
    // when: the task is classified
    // then: the refactor keyword is ignored and the small diff becomes typo
    const result = classifyTask({
      signals: signals({
        isPureRefactor: false,
        filesChanged: 1,
        linesChanged: 1,
        keywords: ['rename']
      }),
      conservatism: 'default'
    });
    expect(result.level).toBe('typo');
  });

  it('when a pure refactor is under the line threshold with no keyword, should fall through to the small-diff rule', () => {
    // given: a pure refactor of 1 file and 1 line with no keywords
    // when: the task is classified
    // then: refactor checks fail and the tiny diff becomes typo
    const result = classifyTask({
      signals: signals({ touchesDependencies: false, isPureRefactor: true, linesChanged: 1 }),
      conservatism: 'default'
    });
    expect(result.level).toBe('typo');
  });

  it('when files reach the feature threshold, should classify as feature', () => {
    // given: exactly the configured file threshold with one line changed
    // when: the task is classified with custom thresholds
    // then: reaching the file threshold yields feature
    const result = classifyTask(
      {
        signals: signals({ filesChanged: 2, linesChanged: 1, keywords: [] }),
        conservatism: 'default'
      },
      2,
      100
    );
    expect(result.level).toBe('feature');
    expect(result.gateSet).toEqual(TASK_LEVEL_GATE_SETS.feature);
  });

  it('when lines reach the feature threshold, should classify as feature', () => {
    // given: one file but enough lines to hit the line threshold
    // when: the task is classified
    // then: reaching the line threshold yields feature
    const result = classifyTask({
      signals: signals({ filesChanged: 1, linesChanged: 100, keywords: [] }),
      conservatism: 'default'
    });
    expect(result.level).toBe('feature');
  });

  it('when a fix keyword appears on a small diff, should classify as bug before the typo rule', () => {
    // given: a one-file diff with an uppercase FIX keyword below feature thresholds
    // when: the task is classified
    // then: the bug keyword check runs before the typo rule
    const result = classifyTask({
      signals: signals({ filesChanged: 1, linesChanged: 1, keywords: ['FIX'] }),
      conservatism: 'default'
    });
    expect(result.level).toBe('bug');
    expect(result.gateSet).toEqual(TASK_LEVEL_GATE_SETS.bug);
  });

  it('when a diff exceeds the typo limits with no keywords, should default to bug', () => {
    // given: four files and ten lines with no keywords or refactor markers
    // when: the task is classified
    // then: no rule matches and the default bug level is returned
    const result = classifyTask({
      signals: signals({ filesChanged: 4, linesChanged: 10, keywords: [] }),
      conservatism: 'default'
    });
    expect(result.level).toBe('bug');
  });

  it('when a diff has few files but more than five lines, should default to bug', () => {
    // given: three files and six lines with no keywords
    // when: the task is classified
    // then: the line limit of the typo rule prevents typo and the default bug applies
    const result = classifyTask({
      signals: signals({ filesChanged: 3, linesChanged: 6, keywords: [] }),
      conservatism: 'default'
    });
    expect(result.level).toBe('bug');
  });

  it('when a diff has three files and five lines, should classify as typo at the boundary', () => {
    // given: exactly the typo boundary of three files and five lines
    // when: the task is classified
    // then: both inclusive comparisons yield typo
    const result = classifyTask({
      signals: signals({ filesChanged: 3, linesChanged: 5, keywords: [] }),
      conservatism: 'default'
    });
    expect(result.level).toBe('typo');
    expect(result.gateSet).toEqual(TASK_LEVEL_GATE_SETS.typo);
  });
});

describe('behavior — conservatism modifier', () => {
  it('when conservatism is strict, should promote the level by one', () => {
    // given: a typo diff classified under strict conservatism
    // when: the task is classified
    // then: the level is promoted from typo to bug
    const result = classifyTask({
      signals: signals({ filesChanged: 1, linesChanged: 1, keywords: [] }),
      conservatism: 'strict'
    });
    expect(result.level).toBe('bug');
  });

  it('when conservatism is strict on the top level, should cap at migration', () => {
    // given: a migration diff classified under strict conservatism
    // when: the task is classified
    // then: the promoted index is clamped to the last level
    const result = classifyTask({
      signals: signals({ touchesMigrationScripts: true }),
      conservatism: 'strict'
    });
    expect(result.level).toBe('migration');
  });

  it('when conservatism is lax, should demote the level by one', () => {
    // given: a default bug diff classified under lax conservatism
    // when: the task is classified
    // then: the level is demoted from bug to typo
    const result = classifyTask({
      signals: signals({ filesChanged: 4, linesChanged: 10, keywords: [] }),
      conservatism: 'lax'
    });
    expect(result.level).toBe('typo');
  });

  it('when conservatism is lax on the bottom level, should floor at typo', () => {
    // given: a typo diff classified under lax conservatism
    // when: the task is classified
    // then: the demoted index is clamped at typo
    const result = classifyTask({
      signals: signals({ filesChanged: 1, linesChanged: 1, keywords: [] }),
      conservatism: 'lax'
    });
    expect(result.level).toBe('typo');
  });

  it('when conservatism is default, should leave the heuristic level unchanged', () => {
    // given: a feature-sized diff classified under default conservatism
    // when: the task is classified
    // then: the heuristic level is kept as-is
    const result = classifyTask({
      signals: signals({ filesChanged: 10, linesChanged: 10, keywords: [] }),
      conservatism: 'default'
    });
    expect(result.level).toBe('feature');
  });

  it('when strict conservatism promotes each heuristic level, should walk the full ladder', () => {
    // given: one representative signal set for each of the five heuristic levels
    // when: all are classified with strict conservatism
    // then: each moves to the next level in TASK_LEVELS order or caps at migration
    const seeds: Array<{ label: TaskLevel; input: ClassifySignals }> = [
      { label: 'typo', input: signals({ filesChanged: 1, linesChanged: 1 }) },
      { label: 'bug', input: signals({ filesChanged: 4, linesChanged: 10 }) },
      { label: 'feature', input: signals({ filesChanged: 10, linesChanged: 10 }) },
      {
        label: 'refactor',
        input: signals({ touchesDependencies: false, isPureRefactor: true, linesChanged: 51 })
      },
      { label: 'migration', input: signals({ touchesMigrationScripts: true }) }
    ];
    const expected: Record<TaskLevel, TaskLevel> = {
      typo: 'bug',
      bug: 'feature',
      feature: 'refactor',
      refactor: 'migration',
      migration: 'migration'
    };
    expect(TASK_LEVELS).toHaveLength(seeds.length);
    for (const seed of seeds) {
      const result = classifyTask({ signals: seed.input, conservatism: 'strict' });
      expect(result.level).toBe(expected[seed.label]);
    }
  });
});

describe('behavior — override and audit surface', () => {
  it('when an override is supplied, should force the override level and bypass conservatism', () => {
    // given: a migration diff with an override forcing typo under strict conservatism
    // when: the task is classified
    // then: the forced level wins and the rationale reports the override
    const result = classifyTask({
      signals: signals({ touchesMigrationScripts: true, filesChanged: 20, linesChanged: 500 }),
      conservatism: 'strict',
      override: { level: 'typo', reason: 'user asked for a hotfix lane' }
    });
    expect(result.level).toBe('typo');
    expect(result.rationale).toBe('level forced via override');
    expect(result.audit.overrideApplied).toBe(true);
    expect(result.audit.reason).toBe('user asked for a hotfix lane');
    expect(result.audit.output).toBe('typo');
    expect(result.audit.conservatism).toBe('strict');
    expect(result.gateSet.level).toBe('typo');
  });

  it('when no override is supplied, should record the rationale as the audit reason', () => {
    // given: a diff with every descriptive signal enabled
    // when: the task is classified
    // then: the rationale lists counts and every present signal, and mirrors the audit reason
    const result = classifyTask({
      signals: signals({
        filesChanged: 3,
        linesChanged: 20,
        touchesMigrationScripts: true,
        touchesDependencies: true,
        isPureRefactor: true,
        keywords: ['migrate', 'order']
      }),
      conservatism: 'default'
    });
    expect(result.rationale).toContain('3 file(s), 20 line(s)');
    expect(result.rationale).toContain('touches migration scripts');
    expect(result.rationale).toContain('touches dependencies');
    expect(result.rationale).toContain('pure refactor (no behavior change)');
    expect(result.rationale).toContain('keywords: migrate, order');
    expect(result.rationale).toContain('→ migration');
    expect(result.audit.reason).toBe(result.rationale);
    expect(result.audit.overrideApplied).toBe(false);
    expect(result.audit.inputs).toEqual(result.signals);
  });

  it('when no keywords or signals are present, should keep the rationale free of signal clauses', () => {
    // given: a diff with no keywords and no special signals
    // when: the task is classified
    // then: the rationale only reports counts and the final level
    const result = classifyTask({
      signals: signals({ filesChanged: 4, linesChanged: 10, keywords: [] }),
      conservatism: 'default'
    });
    expect(result.rationale).toBe('4 file(s), 10 line(s); → bug');
  });

  it('when a custom clock is supplied, should stamp the audit entry with its value', () => {
    // given: an injected clock returning a fixed timestamp
    // when: the task is classified
    // then: the audit timestamp equals the injected value
    const result = classifyTask({
      signals: signals(),
      conservatism: 'default',
      clock: () => '2026-12-22T00:00:00.000Z'
    });
    expect(result.audit.timestamp).toBe('2026-12-22T00:00:00.000Z');
  });

  it('when no clock is supplied, should stamp the audit entry with an ISO timestamp', () => {
    // given: no injected clock
    // when: the task is classified
    // then: the audit timestamp parses as a valid date
    const result = classifyTask({ signals: signals(), conservatism: 'default' });
    expect(Number.isNaN(Date.parse(result.audit.timestamp))).toBe(false);
  });

  it('when classification returns, should echo the input signals and level gate set', () => {
    // given: explicit signals and a strict conservatism
    // when: the task is classified
    // then: the result exposes the same signal object and matching gate set
    const input = signals({ filesChanged: 10, linesChanged: 10 });
    const result = classifyTask({ signals: input, conservatism: 'default' });
    expect(result.signals).toBe(input);
    expect(result.gateSet).toBe(TASK_LEVEL_GATE_SETS[result.level]);
  });
});
