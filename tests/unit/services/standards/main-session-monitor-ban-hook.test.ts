// tests/unit/services/standards/main-session-monitor-ban-hook.test.ts
//
// Behavior coverage for the PreToolUse guard that rejects Edit/Write calls
// introducing a new import of the legacy main-session-monitor module: tool
// gating, file-path exemptions, new_string/content selection, the forbidden
// import matcher and the denial reason text.
//
// Dimensions covered: behavior, a11y (human-readable denial reason).
// Omitted:
//   - integration: pure predicate over an input object; no fs/process edge
//   - render: returns a decision object, no rendered artifact

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  checkMainSessionMonitorImport,
  type MainSessionMonitorBanDecision,
  type MainSessionMonitorBanInput
} from '../../../../src/services/standards/main-session-monitor-ban-hook.js';

declareDimensions(
  'tests/unit/services/standards/main-session-monitor-ban-hook.test.ts',
  ['behavior', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'pure predicate over an input object; no filesystem or process edge'
    },
    { dim: 'render', reason: 'returns a decision object; no rendered output' }
  ]
);

function decide(input: MainSessionMonitorBanInput): MainSessionMonitorBanDecision {
  return checkMainSessionMonitorImport(input);
}

describe('behavior — tool and path gating', () => {
  it('when the tool is not Edit or Write, should allow without inspecting content', () => {
    // given: Bash, Read and missing tool names with forbidden-looking new_string text
    // when: each input is checked
    // then: non-Edit/Write tools are all allowed
    const forbidden = "import { detectIdeFromEnv } from './main-session-monitor.js';";
    for (const tool of ['Bash', 'Read', undefined]) {
      const input: MainSessionMonitorBanInput =
        tool === undefined
          ? { tool_input: { file_path: 'src/app.ts', new_string: forbidden } }
          : { tool_name: tool, tool_input: { file_path: 'src/app.ts', new_string: forbidden } };
      expect(decide(input)).toEqual({ allowed: true });
    }
  });

  it('when file_path is missing or empty, should allow Edit and Write', () => {
    // given: Edit/Write inputs without a usable file_path
    // when: each is checked
    // then: both are allowed because no target path can be identified
    const forbidden = "import { detectIdeFromEnv } from './main-session-monitor.js';";
    expect(decide({ tool_name: 'Edit', tool_input: { new_string: forbidden } })).toEqual({
      allowed: true
    });
    expect(
      decide({ tool_name: 'Write', tool_input: { file_path: '', content: forbidden } })
    ).toEqual({ allowed: true });
  });

  it('when the target is main-session-monitor.ts itself, should allow on either separator', () => {
    // given: the legacy module path written with forward and backward separators
    // when: Edit/Write edits that file with a forbidden import
    // then: the module is exempt so it can be maintained or removed
    const forbidden = "import { IdeKind } from './main-session-monitor.js';";
    for (const filePath of [
      'src/services/context/main-session-monitor.ts',
      'src\\services\\context\\main-session-monitor.ts'
    ]) {
      expect(
        decide({ tool_name: 'Edit', tool_input: { file_path: filePath, new_string: forbidden } })
      ).toEqual({ allowed: true });
    }
  });
});

describe('behavior — forbidden import matcher', () => {
  it('when an Edit adds any banned symbol import, should deny with the guidance reason', () => {
    // given: Edit new_string values importing each banned symbol with or without .js and either quote
    // when: each is checked against a non-exempt path
    // then: every variant is denied with the exact reason text
    const snippets = [
      "import { detectIdeFromEnv } from './main-session-monitor';",
      'import { other, IdeKind } from "../main-session-monitor.js";',
      'import {IDE_KINDS} from "pkg/main-session-monitor";',
      'import {\n  isIdeKind\n} from "./main-session-monitor.js";'
    ];
    for (const newString of snippets) {
      expect(
        decide({
          tool_name: 'Edit',
          tool_input: { file_path: 'src/app.ts', new_string: newString }
        })
      ).toEqual({
        allowed: false,
        reason:
          'Import IDE detection from services/context/ide-detect.ts; main-session-monitor.ts is legacy-only.'
      });
    }
  });

  it('when a Write content adds a banned symbol import, should deny', () => {
    // given: a Write call whose content contains a forbidden import
    // when: checked
    // then: the Write is denied
    expect(
      decide({
        tool_name: 'Write',
        tool_input: {
          file_path: 'src/feature/new-file.ts',
          content: "const x = 1;\nimport { detectIdeFromEnv } from './main-session-monitor.js';"
        }
      })
    ).toMatchObject({
      allowed: false,
      reason:
        'Import IDE detection from services/context/ide-detect.ts; main-session-monitor.ts is legacy-only.'
    });
  });

  it('when the import is unrelated or uses another module, should allow', () => {
    // given: three safe new_string values: a different symbol, a different module and an export
    // when: each Edit is checked
    // then: none of them match the forbidden import shape
    const safe = [
      "import { somethingElse } from './main-session-monitor.js';",
      "import { detectIdeFromEnv } from './ide-detect.js';",
      "export { detectIdeFromEnv } from './main-session-monitor.js';"
    ];
    for (const newString of safe) {
      expect(
        decide({
          tool_name: 'Edit',
          tool_input: { file_path: 'src/app.ts', new_string: newString }
        })
      ).toEqual({ allowed: true });
    }
  });

  it('when only content carries the import and new_string is absent, should deny from content', () => {
    // given: an Edit with content but no new_string (e.g. whole-file replacement)
    // when: checked
    // then: the content fallback is inspected and denied
    expect(
      decide({
        tool_name: 'Edit',
        tool_input: {
          file_path: 'src/app.ts',
          content: "import { IdeKind } from './main-session-monitor';"
        }
      }).allowed
    ).toBe(false);
  });

  it('when new_string is present and safe, should ignore forbidden content', () => {
    // given: a safe new_string and a content field that contains a forbidden import
    // when: checked
    // then: new_string takes precedence so the edit is allowed
    expect(
      decide({
        tool_name: 'Edit',
        tool_input: {
          file_path: 'src/app.ts',
          content: "import { detectIdeFromEnv } from './main-session-monitor.js';",
          new_string: 'const safe = 1;'
        }
      })
    ).toEqual({ allowed: true });
  });

  it('when neither new_string nor content is present, should treat the candidate as empty', () => {
    // given: an Edit with only a file path
    // when: checked
    // then: the empty fallback is allowed
    expect(decide({ tool_name: 'Edit', tool_input: { file_path: 'src/app.ts' } })).toEqual({
      allowed: true
    });
  });
});

describe('a11y — denial reason', () => {
  it('when denied, should point the author at ide-detect.ts and name the legacy module', () => {
    // given: a forbidden import in an Edit
    // when: the decision is produced
    // then: the reason names both the replacement and the legacy file
    const decision = decide({
      tool_name: 'Edit',
      tool_input: {
        file_path: 'src/app.ts',
        new_string: "import { detectIdeFromEnv } from './main-session-monitor.js';"
      }
    });

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain('services/context/ide-detect.ts');
    expect(decision.reason).toContain('main-session-monitor.ts is legacy-only');
  });
});
