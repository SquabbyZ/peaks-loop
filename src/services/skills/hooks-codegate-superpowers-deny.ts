// Layer 3 of the Worktree Governance 3-layer design (see
// .peaks/memory/2026-07-29-worktree-layer3-deny.md). The gateway is the IDE
// native `permissions.deny` list — Claude Code refuses to invoke any Skill
// listed there BEFORE the LLM even sees it. This is the strongest of the three
// layers because it bypasses the LLM's tool-call decision entirely: the IDE
// matches the deny entry against the Skill's namespace and returns a
// permission error, so the LLM observes "skill not available" rather than
// "skill denied" — true fail-closed.
//
// The list is intentionally tiny: only skills that the superpowers chain
// *forces* downstream from peaks-loop work paths. We do NOT deny every
// superpowers skill — only the one whose `description` field or SKILL.md body
// recommends `git worktree add` / native worktree tools as a step. Anything
// else stays available as a reference (peaks-code's
// references/external-skill-invocation.md already describes every other
// superpowers skill as informational).
//
// The IDE expects the deny entry in the form `UseSkill(<skill-id>)`. The
// prefix is fixed; the skill id is the namespace-qualified name. We render
// the entries at install time and at uninstall time so the sentinel list is
// the single source of truth.

/**
 * The set of Skills whose use is denied at the IDE permissions layer for
 * every `peaks hooks install` call. Each entry is the namespace-qualified
 * skill id; the helper `formatSuperpowersDenyEntry` wraps it in the IDE's
 * `UseSkill(...)` envelope.
 *
 * new skill, append its id here and re-run `peaks hooks install`. The list
 * is also the inverse for uninstall: `removeHookInstall` rebuilds the deny
 * list by filtering out anything whose wrapped form matches one of these
 * ids.
 *
 * denied so the superpowers chain cannot silently override peaks-code.
 * All four are referenced by `superpowers:using-superpowers` as the
 * "bug → systematic-debugging / TDD / verification-before-completion /
 * recursion via using-superpowers" auto-routing pattern — denying the
 * trigger removes the auto-routing surface while leaving all four
 * still readable as reference material from
 * `references/external-skill-invocation.md`.
 */
export const SUPERPOWERS_DENIED_SKILLS: ReadonlyArray<string> = [
  // superpowers:using-git-worktrees is the chain's "ground zero" — its
  // SKILL.md (lines 47-99) literally instructs the LLM to run
  // `git worktree add`. Denying this Skill at the IDE layer prevents the
  // LLM from ever receiving that prompt.
  'superpowers:using-git-worktrees',
  // auto-route. Without this entry the chain can preempt the current bee
  // any time a bug report surfaces. Reference-only via
  // references/external-skill-invocation.md §systematic-debugging.
  'superpowers:systematic-debugging',
  // pairs with bug reports (write-a-failing-test-first). Reference-only
  // via references/external-skill-invocation.md §test-driven-development.
  'superpowers:test-driven-development',
  // deny the verification-before-completion trigger that the chain uses to
  // override "declare done" claims from peaks-code. Reference-only via
  // references/external-skill-invocation.md §verification-before-completion.
  'superpowers:verification-before-completion',
  // itself. Without this entry the chain auto-spawns another
  // "using-superpowers" Skill call right after the previous chain step,
  // creating the recursive override pattern that peaks-loop's L1 guard
  // cannot see through. Reference-only via
  // references/external-skill-invocation.md §using-superpowers.
  'superpowers:using-superpowers'
];

export function formatSuperpowersDenyEntry(skillId: string): string {
  return `UseSkill(${skillId})`;
}

export const SUPERPOWERS_DENY_SENTINELS: ReadonlySet<string> = new Set(
  SUPERPOWERS_DENIED_SKILLS.map(formatSuperpowersDenyEntry)
);
