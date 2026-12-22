// tests/unit/services/design/component-capabilities-branches.test.ts
//
// Branch coverage for the component-capabilities validator and reader: every
// malformed shape (entrypoint, props, roles, tokens, name, entry, top-level),
// empty declared entrypoint lists, and the filesystem outcomes (missing,
// oversize, invalid JSON, non-object JSON, filtered entrypoints).
//
// Dimensions covered:
//   - behavior:    shape validation for valid, absent, and malformed manifests
//   - integration: reading `design/paved-road.json` under temp design roots
//   - a11y:        failure codes and messages name the offending field
// Omitted:
//   - render: the module returns verdict objects, never formatted output

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  readComponentCapabilities,
  validateComponentCapabilities
} from '../../../../src/services/design/component-capabilities.js';
import { MAX_SOURCE_BYTES } from '../../../../src/services/design/file-cap.js';

declareDimensions(
  'tests/unit/services/design/component-capabilities-branches.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the module returns verdict objects and prints nothing' }]
);

const roots: string[] = [];
const ENTRYPOINT = '@/ui/button';

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function designRootWithFile(content: string | Buffer): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-capabilities-branches-'));
  roots.push(root);
  const designRoot = join(root, 'design');
  mkdirSync(designRoot, { recursive: true });
  writeFileSync(join(designRoot, 'paved-road.json'), content);
  return designRoot;
}

function failureOf(
  value: unknown,
  entrypoints: readonly string[] = [ENTRYPOINT]
): {
  code?: string;
  message: string;
} {
  const verdict = validateComponentCapabilities(value, entrypoints);
  expect(verdict.ok).toBe(false);
  if (verdict.ok) throw new Error('expected a failure verdict');
  return { code: verdict.failure.code, message: verdict.failure.message };
}

function readerFailureOf(designRoot: string): { code?: string; message: string } {
  const verdict = readComponentCapabilities(designRoot);
  expect(verdict.ok).toBe(false);
  if (verdict.ok) throw new Error('expected a failure verdict');
  return { code: verdict.failure.code, message: verdict.failure.message };
}

describe('Scenario: behavior — entry validation branches', () => {
  it('when an entrypoint is not a non-empty string, should refuse it', () => {
    // given: entrypoint values that are missing, non-string, empty, or blank
    // when: each is validated
    // then: the refusal names the component and the non-empty string rule
    const values: unknown[] = [undefined, null, 5, '', '   '];
    for (const entrypoint of values) {
      const failure = failureOf({ Button: { entrypoint, props: {} } });
      expect(failure.code, String(entrypoint)).toBe('DESIGN_CAPABILITIES_INVALID');
      expect(failure.message).toBe('Button entrypoint is not a non-empty string');
    }
  });

  it('when no entrypoints are declared, should name that in the unknown-entrypoint message', () => {
    // given: a well-shaped entrypoint but an empty declared entrypoint list
    // when: the entrypoint membership is checked
    // then: the refusal says none were declared
    const failure = failureOf({ Button: { entrypoint: ENTRYPOINT, props: {} } }, []);
    expect(failure.code).toBe('DESIGN_CAPABILITIES_UNKNOWN_ENTRYPOINT');
    expect(failure.message).toBe(
      'Button entrypoint "@/ui/button" is not one of componentEntrypoints (none declared)'
    );
  });

  it('when declared entrypoints exist, should list them in the unknown-entrypoint message', () => {
    // given: a component entrypoint absent from a two-item declared list
    // when: the entrypoint membership is checked
    // then: the message lists the declared entrypoints in order
    const failure = failureOf({ Button: { entrypoint: '@/ui/link', props: {} } }, [
      '@/ui/button',
      '@/ui/card'
    ]);
    expect(failure.code).toBe('DESIGN_CAPABILITIES_UNKNOWN_ENTRYPOINT');
    expect(failure.message).toContain('(@/ui/button, @/ui/card)');
  });

  it('when props is not a plain object, should refuse it', () => {
    // given: props values that are null, a string, an array, and a number
    // when: each entry is validated with a valid entrypoint
    // then: props is refused as a keyed object
    const values: unknown[] = [null, 'variant', ['primary'], 7];
    for (const props of values) {
      const failure = failureOf({ Button: { entrypoint: ENTRYPOINT, props } });
      expect(failure.code, String(props)).toBe('DESIGN_CAPABILITIES_INVALID');
      expect(failure.message).toBe('Button props is not an object keyed by prop name');
    }
  });

  it('when a prop allowed-values list contains invalid entries, should refuse it', () => {
    // given: prop value arrays with a non-array, a number, a blank, and null
    // when: each props object is validated
    // then: the offending prop path is named
    const values: unknown[] = ['primary', [1], [' '], null];
    for (const variant of values) {
      const failure = failureOf({
        Button: { entrypoint: ENTRYPOINT, props: { variant } }
      });
      expect(failure.code, JSON.stringify(variant)).toBe('DESIGN_CAPABILITIES_INVALID');
      expect(failure.message).toBe('Button props.variant is not a string array');
    }
  });

  it('when roles is present but not a non-empty string array, should refuse it', () => {
    // given: roles values that are a bare string, blank entry, number entry, or null
    // when: each role value is validated
    // then: the roles refusal is reported
    const values: unknown[] = ['button', [' '], [1], null];
    for (const roles of values) {
      const failure = failureOf({ Button: { entrypoint: ENTRYPOINT, props: {}, roles } });
      expect(failure.code, JSON.stringify(roles)).toBe('DESIGN_CAPABILITIES_INVALID');
      expect(failure.message).toBe('Button roles is not a string array of non-empty strings');
    }
  });

  it('when tokens is present but not a non-empty string array, should refuse it', () => {
    // given: tokens values that are a bare string, number entry, blank, or null
    // when: each token value is validated
    // then: the tokens refusal is reported after roles passes
    const values: unknown[] = ['--color', [1], [' '], null];
    for (const tokens of values) {
      const failure = failureOf({ Button: { entrypoint: ENTRYPOINT, props: {}, tokens } });
      expect(failure.code, JSON.stringify(tokens)).toBe('DESIGN_CAPABILITIES_INVALID');
      expect(failure.message).toBe('Button tokens is not a string array');
    }
  });

  it('when a component name is blank or an entry is not an object, should refuse it', () => {
    // given: blank component names and non-object entries
    // when: each shape is validated
    // then: the entry is refused as not an object
    const blankName = failureOf({ '   ': { entrypoint: ENTRYPOINT, props: {} } });
    const entries: unknown[] = [null, 'x', [], 5];
    for (const entry of entries) {
      const failure = failureOf({ Button: entry });
      expect(failure.code, String(entry)).toBe('DESIGN_CAPABILITIES_INVALID');
      expect(failure.message).toBe('Button is not an object');
    }
    expect(blankName.code).toBe('DESIGN_CAPABILITIES_INVALID');
    expect(blankName.message).toBe('a component name is empty');
  });

  it('when an entry carries several unknown keys, should list them in the refusal', () => {
    // given: a component entry with two misspelled keys
    // when: the entry keys are checked
    // then: both unknown keys are named in order
    const failure = failureOf({
      Button: { entrypoint: ENTRYPOINT, props: {}, variant: [], color: [] }
    });
    expect(failure.code).toBe('DESIGN_CAPABILITIES_INVALID');
    expect(failure.message).toBe('Button has unknown key(s): variant, color');
  });

  it('when fields are valid, should trim the name and carry roles and tokens', () => {
    // given: a component whose name has surrounding spaces and both optional lists
    // when: the manifest is validated
    // then: the trimmed key and copied optional lists are preserved
    const verdict = validateComponentCapabilities(
      {
        ' Button ': { entrypoint: ENTRYPOINT, props: { variant: [] }, roles: [], tokens: ['--x'] }
      },
      [ENTRYPOINT]
    );
    expect(verdict).toEqual({
      ok: true,
      capabilities: {
        Button: { entrypoint: ENTRYPOINT, props: { variant: [] }, roles: [], tokens: ['--x'] }
      }
    });
  });

  it('when the section value is absent, null, or a non-object, should handle each shape', () => {
    // given: undefined and null as "absent", plus arrays and primitives
    // when: each top-level value is validated
    // then: absent values read as no filtering while other non-objects are refused
    expect(validateComponentCapabilities(undefined, [ENTRYPOINT])).toEqual({
      ok: true,
      capabilities: null
    });
    expect(validateComponentCapabilities(null, [ENTRYPOINT])).toEqual({
      ok: true,
      capabilities: null
    });
    for (const value of [[], 'x', 3, true]) {
      const failure = failureOf(value);
      expect(failure.code, String(value)).toBe('DESIGN_CAPABILITIES_INVALID');
      expect(failure.message).toBe('componentCapabilities is not an object');
    }
  });
});

describe('Scenario: integration — paved-road.json reading branches', () => {
  it('when paved-road.json is missing, should return ok with no capabilities', () => {
    // given: a design root that has no paved-road.json
    // when: the reader runs
    // then: absence is the documented no-filtering contract
    const root = mkdtempSync(join(tmpdir(), 'peaks-capabilities-missing-'));
    roots.push(root);
    const verdict = readComponentCapabilities(join(root, 'design'));
    expect(verdict).toEqual({ ok: true, capabilities: null });
  });

  it('when paved-road.json exceeds the source cap, should refuse with the measured size', () => {
    // given: a contract file one byte over the cap
    // when: the reader runs
    // then: the refusal names both the measured size and the cap
    const bytes = MAX_SOURCE_BYTES + 10;
    const designRoot = designRootWithFile(Buffer.alloc(bytes, 0x61));
    const failure = readerFailureOf(designRoot);
    expect(failure.code).toBe('DESIGN_CAPABILITIES_INVALID');
    expect(failure.message).toContain(`${bytes} bytes`);
    expect(failure.message).toContain(`${MAX_SOURCE_BYTES}-byte cap`);
  });

  it('when paved-road.json is invalid JSON, should refuse by name', () => {
    // given: a truncated JSON contract
    // when: the reader runs
    // then: the parse failure is reported as invalid JSON
    const designRoot = designRootWithFile('{ "componentCapabilities": ');
    const failure = readerFailureOf(designRoot);
    expect(failure.code).toBe('DESIGN_CAPABILITIES_INVALID');
    expect(failure.message).toBe('design/paved-road.json is not valid JSON');
  });

  it('when the parsed JSON is not an object, should read as no capabilities', () => {
    // given: valid JSON values that are arrays, null, or strings
    // when: the reader runs
    // then: a non-object document has no capabilities section
    for (const content of ['[]', 'null', '"text"']) {
      const designRoot = designRootWithFile(content);
      const verdict = readComponentCapabilities(designRoot);
      expect(verdict, content).toEqual({ ok: true, capabilities: null });
    }
  });

  it('when componentEntrypoints contains non-strings, should filter them before validation', () => {
    // given: a manifest with a valid entrypoint alongside a non-string entry
    // when: the reader validates the manifest
    // then: the string entrypoint survives and the capability is accepted
    const designRoot = designRootWithFile(
      JSON.stringify({
        componentEntrypoints: [ENTRYPOINT, 5, null],
        componentCapabilities: { Button: { entrypoint: ENTRYPOINT, props: { variant: [] } } }
      })
    );
    const verdict = readComponentCapabilities(designRoot);
    expect(verdict).toEqual({
      ok: true,
      capabilities: {
        Button: { entrypoint: ENTRYPOINT, props: { variant: [] } }
      }
    });
  });
});
