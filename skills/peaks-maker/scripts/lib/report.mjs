/**
 * Human-readable rendering for the skill-quality scorer.
 *
 * The machine-readable contract lives in the `--json` envelope; this module
 * only prints. A report without measurements states `effectMeasured: false`;
 * L1 is static and an absolute score is triage, never a keep/revert verdict.
 * A measured d8 is reported beside the L1 score, never folded into it.
 */

import { DIMENSION_NAMES, RUBRIC_VERSION, WEIGHTS, weakestDimensions } from './dimensions.mjs';
import { COMPOSITE_TOTAL_WEIGHT } from './measure.mjs';

const L1_TOTAL_WEIGHT = Object.values(WEIGHTS).reduce((sum, weight) => sum + weight, 0);
const HEADER = `Skill quality (rubric ${RUBRIC_VERSION}, L1 only - effectMeasured: false; score normalized over ${L1_TOTAL_WEIGHT} points)`;
const HEADER_MEASURED = `Skill quality (rubric ${RUBRIC_VERSION}, effect measured (d8); L1 score normalized over ${L1_TOTAL_WEIGHT} points, composite over ${COMPOSITE_TOTAL_WEIGHT})`;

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

/** The d8 line, or null when the skill carries no measurement at all. */
function effectLine(result) {
  if (result.effectMeasured === true) {
    return `Effect: measured ${result.effectScore}/10 (composite ${result.composite}/100)`;
  }
  if (typeof result.effectScore === 'number') {
    const share = Math.round((result.effectStats?.dryRunShare ?? 0) * 100);
    return `Effect: not measured (dry-run share ${share}% > 30%)`;
  }
  return null;
}

export function formatSingle(key, result) {
  const header = result.effectMeasured === true ? HEADER_MEASURED : HEADER;
  const lines = [header, '', `${key}: ${result.score}/100`];
  const effect = effectLine(result);
  if (effect !== null) lines.push(effect);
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
  const measured = results.filter((entry) => entry.effectMeasured === true);
  const lines = [measured.length > 0 ? HEADER_MEASURED : HEADER, ''];
  const width = Math.max(5, ...results.map((entry) => entry.key.length));
  lines.push(`${pad('score', 7)} ${pad('skill', width)}  weakest`);
  for (const entry of results) {
    lines.push(
      `${pad(entry.score, 7)} ${pad(entry.key, width)}  ${weakestLabel(entry.dimensions)}`
    );
  }
  if (measured.length > 0) {
    lines.push('', 'Measured effect (d8):');
    for (const entry of measured) {
      lines.push(
        `  ${entry.key}: effect ${entry.effectScore}/10, composite ${entry.composite}/100`
      );
    }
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
