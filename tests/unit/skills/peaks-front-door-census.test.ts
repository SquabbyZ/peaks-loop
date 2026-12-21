// tests/unit/skills/peaks-front-door-census.test.ts
//
// The census of the default-front-door change, held to the real tree: the two
// front-door descriptions move (peaks-compose and peaks-solo), the two quality
// lanes are the only later additions, the plugin manifest re-renders from those
// descriptions, both lint baselines keep their 39-skill population, and the
// routing modules are named by the scan-coverage declaration that ratchets the
// shipped skill tree.
//
// Dimensions:
//   - integration: the shipped skills tree, the plugin manifest, both baselines
//     and the scan-coverage declaration
//   - behavior:    the changed-description set the diff holds to
//   - render:      the manifest skill count and the recorded descriptions
//   - a11y:        omitted — no human-facing message is asserted here

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { parse as parseYaml } from 'yaml';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/skills/peaks-front-door-census.test.ts',
  ['integration', 'behavior', 'render'],
  [{ dim: 'a11y', reason: 'no human-facing message is asserted here' }]
);

const REPO_ROOT = resolve(__dirname, '..', '..', '..');
const SKILLS_ROOT = join(REPO_ROOT, 'skills');
const MANIFEST = join(REPO_ROOT, '.claude-plugin', 'marketplace.json');
const QUALITY_BASELINE = join(REPO_ROOT, '.peaks', 'lint', 'skill-quality-baseline.json');
const PLAIN_BASELINE = join(REPO_ROOT, '.peaks', 'lint', 'plain-language-baseline.json');
const SCAN_COVERAGE = join(REPO_ROOT, '.husky', 'scan-coverage.mjs');
const ROUTING_MODULES = [
  join(SKILLS_ROOT, 'peaks-compose', 'lib', 'routing.mjs'),
  join(SKILLS_ROOT, 'peaks-compose', 'lib', 'routing.d.mts')
];

/** Every `SKILL.md` under the tree, by its own directory name. */
function skillNamesOnDisk(): string[] {
  const names: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === 'SKILL.md') names.push(full.split(/[\\/]/).at(-2) ?? '');
    }
  };
  walk(SKILLS_ROOT);
  return names.sort();
}

/** Remove the shared loop-hygiene block; its byte-identity test governs that text. */
function withoutHygieneBlock(text: string): string {
  const start = text.indexOf('<!-- peaks:loop-hygiene');
  if (start === -1) return text;
  const endMarker = '<!-- /peaks:loop-hygiene -->';
  const end = text.indexOf(endMarker, start);
  if (end === -1) return text;
  return text.slice(0, start) + text.slice(end + endMarker.length);
}

/**
 * Remove the `## Output contract` section (heading to the next level <=2
 * heading or EOF). The rubric gate governs that section's own content; this
 * guard keeps the rest of each skill's body pinned.
 */
function withoutOutputContractSection(text: string): string {
  const lines = text.split('\n');
  const kept: string[] = [];
  let skipping = false;
  let fence: string | null = null;
  for (const line of lines) {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch !== null) {
      const marker = (fenceMatch[1] ?? '')[0] ?? '';
      if (fence === null) fence = marker;
      else if (marker === fence) fence = null;
    }
    if (!skipping) {
      if (fence === null && /^##\s+Output contract\s*$/i.test(line.trim())) {
        skipping = true;
        continue;
      }
      kept.push(line);
    } else if (fence === null && /^#{1,2}\s/.test(line.trim())) {
      skipping = false;
      kept.push(line);
    }
  }
  return kept.join('\n');
}

/** The description a SKILL.md declares. */
function descriptionOf(file: string): string {
  const text = readFileSync(file, 'utf8');
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (match?.[1] === undefined) throw new Error(`${file} has no frontmatter`);
  const parsed = parseYaml(match[1]) as { description?: unknown } | null;
  return String(parsed?.description ?? '');
}

describe('(integration) the shipped tree keeps its population', () => {
  it('when the skills tree is walked, should still hold 39 skills', () => {
    // given: the shipped skills tree
    // when: every SKILL.md is counted
    // then: the two quality lanes are the only additions
    expect(skillNamesOnDisk()).toHaveLength(39);
  });

  it('when the two routing modules are looked for, should both ship', () => {
    // given: the new routing module and its declaration
    // when: each path is checked
    // then: both exist under the composer's lib/
    for (const path of ROUTING_MODULES) expect(existsSync(path)).toBe(true);
  });

  it('when the plugin manifest is read, should carry 39 skills with the shipped descriptions', () => {
    // given: the rendered plugin manifest
    // when: its skill entries and the two moved descriptions are read
    // then: the count is 39 and each entry matches its SKILL.md
    const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8')) as {
      plugins: Array<{ skills: Array<{ name: string; description: string }> }>;
    };
    const skills = manifest.plugins[0]?.skills ?? [];
    expect(skills).toHaveLength(39);
    for (const name of ['peaks-compose', 'peaks-solo']) {
      const entry = skills.find((skill) => skill.name === name);
      expect(entry?.description).toBe(descriptionOf(join(SKILLS_ROOT, name, 'SKILL.md')).trimEnd());
    }
  });

  it('when both lint baselines are read, should keep the 39-skill population', () => {
    // given: the skill-quality and plain-language baselines
    // when: their populations are counted
    // then: neither moved and neither gained a front-door finding
    const quality = JSON.parse(readFileSync(QUALITY_BASELINE, 'utf8')) as {
      skills: Record<string, unknown>;
    };
    const plain = JSON.parse(readFileSync(PLAIN_BASELINE, 'utf8')) as {
      scannedFiles: number;
      findings: Array<{ file: string }>;
    };
    expect(Object.keys(quality.skills)).toHaveLength(39);
    expect(plain.scannedFiles).toBe(39);
    expect(
      plain.findings.filter((finding) => /peaks-(compose|solo)\/SKILL\.md$/.test(finding.file))
    ).toEqual([]);
  });

  it('when the scan-coverage declaration is read, should name the two new modules', async () => {
    // given: the declared scan-coverage population for skills/
    // when: the skills row is read
    // then: it ratchets 23 files and its reason names the routing pair
    type Entry = { at: string; files?: number; uncovered?: string };
    const module = (await import(pathToFileURL(SCAN_COVERAGE).href)) as {
      SCAN_COVERAGE: Entry[];
    };
    const row = module.SCAN_COVERAGE.find((entry) => entry.at === 'skills');
    expect(row?.files).toBe(23);
    expect(row?.uncovered).toContain('routing');
    expect(row?.uncovered).toContain('usage');
  });
});

describe('(behavior) only the named skills and the hygiene-count marker may move', () => {
  it('when the working tree is diffed against HEAD, should change no other skill', () => {
    // given: the tracked tree and the committed tip
    // when:  the changed SKILL.md files are listed
    // then:  only the named skills and the marker count may differ
    const changed = execFileSync('git', ['diff', '--name-only', 'HEAD', '--', 'skills'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      windowsHide: true
    })
      .split(/\r?\n/)
      .filter((path) => path.endsWith('/SKILL.md'));
    // `peaks-maker` is named for the stage-B skill failure-repair loop, which
    // adds the CLI validator contract and its SKILL.md entry. `peaks-reviewer`
    // and `peaks-sell` are named for the deterministic review guide and the
    // 人货场 3.0 growth diagnosis section. `peaks-ui`, `peaks-code`,
    // `peaks-race-code` and `peaks-race-design` are named for the consolidated
    // peaks-design fidelity/prototype reference links. `peaks-design` is
    // named for rid-2026-12-14-quality-install-compat, which records designlang
    // as an optional, on-demand add-on with the browser-mirror workaround. `peaks-content`
    // now documents optional visual-explanation references. `peaks-idea` and
    // `peaks-race-idea` carry the requirement value judgment, the six-dimension
    // readiness check and the positive/negative example bank. `peaks-rd` now carries
    // the architecture methodology alongside `peaks-code`; `peaks-qa` carries the
    // AI-assisted API testing reference; `peaks-methodology` links the knowledge-governance
    // reference; `peaks-eli5` pairs plain words with the optional visual explanations.
    // Every other skill's existing text stays pinned.
    const allowed = new Set([
      'peaks-compose',
      'peaks-solo',
      'peaks-quality',
      'peaks-race-quality',
      'peaks-code',
      'peaks-design',
      'peaks-content',
      'peaks-idea',
      'peaks-race-idea',
      'peaks-rd',
      'peaks-qa',
      'peaks-prd',
      'peaks-methodology',
      'peaks-eli5',
      'peaks-maker',
      'peaks-reviewer',
      'peaks-sell',
      'peaks-ui',
      'peaks-race-code',
      'peaks-race-design',
      'peaks-canvas',
      'peaks-race-canvas',
      // `peaks-txt` is named for moving its hard-rules section before the output contract.
      'peaks-txt',
      // `peaks-security-audit` is named for its Agent/MCP security checklist reference pointer.
      'peaks-security-audit',
      // The shared terminal-discovery block now follows the concurrency block in
      // every non-bee SKILL.md; these are the remaining top-level skills it touched.
      'peaks-audit',
      'peaks-doctor',
      'peaks-feishu',
      'peaks-final-review',
      'peaks-ide',
      'peaks-issue-fix-orchestrator',
      'peaks-mut',
      'peaks-ops',
      'peaks-resume',
      'peaks-slice-decompose',
      'peaks-sop',
      'peaks-status',
      'peaks-test'
    ]);
    const normalizeMarker = (text: string): string =>
      text.replace(/edit one, edit all \d+/i, 'edit one, edit all N');
    const unexpected = changed.filter((path) => {
      const name = path.split('/').at(-2) ?? '';
      if (allowed.has(name)) return false;
      const before = execFileSync('git', ['show', `HEAD:${path}`], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        windowsHide: true
      });
      const after = readFileSync(join(REPO_ROOT, path), 'utf8');
      // The shared loop-hygiene block is byte-identical across every skill and the
      // `## Output contract` section is governed by the rubric scorer; the census
      // pins each skill's remaining own text.
      const normalizeBody = (text: string): string =>
        normalizeMarker(
          withoutOutputContractSection(withoutHygieneBlock(text)).replace(/\r?\n$/, '')
        );
      return normalizeBody(before) !== normalizeBody(after);
    });
    expect(unexpected).toEqual([]);
  });
});

describe('(render) the two moved descriptions carry the front-door claim', () => {
  it('when the composer description is read, should open with the default-entry claim', () => {
    // given: the peaks-compose description
    // when: its first sentence is read
    // then: it is the default front door and the named-skill exclusion
    const description = descriptionOf(join(SKILLS_ROOT, 'peaks-compose', 'SKILL.md'));
    expect(description.startsWith('Default front door')).toBe(true);
    expect(description).toContain('request that names a skill');
    expect(description).not.toContain('request that fits one lane');
  });

  it('when the dispatcher description is read, should claim only the no-lane and sediment paths', () => {
    // given: the peaks-solo description
    // when: its claim is read
    // then: unnamed work belongs to peaks-compose and the five leaves stay named
    const description = descriptionOf(join(SKILLS_ROOT, 'peaks-solo', 'SKILL.md'));
    expect(description).toContain('Dispatcher');
    expect(description).toContain('NOT for');
    expect(description).toContain('peaks-compose');
    expect(description).toContain('zero-lane');
    for (const leaf of [
      '/peaks-code',
      '/peaks-content',
      '/peaks-doctor',
      '/peaks-issue-fix-orchestrator',
      '/peaks-sop'
    ]) {
      expect(description).toContain(leaf);
    }
  });
});
