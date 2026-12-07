const CANONICAL_2_0_DEV_PREFERENCE = `# Peaks-Loop dev preference (2.0 canonical)

> Project-local preference, captured from the 1.x install + re-rendered with the 2.0 vocabulary.
> Scope: applies to every iteration, adjustment, fix, or tweak on this project.
> Reading: read this **before** opening a new CLI command or routing a new feature through a CLI surface.

## Rule 1 — Skill-first, CLI-auxiliary

When designing or modifying a peaks-loop feature, default to the **skill-first** design. CLI commands are **invoked by the skill prompt** when they are the right primitive: a side effect that must be atomic, a gate that must be machine-enforced, a probe that needs structured JSON, or a backstop that prevents the LLM from skipping a step. Behaviour only an LLM in a skill prompt would use lives **in the relevant skill's SKILL.md**, not as a new CLI command. See \`.claude/rules/common/dev-preference.md\` for the decision template.

## Rule 2 — Dogfood on every adjustment

**Every adjustment, iteration, or fix-problem operation must be dogfood-tested in the current project before the work is declared complete.** No exceptions for "it's a small change", "just a comment update", or "just a SKILL.md line". The unit test suite is a subset of "current effect"; the dogfood is the full set. If a change passes unit tests but breaks a CLI command, the change is a regression.

## Rule 3 — Commits belong to the human

**No AI co-author trailer.** The commit is the human's. **Identity is global gitconfig only** (\`~/.gitconfig\`). Do not set, override, or shadow \`user.name\` / \`user.email\` at the repo level, via env vars, or via \`git -c user.*=...\`. The commit's recorded author and committer must both equal the global identity.
`;

const CANONICAL_2_0_CODING_STYLE_TS = `# TypeScript Coding Standards (2.0 canonical)

> Project-local standards, derived from the 1.x install + re-rendered with the 2.0 vocabulary.

- Apply project-local conventions before generic typescript guidance.
- Keep public APIs typed or documented according to typescript ecosystem norms.
- Do not add new \`any\` types; use explicit domain types, generics, or \`unknown\` with narrowing.
- Prefer standard tooling and existing project scripts for formatting, linting, tests, and coverage.
- peaks-rd must check this file before planning code changes in typescript projects.
`;

export const CANONICAL_2_0_COMMON_FILES: ReadonlyArray<{
  readonly relPath: string;
  readonly content: string;
}> = [
  { relPath: 'common/dev-preference.md', content: CANONICAL_2_0_DEV_PREFERENCE },
  {
    relPath: 'common/coding-style.md',
    content:
      '# Coding Standards (2.0 canonical)\n\n- Prefer simple, readable code over clever abstractions.\n- Keep functions focused and files cohesive.\n- Use immutable updates unless a language-specific convention explicitly favors mutation.\n- Validate user input, external data, file paths, and configuration at system boundaries.\n- Preserve existing project conventions when they are stricter than this baseline.\n'
  },
  {
    relPath: 'common/code-review.md',
    content:
      '# Code Review Standards (2.0 canonical)\n\n- Review diffs for correctness, maintainability, test coverage, and regression risk.\n- Treat missing tests for changed behavior as a blocker unless the change is documentation-only.\n- Verify code paths that handle filesystem, external APIs, credentials, user input, or generated artifacts.\n'
  },
  {
    relPath: 'common/security.md',
    content:
      '# Security Review Standards (2.0 canonical)\n\n- Never hardcode secrets, API keys, passwords, tokens, or credentials.\n- Do not send private code or secrets to external services without explicit user authorization.\n- Guard filesystem writes against path traversal, symlink, and junction escapes.\n- Require explicit confirmation for destructive actions, external state changes, and credential use.\n'
  },
  { relPath: 'typescript/coding-style.md', content: CANONICAL_2_0_CODING_STYLE_TS }
];
