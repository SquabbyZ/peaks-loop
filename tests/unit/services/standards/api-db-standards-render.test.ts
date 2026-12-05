// tests/unit/services/standards/api-db-standards-render.test.ts
//
// The API / database / backend-security standards are framework capability, not
// one project's local law: every project that runs `peaks standards init/update`
// receives them. These tests pin the contract the PRD states (AC-P1-1..6):
//
//   1. render  — canonical header, the curated-baseline source line, and the
//                checker rule IDs the later `peaks api check` / `peaks db check`
//                slices implement.
//   2. behavior — a fresh project gets the three files; a second run reports them
//                `existing` and leaves their bytes alone; a hand-written file is
//                never overwritten.
//   3. integration — the generated AGENTS.md read section and the managed index
//                block both name the three files.
//
// The bodies must be project-neutral: the framework ships them downstream, so a
// downstream product name in the text would leak one consumer's domain.
//
// Omitting the `a11y` dimension: this slice has no user-facing surface of its own
// beyond the file contents and status strings that `render` and `behavior` cover.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  executeProjectStandardsInit,
  executeProjectStandardsUpdate
} from '~/src/services/standards/project-standards-service';
import {
  renderApiDesign,
  renderBackendSecurity,
  renderDatabaseDesign
} from '~/src/services/standards/standards-render-api-db';
import { API_CHECK_RULE_IDS } from '~/src/services/api-check/api-check-types';
import { DB_CHECK_ALL_RULE_IDS } from '~/src/services/db-check/db-check-types';

declareDimensions(
  'tests/unit/services/standards/api-db-standards-render.test.ts',
  ['render', 'behavior', 'integration'],
  [{ dim: 'a11y', reason: 'file content and status strings only; covered by render/behavior' }]
);

const NEW_STANDARDS = [
  '.peaks/standards/common/api-design.md',
  '.peaks/standards/common/database-design.md',
  '.peaks/standards/common/backend-security.md'
] as const;

let projectRoot: string;

function writePackageJson(root: string): void {
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'downstream-fixture',
      version: '0.0.0',
      scripts: { test: 'vitest run' }
    }),
    'utf8'
  );
}

function readStandard(root: string, relativePath: (typeof NEW_STANDARDS)[number]): string {
  return readFileSync(join(root, relativePath), 'utf8');
}

function statusOf(
  writes: ReadonlyArray<{ relativePath: string; status: string }>,
  relativePath: string
): string | undefined {
  return writes.find((write) => write.relativePath === relativePath)?.status;
}

beforeEach(() => {
  projectRoot = mkdtempSync(join(tmpdir(), 'peaks-api-db-standards-'));
  writePackageJson(projectRoot);
});

afterEach(() => {
  rmSync(projectRoot, { recursive: true, force: true });
});

describe('Scenario: render — canonical header and rule IDs', () => {
  it('when each standard is rendered, should open with a level-1 title and carry the curated baseline source', () => {
    // given: the three render functions
    // when: each one renders its body
    // then: the first line is a markdown level-1 heading and the source line is the canonical one
    for (const rendered of [renderApiDesign(), renderDatabaseDesign(), renderBackendSecurity()]) {
      const [firstLine] = rendered.split('\n');
      expect(firstLine).toMatch(/^# .+/);
      expect(rendered).toContain('Source: Peaks curated baseline');
    }
  });

  it('when the three bodies are read, should not name a single downstream project', () => {
    // given: the three rendered standards
    // when: the text is searched for the source project's name
    // then: no body carries it, so the framework text stays project-neutral
    const combined = [renderApiDesign(), renderDatabaseDesign(), renderBackendSecurity()].join(
      '\n'
    );
    expect(combined).not.toMatch(/modelbank/i);
  });

  it('when the API standard is rendered, should list every executable API rule ID', () => {
    // given: the rendered API standard
    // when: it is checked against the checker's OWN rule-ID set (not a re-typed copy)
    // then: every rule the checker implements appears in the standard, so a new
    //       checker rule cannot ship without a standard-table row
    const body = renderApiDesign();
    for (const ruleId of API_CHECK_RULE_IDS) {
      expect(body).toContain(ruleId);
    }
  });

  it('when the database standard is rendered, should list every executable database rule ID', () => {
    // given: the rendered database standard
    // when: it is checked against the checker's OWN rule-ID set (not a re-typed copy)
    // then: every rule the checker implements appears in the standard, so a new
    //       checker rule cannot ship without a standard-table row
    const body = renderDatabaseDesign();
    for (const ruleId of DB_CHECK_ALL_RULE_IDS) {
      expect(body).toContain(ruleId);
    }
  });

  it('when the security standard is rendered, should carry a human checklist instead of rule IDs', () => {
    // given: the rendered backend-security standard
    // when: its audit section is read
    // then: it names the manual checklist the PRD assigns it, and no checker rule ID
    const body = renderBackendSecurity();
    expect(body).toContain('安全检查表');
    expect(body).toContain('SSRF');
    expect(body).not.toMatch(/\b(?:API|DB)\d{3}\b/);
    // F28: pnpm 12's current install-script allowlist is `allowBuilds`; the old
    // `onlyBuiltDependencies` spelling must be named as legacy, not as current.
    expect(body).toContain('allowBuilds');
    expect(body).toContain('`onlyBuiltDependencies` 是旧字段');
  });
});

describe('Scenario: behavior — a fresh project gets the files, a second run leaves them alone', () => {
  it('when a fresh project is initialised, should create the three standards with the canonical header', () => {
    // given: an empty downstream project
    // when: the standards are initialised with apply
    // then: all three files exist and each opens with its own title and the source line
    executeProjectStandardsInit({ projectRoot, apply: true });
    expect(existsSync(join(projectRoot, NEW_STANDARDS[0]))).toBe(true);
    expect(existsSync(join(projectRoot, NEW_STANDARDS[1]))).toBe(true);
    expect(existsSync(join(projectRoot, NEW_STANDARDS[2]))).toBe(true);
    expect(readStandard(projectRoot, NEW_STANDARDS[0]).startsWith('# API Design Standards')).toBe(
      true
    );
    expect(
      readStandard(projectRoot, NEW_STANDARDS[1]).startsWith('# Database Design Standards')
    ).toBe(true);
    expect(
      readStandard(projectRoot, NEW_STANDARDS[2]).startsWith('# Backend Security Standards')
    ).toBe(true);
  });

  it('when the same project is updated again, should report the three files existing and keep their bytes', () => {
    // given: a project that already received the three standards
    // when: update runs a second time with apply
    // then: the files are existing, and neither their bytes nor their mtime moved
    executeProjectStandardsInit({ projectRoot, apply: true });
    const before = new Map(
      NEW_STANDARDS.map((relativePath) => [
        relativePath,
        {
          content: readStandard(projectRoot, relativePath),
          mtimeMs: statSync(join(projectRoot, relativePath)).mtimeMs
        }
      ])
    );
    const second = executeProjectStandardsUpdate({ projectRoot, apply: true });
    for (const relativePath of NEW_STANDARDS) {
      const previous = before.get(relativePath);
      expect(previous, relativePath).toBeDefined();
      expect(statusOf(second.plannedWrites, relativePath)).toBe('existing');
      expect(readStandard(projectRoot, relativePath)).toBe(previous?.content);
      expect(statSync(join(projectRoot, relativePath)).mtimeMs).toBe(previous?.mtimeMs);
    }
  });

  it('when a project already has a hand-written standard, should never overwrite it', () => {
    // given: a project with its own api-design.md
    // when: the standards are updated with apply
    // then: the user's bytes survive and the file is reported existing
    const relativePath = NEW_STANDARDS[0];
    mkdirSync(join(projectRoot, '.peaks', 'standards', 'common'), { recursive: true });
    const handwritten = '# House API law\n\nKEEP-ME-4c1d2e\n';
    writeFileSync(join(projectRoot, relativePath), handwritten, 'utf8');
    const result = executeProjectStandardsUpdate({ projectRoot, apply: true });
    expect(readStandard(projectRoot, relativePath)).toBe(handwritten);
    expect(statusOf(result.plannedWrites, relativePath)).toBe('existing');
  });
});

describe('Scenario: integration — the generated constitution names the three files', () => {
  it('when AGENTS.md is generated, should list the three files in the read section and the managed index', () => {
    // given: an empty downstream project
    // when: the standards are initialised with apply
    // then: the read section points at all three, and so does the managed index block
    executeProjectStandardsInit({ projectRoot, apply: true });
    const agents = readFileSync(join(projectRoot, 'AGENTS.md'), 'utf8');
    for (const relativePath of NEW_STANDARDS) {
      expect(agents).toContain(`- Read \`${relativePath}\``);
      expect(agents).toContain(`  - \`${relativePath}\``);
    }
    expect(agents).toContain('<!-- peaks-standards:index:start -->');
    expect(agents).toContain('<!-- peaks-standards:index:end -->');
  });
});
