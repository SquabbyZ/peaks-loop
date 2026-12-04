/**
 * The slice-declaration store.
 *
 * One document per rid under `.peaks/control/slices/<rid>.json`: the declared
 * slice plus its current setpoint and the setpoint history a re-declaration
 * appends. A document written before setpoints existed has no setpoint key; it
 * reads back as `{ kind: 'unset' }` rather than throwing, so an old declaration
 * stays usable as evidence.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import {
  validateSliceDeclaration,
  type SetpointRef,
  type SliceDeclaration
} from './slice-declaration.js';
import { parseSetpointHistory, parseSetpointRef } from './slice-setpoint.js';

const SAFE_RID = /^[A-Za-z0-9._-]+$/;

export interface StoredSliceDeclaration {
  readonly declaration: SliceDeclaration;
  readonly setpointHistory: readonly SetpointRef[];
}

export function sliceDeclarationPath(projectRoot: string, rid: string): string {
  return join(projectRoot, '.peaks', 'control', 'slices', `${rid}.json`);
}

function isSafeRid(rid: string): boolean {
  return SAFE_RID.test(rid) && rid !== '.' && rid !== '..';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

type ReadResult = { readonly ok: true; readonly text: string } | { readonly ok: false };
type JsonResult = { readonly ok: true; readonly value: unknown } | { readonly ok: false };

function readDeclarationFile(filePath: string): ReadResult {
  let text: string;
  try {
    text = readFileSync(filePath, 'utf8');
  } catch {
    return { ok: false };
  }
  return { ok: true, text };
}

function parseJson(text: string): JsonResult {
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    return { ok: false };
  }
  return { ok: true, value };
}

/** Parse a stored document; malformed documents are not declarations. */
export function parseStoredSliceDeclaration(raw: unknown): StoredSliceDeclaration | undefined {
  if (!isRecord(raw)) return undefined;
  const base = validateSliceDeclaration(raw);
  if (!base.ok) return undefined;
  return {
    declaration: { ...base.value, setpoint: parseSetpointRef(raw.setpoint) },
    setpointHistory: parseSetpointHistory(raw.setpointHistory)
  };
}

/** The stored declaration for a rid, or `undefined` when none is readable. */
export function readStoredSliceDeclaration(
  projectRoot: string,
  rid: string
): StoredSliceDeclaration | undefined {
  if (!isSafeRid(rid)) return undefined;
  const read = readDeclarationFile(sliceDeclarationPath(projectRoot, rid));
  if (!read.ok) return undefined;
  const parsed = parseJson(read.text);
  if (!parsed.ok) return undefined;
  return parseStoredSliceDeclaration(parsed.value);
}

/** Write a declaration and its history; the rid was validated by the CLI. */
export function writeStoredSliceDeclaration(
  projectRoot: string,
  rid: string,
  declaration: SliceDeclaration,
  setpointHistory: readonly SetpointRef[]
): void {
  if (!isSafeRid(rid)) throw new Error(`rid must be a safe path segment: ${rid}`);
  const filePath = sliceDeclarationPath(projectRoot, rid);
  mkdirSync(dirname(filePath), { recursive: true });
  const document = { ...declaration, setpointHistory };
  writeFileSync(filePath, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
}
