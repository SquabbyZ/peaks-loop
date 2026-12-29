/** ESLint JSON report parsing and the concise, capped post-edit report. */

const MAX_REPORT_FINDINGS = 20;
const MAX_REPORT_CHARS = 4000;

export type PostEditFinding = {
  readonly ruleId: string;
  readonly line: number;
  readonly column: number;
  readonly message: string;
};

function toFinding(rawMessage: unknown): PostEditFinding | null {
  if (typeof rawMessage !== 'object' || rawMessage === null) return null;
  const m = rawMessage as Record<string, unknown>;
  if (m.severity !== 2) return null;
  const ruleId =
    typeof m.ruleId === 'string' && m.ruleId.length > 0
      ? m.ruleId
      : m.fatal === true
        ? 'parse-error'
        : 'eslint';
  return {
    ruleId,
    line: typeof m.line === 'number' ? m.line : 0,
    column: typeof m.column === 'number' ? m.column : 0,
    message: typeof m.message === 'string' ? m.message : ''
  };
}

/** Parse ESLint's JSON formatter output and keep error-severity messages only. */
export function parseEslintFindings(stdout: string): PostEditFinding[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const findings: PostEditFinding[] = [];
  for (const item of parsed) {
    if (typeof item !== 'object' || item === null) continue;
    const messages = (item as Record<string, unknown>).messages;
    if (!Array.isArray(messages)) continue;
    for (const rawMessage of messages) {
      const finding = toFinding(rawMessage);
      if (finding !== null) findings.push(finding);
    }
  }
  return findings;
}

/** Concise, capped report naming file, rule id, line and message. */
export function formatPostEditReport(
  fileRel: string,
  findings: readonly PostEditFinding[]
): string {
  const shown = findings.slice(0, MAX_REPORT_FINDINGS);
  const lines = [`${fileRel}: ${findings.length} lint error(s)`];
  for (const finding of shown) {
    const message = finding.message.replace(/\s+/g, ' ').trim();
    lines.push(`  ${finding.line}:${finding.column} ${finding.ruleId} ${message}`);
  }
  if (findings.length > shown.length) {
    lines.push(`  ... ${findings.length - shown.length} more`);
  }
  const report = lines.join('\n');
  return report.length > MAX_REPORT_CHARS
    ? `${report.slice(0, MAX_REPORT_CHARS)}\n... (truncated)`
    : report;
}
