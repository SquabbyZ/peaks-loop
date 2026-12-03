/**
 * Human-readable rendering for the skill-quality scorer.
 *
 * The machine-readable contract lives in the `--json` envelope; this module
 * only prints. A report always says `effectMeasured: false`: L1 is static and
 * an absolute score is triage, never a keep/revert verdict.
 */

import { DIMENSION_NAMES, WEIGHTS, weakestDimensions } from './dimensions.mjs';

const HEADER =
  'Skill quality (rubric 2026-12-03, L1 only - effectMeasured: false; score normalized over 77 points)';

function pad(value, width) {
  const text = String(value);
  return text.length >= width ? text : text + ' '.repeat(width - text.length);
}

function weakestLabel(dimensions) {
  const weakest = weakestDimensions(dimensions);
  if (weakest.length === 0) return 'all dimensions 10/10';
  return weakest.map((entry) => `${entry.key} ${entry.score}`).join(', ');
}

function dimensionLines(dimensions) {
  return Object.keys(WEIGHTS).map(
    (key) =>
      `  ${pad(key, 3)} ${pad(DIMENSION_NAMES[key], 24)} ${pad(`${dimensions[key] ?? 0}/10`, 7)} weight ${WEIGHTS[key]}`
  );
}

export function formatSingle(key, result) {
  const lines = [HEADER, '', `${key}: ${result.score}/100`];
  lines.push('', 'Dimensions:');
  lines.push(...dimensionLines(result.dimensions));
  lines.push('', `Weakest: ${weakestLabel(result.dimensions)}`);
  if (result.findings.length > 0) {
    lines.push('', 'Findings:');
    for (const finding of result.findings) lines.push(`  - ${finding}`);
  } else {
    lines.push('', 'Findings: none');
  }
  return `${lines.join('\n')}\n`;
}

export function formatAll(results) {
  const lines = [HEADER, ''];
  const width = Math.max(5, ...results.map((entry) => entry.key.length));
  lines.push(`${pad('score', 7)} ${pad('skill', width)}  weakest`);
  for (const entry of results) {
    lines.push(
      `${pad(entry.score, 7)} ${pad(entry.key, width)}  ${weakestLabel(entry.dimensions)}`
    );
  }
  const scores = results.map((entry) => entry.score);
  const mean =
    scores.length === 0 ? 0 : scores.reduce((sum, value) => sum + value, 0) / scores.length;
  const min = Math.min(...scores);
  const max = Math.max(...scores);
  lines.push(
    '',
    `Summary: ${results.length} skills, mean ${mean.toFixed(1)}, min ${min}, max ${max}`
  );
  const withHard = results.filter((entry) => entry.hardFindings.length > 0);
  if (withHard.length > 0) {
    lines.push('', 'Hard findings:');
    for (const entry of withHard) {
      for (const finding of entry.hardFindings) lines.push(`  - ${entry.key}: ${finding}`);
    }
  } else {
    lines.push('', 'Hard findings: none');
  }
  return `${lines.join('\n')}\n`;
}

export function formatCheck(results, baseline, failures) {
  const lines = [HEADER, '', `Baseline: ${baseline === null ? '<missing>' : baseline.path}`, ''];
  const width = Math.max(5, ...results.map((entry) => entry.key.length));
  lines.push(`${pad('score', 7)} ${pad('baseline', 9)} ${pad('skill', width)}  status`);
  for (const entry of results) {
    const recorded = baseline?.data.skills[entry.key];
    const baselineScore = recorded === undefined ? '-' : recorded.score;
    const failed = failures.some((failure) => failure.startsWith(`${entry.key}:`));
    lines.push(
      `${pad(entry.score, 7)} ${pad(baselineScore, 9)} ${pad(entry.key, width)}  ${failed ? 'FAIL' : 'ok'}`
    );
  }
  if (failures.length > 0) {
    lines.push('', 'Failures:');
    for (const failure of failures) lines.push(`  - ${failure}`);
  } else {
    lines.push('', 'All skills meet the baseline.');
  }
  return `${lines.join('\n')}\n`;
}

export function formatUpdate(path, written, violations, forced) {
  const lines = [HEADER, '', `Wrote baseline: ${path}`];
  lines.push(`Skills recorded: ${written}`);
  if (violations.length > 0 && forced) {
    lines.push('', 'WARNING: --force overrode baseline guards:');
    for (const violation of violations) lines.push(`  - ${violation}`);
  }
  return `${lines.join('\n')}\n`;
}
