// tests/unit/skills/browser-evidence-policy.test.ts
//
// The Playwright MCP evidence policy is prose, so nothing compiles it. This file
// reads the REAL shipped copies from disk and pins the rule the slice requires:
// every capture lands on disk under the session's quality/browser directory with
// a `filename`, the context receives a one-line summary plus the path, reads are
// targeted, the page is closed, evidence over 2 KB goes to disk, no image bytes
// or secrets enter the report, the cost is measured with `peaks code
// context-audit`, and Playwright stays MCP-only with no runtime dependency.
//
// The same bytes ship in peaks-quality, peaks-race-quality and peaks-code: a
// cross-skill `../...` citation breaks a standalone skill install, so the three
// copies are held byte-identical rather than cross-linked.
//
// Dimensions covered:
//   - render:      every shipped copy carries the policy markers
//   - behavior:    the skills cite the file; the filename rule names the
//                  directory; Playwright stays out of runtime dependencies
//   - integration: the three copies are byte-identical on the real tree
//   - a11y:        omitted — documentation has no human-facing surface of its own

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/skills/browser-evidence-policy.test.ts',
  ['render', 'behavior', 'integration'],
  [{ dim: 'a11y', reason: 'the policy is documentation; assertion messages are its only surface' }]
);

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const BROWSER_WORKFLOW = join(
  REPO_ROOT,
  'skills',
  'peaks-code',
  'references',
  'browser-workflow.md'
);
const PACKAGE_JSON = join(REPO_ROOT, 'package.json');

/** Every skill that ships a byte-identical copy of the policy. */
const POLICY_SKILLS = ['peaks-quality', 'peaks-race-quality', 'peaks-code'] as const;

/** The policy markers every copy must carry. */
const POLICY_MARKERS = [
  'browser_snapshot',
  'browser_take_screenshot',
  'browser_evaluate',
  'filename',
  '.peaks/_runtime/<sessionid>/quality/browser/',
  'one-line summary',
  'targeted slice',
  'browser_close',
  'close the page',
  '2 kb',
  'playwright cli',
  'e2e',
  'dev/ci option',
  'no runtime dependency',
  'context-audit',
  'base64',
  'pii',
  'cookies',
  'session tokens',
  'storage state',
  'mcp-only',
  'no new cli verb'
] as const;

/** The automatic-fallback markers every shipped copy must carry. */
const AUTOMATIC_FALLBACK_MARKERS = [
  'automatic fallback default',
  'immediately',
  'without waiting',
  'plugin-namespaced',
  'mcp__plugin_playwright_playwright__*',
  'browser_file_upload'
] as const;

function policyPath(skill: string): string {
  return join(REPO_ROOT, 'skills', skill, 'references', 'browser-evidence.md');
}

function read(path: string): string {
  return readFileSync(path, 'utf8');
}

/** Prose wraps; a marker split across two lines is still one phrase. */
function normalized(path: string): string {
  return read(path).toLowerCase().replace(/\s+/g, ' ');
}

describe('(render) every shipped policy copy carries every marker', () => {
  it('when the peaks-quality copy is read, should carry every policy marker', () => {
    // given: the shipped peaks-quality browser-evidence reference
    // when: it is normalized and searched for the required markers
    // then: every marker is present, so a later edit cannot drop the rule
    const reference = normalized(policyPath('peaks-quality'));
    for (const marker of POLICY_MARKERS) {
      expect(reference, `peaks-quality copy must contain "${marker}"`).toContain(marker);
    }
  });

  it('when the peaks-race-quality copy is read, should carry every policy marker', () => {
    // given: the shipped peaks-race-quality browser-evidence reference
    // when: it is normalized and searched for the required markers
    // then: every marker is present
    const reference = normalized(policyPath('peaks-race-quality'));
    for (const marker of POLICY_MARKERS) {
      expect(reference, `peaks-race-quality copy must contain "${marker}"`).toContain(marker);
    }
  });

  it('when the peaks-code copy is read, should carry every policy marker', () => {
    // given: the shipped peaks-code browser-evidence reference
    // when: it is normalized and searched for the required markers
    // then: every marker is present
    const reference = normalized(policyPath('peaks-code'));
    for (const marker of POLICY_MARKERS) {
      expect(reference, `peaks-code copy must contain "${marker}"`).toContain(marker);
    }
  });

  it('when each shipped policy copy is read, should carry the automatic fallback markers', () => {
    // given: the three shipped browser-evidence copies
    // when: each is normalized and searched for the automatic fallback rule
    // then: every copy switches immediately without waiting and detects plugin-namespaced tools
    for (const skill of POLICY_SKILLS) {
      const reference = normalized(policyPath(skill));
      for (const marker of AUTOMATIC_FALLBACK_MARKERS) {
        expect(reference, `${skill} copy must contain "${marker}"`).toContain(marker);
      }
    }
  });
});

describe('(behavior) the skill workflows reference the shared policy', () => {
  it('when the peaks-quality skill is read, should cite the browser-evidence file', () => {
    // given: the full quality lane skill body
    // when: it is searched for the reference link
    // then: the policy file is cited before the browser is driven
    expect(read(join(REPO_ROOT, 'skills', 'peaks-quality', 'SKILL.md'))).toContain(
      'references/browser-evidence.md'
    );
  });

  it('when the peaks-race-quality skill is read, should cite the browser-evidence file', () => {
    // given: the fast quality lane skill body
    // when: it is searched for the reference link
    // then: the policy file is cited before the browser is driven
    expect(read(join(REPO_ROOT, 'skills', 'peaks-race-quality', 'SKILL.md'))).toContain(
      'references/browser-evidence.md'
    );
  });

  it('when the peaks-code browser workflow is read, should cite the browser-evidence file', () => {
    // given: the peaks-code headed-browser workflow reference
    // when: it is searched for the same-directory policy link
    // then: the shared policy is cited and the filename rule is restated
    const workflow = read(BROWSER_WORKFLOW);
    expect(workflow).toContain('browser-evidence.md');
    expect(workflow).toContain('filename');
  });

  it('when the browser workflow is read, should pin namespace-agnostic detection and automatic fallback', () => {
    // given: the peaks-code headed-browser workflow reference
    // when: its Playwright MCP detection text is read
    // then: plugin-namespaced tools are accepted and fallback needs no explicit user request
    const workflow = read(BROWSER_WORKFLOW);
    expect(workflow).toContain('mcp__plugin_playwright_playwright__*');
    expect(workflow).toContain('automatic fallback default');
    expect(workflow).toContain('plugin-namespaced');
    expect(workflow).toContain('immediately');
  });

  it('when the canonical browser guidance is scanned, should not keep the explicit-request-only gate', () => {
    // given: the canonical workflow and the three evidence policy copies
    // when: each source is searched for stale explicit-request-only phrasing
    // then: the stale gate phrases are absent so the automatic default cannot regress
    const sources = [
      read(BROWSER_WORKFLOW),
      ...POLICY_SKILLS.map((skill) => read(policyPath(skill)))
    ];
    for (const source of sources) {
      expect(source).not.toContain('fall back to Playwright MCP only when the user');
      expect(source).not.toContain('Playwright MCP fallback only');
      expect(source).not.toContain('Fall back to **Playwright MCP** only');
    }
  });

  it('when the filename rule is read, should require the session quality directory', () => {
    // given: the shipped policy copy
    // when: the filename sentence and its target directory are read
    // then: the mandatory argument is a filename under the quality/browser dir
    const reference = normalized(policyPath('peaks-quality'));
    expect(reference).toContain('must pass a `filename` under');
    expect(reference).toContain('.peaks/_runtime/<sessionid>/quality/browser/');
  });

  it('when package.json is read, should keep Playwright out of runtime dependencies', () => {
    // given: the repository package manifest
    // when: the runtime dependency map is read
    // then: Playwright remains dev-only, so the policy adds no runtime dependency
    const manifest = JSON.parse(read(PACKAGE_JSON)) as {
      dependencies?: Record<string, string>;
    };
    expect(manifest.dependencies?.playwright).toBeUndefined();
    expect(manifest.dependencies?.['@playwright/test']).toBeUndefined();
  });
});

describe('(integration) the three shipped copies are byte-identical', () => {
  it('when the three copies are hashed, should all share one sha256', () => {
    // given: the three shipped browser-evidence copies
    // when: each file's sha256 is computed
    // then: there is exactly one hash, so a standalone install gets the same rule
    const hashes = POLICY_SKILLS.map((skill) =>
      createHash('sha256')
        .update(read(policyPath(skill)))
        .digest('hex')
    );
    expect(new Set(hashes).size).toBe(1);
  });
});
