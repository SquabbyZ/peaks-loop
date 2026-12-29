// tests/unit/services/context/build-dispatch-system-prompt.ecc-coding.test.ts
//
// The composer's ECC coding block: rendered after Project stack and before
// Fresh context, and absent/null/empty stay byte-identical to the legacy shape.
//
// Dimensions covered:
//   - behavior: prompt contains / omits the ECC coding block

import { describe, expect, it } from 'vitest';
import { declareDimensions } from '../../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/services/context/build-dispatch-system-prompt.ecc-coding.test.ts',
  ['behavior'],
  [
    { dim: 'integration', reason: 'pure function, no fs / subprocess boundary' },
    { dim: 'render', reason: 'returns a string, no structured output surface' },
    { dim: 'a11y', reason: 'no user-visible text or exit code' }
  ]
);

import { buildDispatchSystemPrompt } from '~/src/services/context/build-dispatch-system-prompt';

const ECC_BLOCK =
  '## ECC coding capabilities (auto-selected)\n\n- Languages: typescript\n- Frameworks: react\n';
const FRESH_CONTEXT_BLOCK = '## Fresh context\n\n- use React 19\n';

describe('Scenario: behavior — ECC coding block injection', () => {
  it('when an ECC coding block is provided, should place it after Project stack and before Fresh context', () => {
    // given: a dispatch carrying memory, codegraph, project stack, ECC coding and fresh context
    const input = {
      taskTitle: 'rd',
      taskBody: 'TASK_BODY_SENTINEL',
      memoryBlock: {
        available: true,
        block: '## Project memory relevant to this task\n- * mem\n'
      },
      codegraphBlock: '## Codegraph structure\n\n- `src/` — 1 file\n',
      projectStackBlock: '## Project stack\n\n- Component library: Ant Design v5\n',
      eccCodingBlock: ECC_BLOCK,
      freshContextBlock: FRESH_CONTEXT_BLOCK
    };
    // when: the composer is invoked
    const out = buildDispatchSystemPrompt(input);
    // then: the ECC block sits after Project stack and before Fresh context
    const stackIdx = out.indexOf('## Project stack');
    const eccIdx = out.indexOf('## ECC coding capabilities (auto-selected)');
    const freshIdx = out.indexOf('## Fresh context');
    expect(stackIdx).toBeGreaterThanOrEqual(0);
    expect(eccIdx).toBeGreaterThan(stackIdx);
    expect(freshIdx).toBeGreaterThan(eccIdx);
    expect(out).toContain('- Languages: typescript');
  });

  it('when the ECC coding field is omitted, should keep the legacy prompt byte-identical', () => {
    // given: the legacy dispatch input
    const legacy = buildDispatchSystemPrompt({
      taskTitle: 'rd',
      taskBody: 'TASK_BODY_SENTINEL',
      memoryBlock: { available: false }
    });
    // when: the composer is invoked with no ECC coding field
    const out = buildDispatchSystemPrompt({
      taskTitle: 'rd',
      taskBody: 'TASK_BODY_SENTINEL',
      memoryBlock: { available: false }
    });
    // then: output equals the legacy shape and carries no ECC heading
    expect(out).toBe(legacy);
    expect(out).not.toContain('## ECC coding capabilities');
  });

  it('when the ECC coding field is null, should keep the legacy prompt byte-identical', () => {
    // given: the legacy dispatch input
    const legacy = buildDispatchSystemPrompt({
      taskTitle: 'rd',
      taskBody: 'TASK_BODY_SENTINEL',
      memoryBlock: { available: false }
    });
    // when: the composer is invoked with an explicit null block
    const out = buildDispatchSystemPrompt({
      taskTitle: 'rd',
      taskBody: 'TASK_BODY_SENTINEL',
      memoryBlock: { available: false },
      eccCodingBlock: null
    });
    // then: output is byte-identical to legacy
    expect(out).toBe(legacy);
    expect(out).not.toContain('## ECC coding capabilities');
  });

  it('when the ECC coding field is an empty string, should render no block', () => {
    // given: the legacy dispatch input
    const legacy = buildDispatchSystemPrompt({
      taskTitle: 'rd',
      taskBody: 'TASK_BODY_SENTINEL',
      memoryBlock: { available: false }
    });
    // when: the composer is invoked with an empty string block
    const out = buildDispatchSystemPrompt({
      taskTitle: 'rd',
      taskBody: 'TASK_BODY_SENTINEL',
      memoryBlock: { available: false },
      eccCodingBlock: ''
    });
    // then: output is byte-identical to legacy (no dangling blank block)
    expect(out).toBe(legacy);
    expect(out).not.toContain('## ECC coding capabilities');
  });
});
