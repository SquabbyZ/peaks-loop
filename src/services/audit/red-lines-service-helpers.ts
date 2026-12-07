/**
 * red-lines-service-helpers — small pure helpers used by the red-lines
 * orchestrator. Kept separate so the orchestrator stays under the file cap.
 */
import type { ClassifyFileInput } from './classifier.js';
import type { RedLineEntry } from './types.js';

interface ScannerLines {
  readonly lines: readonly { file: string; line: number; text: string }[];
}

export function buildFileInputs(
  skills: ScannerLines,
  rules: ScannerLines,
  openspec: ScannerLines
): readonly ClassifyFileInput[] {
  const grouped = new Map<string, string[]>();
  for (const line of [...skills.lines, ...rules.lines, ...openspec.lines]) {
    const existing = grouped.get(line.file);
    if (existing) {
      // line numbers are 1-based; pad to ensure the right slot
      while (existing.length < line.line) existing.push('');
      existing[line.line - 1] = line.text;
    } else {
      const arr: string[] = [];
      while (arr.length < line.line - 1) arr.push('');
      arr.push(line.text);
      grouped.set(line.file, arr);
    }
  }
  return Array.from(grouped.entries()).map(([file, lines]) => ({ file, lines }));
}

export function tally(entries: readonly RedLineEntry[]): {
  totalRedLines: number;
  cliBacked: number;
  partial: number;
  proseOnly: number;
} {
  let cliBacked = 0;
  let partial = 0;
  let proseOnly = 0;
  for (const entry of entries) {
    // S3 of the 2026-09-15 diagnosis-remediation job: `informational` is a
    // triage label, not a ratio input. The pre-S3 version skipped
    // informational rows here too, which is how the audit came to report
    // `proseOnly: 0` while carrying 44 `"backing": "prose-only"` rows in
    // the same envelope. Every prose-only row is now counted.
    if (entry.backing === 'cli-backed') cliBacked++;
    else if (entry.backing === 'partial') partial++;
    else if (entry.backing === 'prose-only') proseOnly++;
  }
  return {
    totalRedLines: entries.length,
    cliBacked,
    partial,
    proseOnly
  };
}
