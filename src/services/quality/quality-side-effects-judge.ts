/**
 * Judgment for the side-effect check: every probe is pass, fail or not-run.
 * A value that does not match its expectation fails; unparseable output, a
 * missing env var, an unreachable endpoint, a timeout or a missing binary is
 * not-run. Any fail fails the check; any not-run makes it not-run, so it can
 * never pass. The observed and expected values are reported, redacted.
 */

import { measurementFinding } from './quality-measurement-plain-language.js';
import { asComparable, resolveJsonPath } from './quality-side-effects-path.js';
import { boundOutput, shownValue } from './quality-side-effects-redact.js';
import type {
  SideEffectCommandObservation,
  SideEffectHttpObservation
} from './quality-side-effects-probe.js';
import type {
  SideEffectCommandProbe,
  SideEffectHttpProbe,
  SideEffectProbe,
  SideEffectProbeMeasurement,
  SideEffectProbeStatus
} from './quality-side-effects-types.js';
import type { QualityFinding } from './quality-types.js';

type SideEffectJudgement = {
  readonly measurement: SideEffectProbeMeasurement;
  readonly finding: QualityFinding | null;
};

export function expectedOf(probe: SideEffectProbe): string {
  if (probe.kind === 'http') {
    const parts: string[] = [];
    if (probe.expect.status !== null) parts.push(`HTTP status ${probe.expect.status}`);
    const path = probe.expect.jsonPath;
    if (path !== null) {
      parts.push(`"${path.path}" = "${shownValue(path.path, path.equals)}"`);
    }
    return parts.join(' and ');
  }
  const parts: string[] = [];
  if (probe.expect.exitCode !== null) parts.push(`exit code ${probe.expect.exitCode}`);
  const path = probe.expect.stdoutJsonPath;
  if (path !== null) {
    parts.push(`stdout "${path.path}" = "${shownValue(path.path, path.equals)}"`);
  }
  if (probe.expect.stdoutContains !== null) {
    parts.push('stdout contains the expected text');
  }
  return parts.join(' and ');
}

function measurementOf(input: {
  readonly probe: SideEffectProbe;
  readonly status: SideEffectProbeStatus;
  readonly reasonCode: string | null;
  readonly message: string;
  readonly observed: string | null;
}): SideEffectProbeMeasurement {
  return {
    name: input.probe.name,
    kind: input.probe.kind,
    status: input.status,
    reasonCode: input.reasonCode,
    message: boundOutput(input.message),
    expected: boundOutput(expectedOf(input.probe)),
    observed: input.observed === null ? null : boundOutput(input.observed)
  };
}

function passed(probe: SideEffectProbe, observed: string): SideEffectJudgement {
  return {
    measurement: measurementOf({
      probe,
      status: 'pass',
      reasonCode: null,
      message: `${probe.name}: matches the expectation`,
      observed
    }),
    finding: null
  };
}

function failed(probe: SideEffectProbe, observed: string, detail: string): SideEffectJudgement {
  const message = `${probe.name}: ${boundOutput(detail)}`;
  return {
    measurement: measurementOf({
      probe,
      status: 'fail',
      reasonCode: 'QUALITY_SIDE_EFFECT_MISMATCH',
      message,
      observed
    }),
    finding: measurementFinding({
      checkId: 'side-effects',
      ruleId: 'QUALITY_SIDE_EFFECT_MISMATCH',
      message
    })
  };
}

function notRun(input: {
  readonly probe: SideEffectProbe;
  readonly code: string;
  readonly message: string;
  readonly observed: string | null;
}): SideEffectJudgement {
  return {
    measurement: measurementOf({
      probe: input.probe,
      status: 'not-run',
      reasonCode: input.code,
      message: input.message,
      observed: input.observed
    }),
    finding: null
  };
}

function parseJson(
  text: string
): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

type JsonRead =
  | { readonly ok: false; readonly code: string; readonly message: string }
  | {
      readonly ok: true;
      readonly found: boolean;
      readonly raw: string;
      readonly shown: string;
    };

function readJsonPath(input: {
  readonly name: string;
  readonly label: string;
  readonly text: string;
  readonly path: string;
}): JsonRead {
  const parsed = parseJson(input.text);
  if (!parsed.ok) {
    return {
      ok: false,
      code: 'QUALITY_SIDE_EFFECT_OUTPUT_UNPARSEABLE',
      message: `${input.name}: ${input.label} is not JSON, so ${input.path} cannot be read`
    };
  }
  const resolved = resolveJsonPath(parsed.value, input.path);
  const raw = resolved.found ? asComparable(resolved.value) : 'missing';
  return { ok: true, found: resolved.found, raw, shown: shownValue(input.path, raw) };
}

/** Judge one HTTP observation against its status and/or JSON-path expectation. */
export function judgeHttp(
  probe: SideEffectHttpProbe,
  observation: SideEffectHttpObservation
): SideEffectJudgement {
  if (!observation.ok) {
    return notRun({ probe, code: observation.code, message: observation.message, observed: null });
  }
  const status = `HTTP ${observation.status}`;
  if (probe.expect.status !== null && observation.status !== probe.expect.status) {
    return failed(
      probe,
      status,
      `expected HTTP ${probe.expect.status} but observed HTTP ${observation.status}`
    );
  }
  const jsonPath = probe.expect.jsonPath;
  if (jsonPath === null) return passed(probe, status);
  if (observation.tooLarge) {
    return notRun({
      probe,
      code: 'QUALITY_SIDE_EFFECT_BODY_TOO_LARGE',
      message: `${probe.name}: the response body exceeds the read cap, so ${jsonPath.path} cannot be judged`,
      observed: status
    });
  }
  const read = readJsonPath({
    name: probe.name,
    label: 'the response body',
    text: observation.body,
    path: jsonPath.path
  });
  if (!read.ok) {
    return notRun({ probe, code: read.code, message: read.message, observed: status });
  }
  const observed = `${status}, "${jsonPath.path}" = "${read.shown}"`;
  if (!read.found || read.raw !== jsonPath.equals) {
    return failed(
      probe,
      observed,
      `${jsonPath.path} is "${read.shown}", not "${shownValue(jsonPath.path, jsonPath.equals)}"`
    );
  }
  return passed(probe, observed);
}

/** Judge one command observation against its exit-code and stdout expectations. */
export function judgeCommand(
  probe: SideEffectCommandProbe,
  observation: SideEffectCommandObservation
): SideEffectJudgement {
  if (!observation.ok) {
    return notRun({ probe, code: observation.code, message: observation.message, observed: null });
  }
  const exit = `exit code ${observation.exitCode}`;
  if (probe.expect.exitCode !== null && observation.exitCode !== probe.expect.exitCode) {
    return failed(
      probe,
      exit,
      `expected exit code ${probe.expect.exitCode} but observed ${observation.exitCode}`
    );
  }
  const jsonPath = probe.expect.stdoutJsonPath;
  if (jsonPath !== null) {
    const read = readJsonPath({
      name: probe.name,
      label: 'the stdout',
      text: observation.stdout,
      path: jsonPath.path
    });
    if (!read.ok) {
      return notRun({ probe, code: read.code, message: read.message, observed: exit });
    }
    const observed = `${exit}, stdout "${jsonPath.path}" = "${read.shown}"`;
    if (!read.found || read.raw !== jsonPath.equals) {
      return failed(
        probe,
        observed,
        `stdout ${jsonPath.path} is "${read.shown}", not "${shownValue(jsonPath.path, jsonPath.equals)}"`
      );
    }
  }
  const contains = probe.expect.stdoutContains;
  if (contains !== null && !observation.stdout.toLowerCase().includes(contains.toLowerCase())) {
    return failed(
      probe,
      `${exit}, stdout does not contain the expected text`,
      'the stdout does not contain the expected text'
    );
  }
  return passed(probe, exit);
}
