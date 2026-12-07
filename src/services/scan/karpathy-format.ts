/**
 * Markdown rendering for the Karpathy scan report. Re-exported by
 * `karpathy-service.ts` so the public import path is unchanged.
 */

import type { KarpathyScanReport, KarpathyViolationKind } from './karpathy-types.js';

/**
 * Escape user-controlled strings before they are interpolated into the
 * markdown report. Backslashes, inline code fences and link/image syntax are
 * neutralised; the value stays readable.
 */
export function escapeMarkdown(value: string): string {
  return value
    .replace(/\\/g, '\\\\') // backslash first (order matters)
    .replace(/`/g, '\\`') // inline code fence
    .replace(/\[/g, '\\[') // link/image open
    .replace(/\]/g, '\\]'); // link/image close
}

export function formatKarpathyMarkdown(
  report: KarpathyScanReport,
  opts: { title?: string } = {}
): string {
  const title = opts.title ?? '## Karpathy inventory';
  const lines: string[] = [];
  lines.push(title);
  lines.push('');
  lines.push(`- **Project:** ${escapeMarkdown(report.projectRoot)}`);
  lines.push(`- **Review file:** ${escapeMarkdown(report.reviewFile)}`);
  lines.push(`- **Present:** ${report.present ? 'yes' : 'no'}`);
  lines.push(`- **Gate action:** ${report.gateAction}`);
  lines.push(`- **Scanned at:** ${escapeMarkdown(report.scannedAt)}`);
  lines.push('');

  lines.push('### Section coverage (4 guidelines)');
  lines.push('');
  for (const kind of Object.keys(report.sectionCoverage) as KarpathyViolationKind[]) {
    const present = report.sectionCoverage[kind];
    lines.push(`- **${kind}**: ${present ? 'present' : '**MISSING**'}`);
  }
  lines.push('');

  lines.push('### Violation counts (4 guidelines)');
  lines.push('');
  for (const kind of Object.keys(report.counts) as KarpathyViolationKind[]) {
    lines.push(`- **${kind}**: ${report.counts[kind]}`);
  }
  lines.push('');

  lines.push(`### Violations (total ${report.totalViolations})`);
  lines.push('');
  pushViolationDetails(lines, report);

  pushWarnings(lines, report);

  lines.push('### Karpathy-Gate');
  lines.push('');
  lines.push(
    'Per `andrej-karpathy-skills:karpathy-guidelines` §1 Think Before Coding / §3 Surgical Changes, the hard Karpathy-Gate requires `rd/karpathy-review-<rid>.md` to be present with all 4 guideline sections before `peaks request transition --state qa-handoff`. (`rd/karpathy-review.md` is the accepted back-compat tier, and the only name this scanner probes.)'
  );
  return lines.join('\n');
}

function pushViolationDetails(lines: string[], report: KarpathyScanReport): void {
  if (report.violations.length === 0) {
    lines.push('_No violations detected. karpathy-guidelines 4 段全部 pass._');
  } else {
    for (const v of report.violations) {
      lines.push(`- **L${v.line} [${v.kind}]**: ${escapeMarkdown(v.snippet)}`);
      lines.push(`  - _hint:_ ${escapeMarkdown(v.hint)}`);
    }
  }
  lines.push('');
}

function pushWarnings(lines: string[], report: KarpathyScanReport): void {
  if (report.warnings.length > 0) {
    lines.push('### Warnings');
    lines.push('');
    for (const w of report.warnings) {
      lines.push(`- ${escapeMarkdown(w)}`);
    }
    lines.push('');
  }
}
