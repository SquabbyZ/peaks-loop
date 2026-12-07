/**
 * lint-reference-shape-helpers — the `ReferenceFile` shape and the two
 * primitives shared by the Theme H-P reference enforcers. Kept separate so
 * both enforcer modules can use them without importing each other.
 */
import type { LintHit } from './lint-style.js';

export interface ReferenceFile {
  readonly skill: string;
  readonly name: string;
  readonly path: string;
  readonly body: string;
  readonly lines: readonly string[];
}

export function findLine(lines: readonly string[], pattern: RegExp): number {
  for (let i = 0; i < lines.length; i += 1) {
    if (pattern.test(lines[i] ?? '')) return i + 1;
  }
  return -1;
}

export interface LintHitFields {
  readonly catalogId: string;
  readonly rule: string;
  readonly file: string;
  readonly line: number;
  readonly matchedText: string;
}

export function hit(fields: LintHitFields): LintHit {
  return fields;
}
