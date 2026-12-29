/**
 * Compose the ECC coding-capabilities markdown block from the selected rules,
 * agents and skills, bounded by a byte budget.
 */
import { resolveEccPackageRoot } from '../ecc-package-source.js';
import { collectAgents, collectRules, collectSkills, type EccCodingSkill } from './collect.js';
import { detectEccCodingSelection, type EccCodingSelectionInput } from './detect.js';

export interface EccCodingContextInput extends EccCodingSelectionInput {
  readonly maxBytes?: number;
  /** Test seam; defaults to the installed `ecc-universal` package root. */
  readonly eccRoot?: string;
}

export interface EccCodingContextResult {
  readonly languages: readonly string[];
  readonly frameworks: readonly string[];
  readonly rules: readonly string[];
  readonly agents: readonly string[];
  readonly unavailableAgents: readonly string[];
  readonly skills: readonly EccCodingSkill[];
  readonly block: string;
  readonly bytes: number;
  readonly truncated: boolean;
}

// eslint-disable-next-line no-magic-numbers -- documented default byte budget (48 KB)
const DEFAULT_ECC_CODING_MAX_BYTES = 48000;

function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

function truncateUtf8(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return '';
  const buffer = Buffer.from(text, 'utf8');
  if (buffer.length <= maxBytes) return text;
  let result = buffer.subarray(0, maxBytes).toString('utf8');
  while (result.endsWith('\uFFFD')) result = result.slice(0, -1);
  return result;
}

interface HeaderParts {
  readonly languages: readonly string[];
  readonly frameworks: readonly string[];
  readonly rules: readonly string[];
  readonly agents: readonly string[];
  readonly skills: readonly EccCodingSkill[];
}

function headerBlock(parts: HeaderParts): string {
  return [
    '## ECC coding capabilities (auto-selected)',
    '',
    `- Languages: ${parts.languages.join(', ') || '(none)'}`,
    `- Frameworks: ${parts.frameworks.join(', ') || '(none)'}`,
    `- Rules selected: ${parts.rules.join(', ') || '(none)'}`,
    `- Agents selected: ${parts.agents.join(', ') || '(none)'}`,
    `- Skills available: ${parts.skills.map((skill) => skill.name).join(', ') || '(none)'}`,
    '',
    ''
  ].join('\n');
}

interface BlockSection {
  readonly heading: string;
  readonly relPath: string;
  readonly body: string;
}

function buildSections(
  rules: readonly string[],
  ruleBodies: Map<string, string>,
  agents: readonly string[],
  agentBodies: Map<string, string>
): { readonly rules: BlockSection[]; readonly agents: BlockSection[] } {
  return {
    rules: rules.map((rel) => ({ heading: rel, relPath: rel, body: ruleBodies.get(rel) ?? '' })),
    agents: agents.map((name) => ({
      heading: name,
      relPath: `agents/${name}.md`,
      body: agentBodies.get(name) ?? ''
    }))
  };
}

function appendFitting(
  block: string,
  text: string,
  maxBytes: number
): { readonly block: string; readonly fit: boolean } {
  if (byteLength(block) + byteLength(text) <= maxBytes) {
    return { block: block + text, fit: true };
  }
  return { block, fit: false };
}

function appendSection(
  block: string,
  section: BlockSection,
  maxBytes: number
): { readonly block: string; readonly truncated: boolean } {
  const text = `#### ${section.heading}\n${section.body}\n\n`;
  if (byteLength(block) + byteLength(text) <= maxBytes) {
    return { block: block + text, truncated: false };
  }
  const remaining = maxBytes - byteLength(block);
  if (remaining <= 0) return { block, truncated: true };
  const heading = `#### ${section.heading}\n`;
  const note = `\n...[truncated: read ${section.relPath} for the full text]`;
  const fixedBytes = byteLength(heading) + byteLength(note);
  if (fixedBytes >= remaining) {
    return { block: block + truncateUtf8(`${heading}${note}`, remaining), truncated: true };
  }
  const bodyBudget = remaining - fixedBytes;
  return {
    block: `${block}${heading}${truncateUtf8(section.body, bodyBudget)}${note}`,
    truncated: true
  };
}

function buildBoundedBlock(
  header: string,
  ruleSections: readonly BlockSection[],
  agentSections: readonly BlockSection[],
  maxBytes: number
): { readonly block: string; readonly truncated: boolean } {
  if (byteLength(header) > maxBytes) {
    return { block: truncateUtf8(header, maxBytes), truncated: true };
  }
  let block = header;
  const groups: readonly { readonly title: string; readonly sections: readonly BlockSection[] }[] =
    [
      { title: '### ECC agents', sections: agentSections },
      { title: '### ECC rules', sections: ruleSections }
    ];
  for (const group of groups) {
    if (group.sections.length === 0) continue;
    const headingAppend = appendFitting(block, `${group.title}\n`, maxBytes);
    if (!headingAppend.fit) return { block, truncated: true };
    block = headingAppend.block;
    for (const section of group.sections) {
      const appended = appendSection(block, section, maxBytes);
      block = appended.block;
      if (appended.truncated) return { block, truncated: true };
    }
  }
  return { block, truncated: false };
}

/**
 * Resolve the selected ECC coding context for a set of files, languages or a
 * project root. Returns `null` when no language is detected (nothing to
 * inject); throws `EccSourceError` when the ECC package cannot be resolved.
 */
export function resolveEccCodingContext(
  input: EccCodingContextInput
): EccCodingContextResult | null {
  const selection = detectEccCodingSelection(input);
  if (selection.languages.length === 0) return null;
  const maxBytes = input.maxBytes ?? DEFAULT_ECC_CODING_MAX_BYTES;
  if (!Number.isInteger(maxBytes) || maxBytes <= 0) {
    throw new RangeError(`maxBytes must be a positive integer (got ${String(input.maxBytes)})`);
  }
  const eccRoot = input.eccRoot ?? resolveEccPackageRoot();
  const { languages, frameworks } = selection;
  const { rules, bodies: ruleBodies } = collectRules(eccRoot, languages, frameworks);
  const {
    agents,
    unavailableAgents,
    bodies: agentBodies
  } = collectAgents(eccRoot, languages, frameworks);
  const skills = collectSkills(eccRoot, languages, frameworks);
  const header = headerBlock({ languages, frameworks, rules, agents, skills });
  const { rules: ruleSections, agents: agentSections } = buildSections(
    rules,
    ruleBodies,
    agents,
    agentBodies
  );
  const { block, truncated } = buildBoundedBlock(header, ruleSections, agentSections, maxBytes);
  return {
    languages,
    frameworks,
    rules,
    agents,
    unavailableAgents,
    skills,
    block,
    bytes: byteLength(block),
    truncated
  };
}

/** The composed block, or `null` when no language was detected. */
export function buildEccCodingContextBlock(input: EccCodingContextInput): string | null {
  return resolveEccCodingContext(input)?.block ?? null;
}
