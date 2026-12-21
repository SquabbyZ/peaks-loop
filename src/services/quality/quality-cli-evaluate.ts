/**
 * Expectation rendering and comparison for the CLI quality check. Each stream
 * is judged on its own: stdout substrings and JSON path, stdout forbiddens,
 * stderr substrings and emptiness, and an exact exit code.
 */

import { asComparable, resolveJsonPath } from './quality-side-effects-path.js';
import { boundOutput } from './quality-side-effects-redact.js';
import type { QualityCliExpect } from './quality-cli-types.js';

// eslint-disable-next-line no-magic-numbers -- excerpt length in evidence
const EXCERPT_MAX_CHARS = 400;

type JsonParse = { readonly ok: true; readonly value: unknown } | { readonly ok: false };

function parseJson(text: string): JsonParse {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    void error;
    return { ok: false };
  }
}

export function expectationsOf(expect: QualityCliExpect): string[] {
  const parts: string[] = [];
  if (expect.exitCode !== null) parts.push(`exitCode=${expect.exitCode}`);
  if (expect.stdoutContains.length > 0) {
    parts.push(`stdout contains ${JSON.stringify(expect.stdoutContains)}`);
  }
  if (expect.stdoutNotContains.length > 0) {
    parts.push(`stdout excludes ${JSON.stringify(expect.stdoutNotContains)}`);
  }
  if (expect.stdoutJsonPath !== null) {
    parts.push(`stdout JSON "${expect.stdoutJsonPath.path}" = ${expect.stdoutJsonPath.equals}`);
  }
  if (expect.stderrContains.length > 0) {
    parts.push(`stderr contains ${JSON.stringify(expect.stderrContains)}`);
  }
  if (expect.stderrEmpty) parts.push('stderr is empty');
  return parts;
}

export function excerpt(text: string): string {
  return boundOutput(text).replace(/\s+/g, ' ').trim().slice(0, EXCERPT_MAX_CHARS);
}

function streamProblems(expect: QualityCliExpect, stdout: string, stderr: string): string[] {
  const problems: string[] = [];
  for (const needle of expect.stdoutContains) {
    if (!stdout.includes(needle)) problems.push(`stdout is missing ${JSON.stringify(needle)}`);
  }
  for (const needle of expect.stdoutNotContains) {
    if (stdout.includes(needle)) {
      problems.push(`stdout contains forbidden ${JSON.stringify(needle)}`);
    }
  }
  for (const needle of expect.stderrContains) {
    if (!stderr.includes(needle)) problems.push(`stderr is missing ${JSON.stringify(needle)}`);
  }
  if (expect.stderrEmpty && stderr.trim().length > 0) {
    problems.push('stderr is not empty');
  }
  return problems;
}

function jsonProblems(
  expect: NonNullable<QualityCliExpect['stdoutJsonPath']>,
  stdout: string
): string[] {
  const parsed = parseJson(stdout);
  if (!parsed.ok) return ['stdout is not valid JSON'];
  const found = resolveJsonPath(parsed.value, expect.path);
  if (!found.found) return [`stdout JSON path "${expect.path}" was not found`];
  const actual = asComparable(found.value);
  if (actual === expect.equals) return [];
  return [`stdout JSON path "${expect.path}" = ${actual}, expected ${expect.equals}`];
}

export function evaluate(
  expect: QualityCliExpect,
  stdout: string,
  stderr: string,
  exitCode: number
): string[] {
  const problems = streamProblems(expect, stdout, stderr);
  if (expect.exitCode !== null && exitCode !== expect.exitCode) {
    problems.unshift(`exit code ${exitCode}, expected ${expect.exitCode}`);
  }
  if (expect.stdoutJsonPath !== null) {
    problems.push(...jsonProblems(expect.stdoutJsonPath, stdout));
  }
  return problems;
}
