/**
 * OCR + ECC review prompt composition.
 *
 * Joins the materialized ECC reviewer agent body with the OCR delegation
 * packet and the single output contract that `ocr-18-delegate-record.ts`
 * accepts. Pure: the caller injects `agentText`, so every composition rule is
 * unit-testable without touching the filesystem or home directory.
 */
import type { DelegatePacket } from '../ocr/ocr-18-delegate-packet.js';
import { ENVELOPE_SEVERITIES } from '../ocr/ocr-18-delegate-record.js';
import { OcrEccReviewPromptError } from './errors.js';

export interface ComposeOcrEccReviewPromptInput {
  readonly agentText: string;
  readonly packet: DelegatePacket;
}

export interface OcrEccReviewPromptResult {
  readonly prompt: string;
  readonly bytes: number;
}

/**
 * The exact JSON envelope `parseEnvelope` validates. Derived from the
 * validator's own severity set so the contract cannot drift from it.
 */
export const OCR_DELEGATE_OUTPUT_CONTRACT = [
  'Return ONLY a single JSON object (no prose, no markdown fence) with this exact shape:',
  '{',
  '  "schema_version": "1",',
  '  "packet": "<path of the delegation packet these findings belong to>",',
  '  "findings": [',
  '    {',
  '      "path": "repo-relative file path",',
  '      "content": "what is wrong and why",',
  '      "start_line": 1,',
  '      "end_line": 1,',
  '      "severity": "high",',
  '      "category": "rule category (optional)"',
  '    }',
  '  ]',
  '}',
  '`packet` must name the delegation packet these findings belong to.',
  '`findings` is [] for a clean review — an empty array is a recorded clean result.',
  `\`severity\` is one of: ${[...ENVELOPE_SEVERITIES].join(' | ')}.`,
  '`path` and `content` must be non-empty strings; `start_line` is a positive integer,',
  'and `end_line`, when present, is an integer at or after `start_line`.',
  '`category`, when present, must be a non-empty string.'
].join('\n');

function rangeText(git: DelegatePacket['git']): string {
  const parts: string[] = [];
  if (git.from !== null) parts.push(`from=${git.from}`);
  if (git.to !== null) parts.push(`to=${git.to}`);
  if (git.commit !== null) parts.push(`commit=${git.commit}`);
  return parts.length === 0 ? 'workspace (staged + unstaged + untracked)' : parts.join(', ');
}

function costText(cost: DelegatePacket['cost']): string {
  if (cost === null) return 'not measured';
  return (
    `${cost.total_files} total, ${cost.reviewable_count} reviewable, ` +
    `${cost.excluded_count} excluded, +${cost.total_insertions}/-${cost.total_deletions}`
  );
}

function selectedFileLines(packet: DelegatePacket): string[] {
  if (packet.selected_files.length === 0) return ['(none)'];
  return packet.selected_files.map((file) => {
    const language = file.language ?? 'unrouted';
    const pattern = file.pattern ?? 'none';
    return (
      `- ${file.path} (${file.status}, +${file.insertions}/-${file.deletions}, ` +
      `language=${language}, pattern=${pattern})`
    );
  });
}

function excludedFileLines(packet: DelegatePacket): string[] {
  if (packet.excluded_files.length === 0) return ['(none)'];
  return packet.excluded_files.map((file) => {
    const reason = file.exclude_reason ?? 'excluded';
    return `- ${file.path} (${file.status}, +${file.insertions}/-${file.deletions}, ${reason})`;
  });
}

function ruleBlocks(packet: DelegatePacket): string[] {
  if (packet.rules.length === 0) return ['(none)'];
  return packet.rules.map((group) =>
    [
      `#### Rule group ${String(group.group_id)}: ${group.pattern} (${group.source})`,
      `Files: ${group.files.join(', ')}`,
      '',
      group.rule.trim()
    ].join('\n')
  );
}

function warningsBlock(packet: DelegatePacket): string[] {
  if (packet.warnings.length === 0) return [];
  return ['## Packet warnings', ...packet.warnings.map((warning) => `- ${warning}`), ''];
}

function packetSection(packet: DelegatePacket): string {
  return [
    '## OCR delegation packet',
    `- request: ${packet.rid}`,
    `- session: ${packet.session}`,
    `- state: ${packet.state}`,
    `- git range: ${rangeText(packet.git)}`,
    `- cost: ${costText(packet.cost)}`,
    `- detected languages: ${packet.detection.languages.join(', ') || '(none)'}`,
    `- changed files: ${String(packet.detection.changed_file_count)}`,
    '',
    '### Selected files (review these)',
    ...selectedFileLines(packet),
    '',
    '### Excluded files',
    ...excludedFileLines(packet),
    '',
    '### Resolved rules',
    ...ruleBlocks(packet),
    ''
  ].join('\n');
}

/** Compose the reviewer prompt from one agent body and one delegation packet. */
export function composeOcrEccReviewPrompt(
  input: ComposeOcrEccReviewPromptInput
): OcrEccReviewPromptResult {
  const agentText = input.agentText.trim();
  if (agentText.length === 0) {
    throw new OcrEccReviewPromptError(
      'EMPTY_AGENT_TEXT',
      'ECC reviewer agent body is empty; refusing to build a prompt with no reviewer instructions'
    );
  }
  const prompt = [
    '# Code review (OCR delegation + ECC reviewer)',
    '',
    '## Reviewer instructions (materialized ECC agent)',
    '',
    agentText,
    '',
    packetSection(input.packet),
    ...warningsBlock(input.packet),
    '## Required output',
    '',
    OCR_DELEGATE_OUTPUT_CONTRACT,
    ''
  ].join('\n');
  return { prompt, bytes: Buffer.byteLength(prompt, 'utf8') };
}
