/**
 * Read the selected ECC rules, agents and coding skills from an `ecc-universal`
 * package root. Every lookup is filtered by what the package actually ships;
 * absent agents are reported instead of silently dropped.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { isSafeAgentName } from '../ecc-package-source.js';
import {
  ECC_SKILLS_BY_FRAMEWORK,
  ECC_SKILLS_BY_LANGUAGE,
  frameworkCapability,
  languageCapability
} from './capabilities.js';

export interface EccCodingSkill {
  readonly name: string;
  readonly path: string;
  readonly heading: string;
}

const RULE_FILE_ORDER: readonly string[] = [
  'coding-style.md',
  'patterns.md',
  'security.md',
  'testing.md'
];

function pushUnique(list: string[], value: string): void {
  if (value.length > 0 && !list.includes(value)) list.push(value);
}

function readTextOrNull(path: string): string | null {
  if (!existsSync(path)) return null;
  return readFileSync(path, 'utf8');
}

function stripFrontmatter(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  if (lines[0] !== '---') return markdown;
  const close = lines.findIndex((line, index) => index > 0 && line === '---');
  if (close === -1) return markdown;
  return lines.slice(close + 1).join('\n');
}

function firstHeading(markdown: string): string {
  for (const line of stripFrontmatter(markdown).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^#{1,6}\s+\S/.test(trimmed)) return trimmed;
  }
  return '';
}

function ruleDirectories(languages: readonly string[], frameworks: readonly string[]): string[] {
  const dirs: string[] = [];
  for (const language of languages) {
    for (const dir of languageCapability(language).ruleDirs) pushUnique(dirs, dir);
  }
  for (const framework of frameworks) {
    for (const dir of frameworkCapability(framework).ruleDirs) pushUnique(dirs, dir);
  }
  return dirs;
}

function listRuleFiles(eccRoot: string, dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(join(eccRoot, 'rules', dir));
  } catch {
    return [];
  }
  const markdown = entries.filter((name) => name.endsWith('.md') && name !== 'hooks.md');
  const preferred = RULE_FILE_ORDER.filter((name) => markdown.includes(name));
  const rest = markdown.filter((name) => !RULE_FILE_ORDER.includes(name)).sort();
  return [...preferred, ...rest];
}

export interface RuleSelection {
  readonly rules: string[];
  readonly bodies: Map<string, string>;
}

/** Common rules first, then each language/framework rule directory in order. */
export function collectRules(
  eccRoot: string,
  languages: readonly string[],
  frameworks: readonly string[]
): RuleSelection {
  const rules: string[] = [];
  const bodies = new Map<string, string>();
  const add = (rel: string, raw: string | null): void => {
    if (raw === null) return;
    pushUnique(rules, rel);
    bodies.set(rel, stripFrontmatter(raw).trim());
  };
  for (const file of RULE_FILE_ORDER) {
    const rel = `rules/common/${file}`;
    add(rel, readTextOrNull(join(eccRoot, rel)));
  }
  for (const dir of ruleDirectories(languages, frameworks)) {
    for (const file of listRuleFiles(eccRoot, dir)) {
      const rel = `rules/${dir}/${file}`;
      add(rel, readTextOrNull(join(eccRoot, rel)));
    }
  }
  return { rules, bodies };
}

function agentCandidates(languages: readonly string[], frameworks: readonly string[]): string[] {
  const names: string[] = [];
  for (const language of languages) {
    for (const agent of languageCapability(language).agents) pushUnique(names, agent);
  }
  for (const framework of frameworks) {
    for (const agent of frameworkCapability(framework).agents) pushUnique(names, agent);
  }
  return names;
}

export interface AgentSelection {
  readonly agents: string[];
  readonly unavailableAgents: string[];
  readonly bodies: Map<string, string>;
}

/** Ordered union of language + framework agents; missing files land in `unavailableAgents`. */
export function collectAgents(
  eccRoot: string,
  languages: readonly string[],
  frameworks: readonly string[]
): AgentSelection {
  const agents: string[] = [];
  const unavailableAgents: string[] = [];
  const bodies = new Map<string, string>();
  for (const name of agentCandidates(languages, frameworks)) {
    const rel = `agents/${name}.md`;
    const raw = isSafeAgentName(name) ? readTextOrNull(join(eccRoot, rel)) : null;
    if (raw === null) {
      unavailableAgents.push(name);
      continue;
    }
    agents.push(name);
    bodies.set(name, stripFrontmatter(raw).trim());
  }
  return { agents, unavailableAgents, bodies };
}

function skillCandidates(languages: readonly string[], frameworks: readonly string[]): string[] {
  const names: string[] = [];
  for (const language of languages) {
    for (const skill of ECC_SKILLS_BY_LANGUAGE[language] ?? []) pushUnique(names, skill);
  }
  for (const framework of frameworks) {
    for (const skill of ECC_SKILLS_BY_FRAMEWORK[framework] ?? []) pushUnique(names, skill);
  }
  return names;
}

/** Installed coding skills for the selected languages/frameworks (metadata only). */
export function collectSkills(
  eccRoot: string,
  languages: readonly string[],
  frameworks: readonly string[]
): EccCodingSkill[] {
  const out: EccCodingSkill[] = [];
  for (const name of skillCandidates(languages, frameworks)) {
    const rel = `skills/${name}/SKILL.md`;
    const raw = readTextOrNull(join(eccRoot, rel));
    if (raw === null) continue;
    out.push({ name, path: rel, heading: firstHeading(raw) });
  }
  return out;
}
