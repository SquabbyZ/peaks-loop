/**
 * Deterministic output-contract check (rubric dimension d10).
 *
 * Every SKILL.md must declare what it produces, in what format (with fields
 * and types), and how a reader can validate it. The declaration is a single
 * `## Output contract` section with three labelled lines: `Produces`,
 * `Format`, `Validate`. Parsing is pure text: no LLM, no network, no disk.
 *
 * The rubric document (`skill-quality-rubric.md`) is the single format spec;
 * this module implements the parse rules and emits the findings.
 */

import { headings } from './markdown.mjs';

export const OUTPUT_CONTRACT_HEADING = 'Output contract';
export const OUTPUT_CONTRACT_LABELS = Object.freeze(['Produces', 'Format', 'Validate']);

const GUIDANCE = 'see skills/peaks-maker/references/skill-quality-rubric.md';
const SECTION_LINE = /^\s*[-*]\s*(Produces|Format|Validate)\s*:\s*(.*)$/i;
const FENCE = /^\s*(`{3,}|~{3,})/;

const FILL_HINT = {
  Produces: '"- Produces: <named artifact or result>"',
  Format: '"- Format: <format name plus required fields/types>"',
  Validate: '"- Validate: <command, path, gate, or required-field list>"'
};

const CONCRETE_HINT = {
  Produces: 'a named artifact or result',
  Format: 'a concrete format name and its required fields/types',
  Validate: 'a concrete check (command, path, gate, or required fields)'
};

const PLACEHOLDER_WORDS = /\b(?:TBD|TODO|FIXME|N\/A|NA)\b|(?:待补|待定|待填|占位)/i;
const PURE_PUNCTUATION = /^(?:\.{2,}|…+|-+|—+)$/;
const PLACEHOLDER_IN_CODE = /placeholder|todo|tbd|待补|待填|xxx|\.\.\.|…|^fill|\?{3,}/i;

const FORMAT_NAME =
  /\b(?:JSON|JSONL|YAML|Markdown|HTML|CSV|text|plain text|table|list|prose|envelope|report|record|object|array)\b|表格|列表|文本|多选|结构化|\.(?:md|json|jsonl|yaml|yml|html|csv)\b/i;
const FIELD_SIGNAL =
  /\b(?:field|fields|type|types|string|number|boolean|integer|object|array|enum|required|structure|section|sections|column|row)\b|字段|类型|结构|必需|必填|构成|`[^`\n]+`/i;
const COMMAND_SIGNAL = /\b(?:peaks|node|pnpm|npm|npx|git|bash)\b\s+\S+/i;
const REQUIRED_FIELDS_SIGNAL = /\brequired fields?\b|必需字段/i;
const EXTENSION_TOKEN =
  /\b[\w.-]+\.(?:md|json|jsonl|yaml|yml|html|htm|css|csv|tsv|txt|log|sh|svg|png|jpg|ts|tsx|js|mjs)\b/i;
const PATH_TOKEN = /(?:^|[\s(`])(?:[.\w-]+\/)+[.\w-]+/;

function hasPlaceholder(value) {
  if (PURE_PUNCTUATION.test(value) || PLACEHOLDER_WORDS.test(value)) return true;
  const withoutCode = value.replace(/`[^`\n]*`/g, ' ');
  if (/<[^<>]*>/.test(withoutCode)) return true;
  for (const span of value.matchAll(/`([^`\n]*)`/g)) {
    for (const inner of (span[1] ?? '').matchAll(/<([^<>]*)>/g)) {
      if (PLACEHOLDER_IN_CODE.test(inner[1] ?? '')) return true;
    }
  }
  return false;
}

function hasArtifactSignal(value) {
  if (/`[^`\n]+`/.test(value)) return true;
  return EXTENSION_TOKEN.test(value) || PATH_TOKEN.test(value);
}

function validateFormat(value) {
  const findings = [];
  if (!FORMAT_NAME.test(value)) {
    findings.push(
      `d10: output contract Format names no concrete format (line {line}) — name the format (JSON, Markdown, table, text, ...)`
    );
  }
  if (!FIELD_SIGNAL.test(value)) {
    findings.push(
      `d10: output contract Format names no field, type, or structure (line {line}) — name the fields and their types`
    );
  }
  return findings;
}

function validateElement(label, value, line) {
  if (value.length === 0) {
    return {
      ok: false,
      findings: [
        `d10: output contract ${label} is empty (line ${line}) — fill ${FILL_HINT[label]}`
      ]
    };
  }
  if (hasPlaceholder(value)) {
    return {
      ok: false,
      findings: [
        `d10: output contract ${label} is a placeholder (line ${line}) — replace it with ${CONCRETE_HINT[label]}`
      ]
    };
  }
  if (label === 'Produces' && !hasArtifactSignal(value)) {
    return {
      ok: false,
      findings: [
        `d10: output contract Produces names no concrete artifact (line ${line}) — name the artifact or result`
      ]
    };
  }
  if (label === 'Format') {
    const findings = validateFormat(value).map((finding) => finding.replace('{line}', String(line)));
    return { ok: findings.length === 0, findings };
  }
  if (label === 'Validate' && !hasConcreteCheck(value)) {
    return {
      ok: false,
      findings: [
        `d10: output contract Validate gives no concrete check (line ${line}) — name a command, path, gate, or required fields`
      ]
    };
  }
  return { ok: true, findings: [] };
}

function hasConcreteCheck(value) {
  if (/`[^`\n]+`/.test(value)) return true;
  if (COMMAND_SIGNAL.test(value)) return true;
  if (hasArtifactSignal(value)) return true;
  return REQUIRED_FIELDS_SIGNAL.test(value);
}

function collectElements(lines, startIndex, endExclusive) {
  const seen = new Map(OUTPUT_CONTRACT_LABELS.map((label) => [label, []]));
  let fence = null;
  for (let index = startIndex; index < endExclusive; index += 1) {
    const line = lines[index] ?? '';
    const fenceMatch = FENCE.exec(line);
    if (fenceMatch !== null) {
      const marker = (fenceMatch[1] ?? '')[0];
      if (fence === null) {
        fence = marker;
        continue;
      }
      if (marker === fence) {
        fence = null;
        continue;
      }
    }
    if (fence !== null) continue;
    const match = SECTION_LINE.exec(line);
    if (match === null) continue;
    const rawLabel = match[1] ?? '';
    const label = OUTPUT_CONTRACT_LABELS.find(
      (candidate) => candidate.toLowerCase() === rawLabel.toLowerCase()
    );
    if (label === undefined) continue;
    seen.get(label).push({ value: (match[2] ?? '').trim(), line: index + 1 });
  }
  return seen;
}

/**
 * Check one SKILL.md text (with the hygiene block already blanked; line
 * numbers preserved). A compliant section scores 10 and yields no findings.
 */
export function checkOutputContract(text) {
  if (typeof text !== 'string' || text.length === 0) {
    return {
      score: 0,
      findings: [
        `d10: missing output contract — add a "## Output contract" section with "- Produces:", "- Format:", "- Validate:" (${GUIDANCE})`
      ]
    };
  }
  const all = headings(text);
  const sections = all.filter(
    (heading) =>
      heading.level === 2 &&
      heading.text.trim().toLowerCase() === OUTPUT_CONTRACT_HEADING.toLowerCase()
  );
  if (sections.length === 0) {
    return {
      score: 0,
      findings: [
        `d10: missing output contract — add a "## Output contract" section with "- Produces:", "- Format:", "- Validate:" (${GUIDANCE})`
      ]
    };
  }
  if (sections.length > 1) {
    return {
      score: 0,
      findings: [
        `d10: duplicate output contract section (line ${sections[1].line}) — keep exactly one "## Output contract" section`
      ]
    };
  }
  const heading = sections[0];
  const next = all.find((candidate) => candidate.line > heading.line && candidate.level <= 2);
  const lines = text.split(/\r?\n/);
  const endExclusive = next === undefined ? lines.length : next.line - 1;
  const occurrences = collectElements(lines, heading.line, endExclusive);
  const findings = [];
  let score = 2;
  const weights = { Produces: 2, Format: 3, Validate: 3 };
  for (const label of OUTPUT_CONTRACT_LABELS) {
    const entries = occurrences.get(label);
    if (entries.length === 0) {
      findings.push(
        `d10: output contract missing ${label} (line ${heading.line}) — add "${FILL_HINT[label].slice(1, -1)}" (${GUIDANCE})`
      );
      continue;
    }
    if (entries.length > 1) {
      findings.push(
        `d10: duplicate ${label} element (line ${entries[1].line}) — keep exactly one "- ${label}:" line`
      );
      continue;
    }
    const entry = entries[0];
    const result = validateElement(label, entry.value, entry.line);
    findings.push(...result.findings);
    if (result.ok) score += weights[label];
  }
  return { score, findings };
}
