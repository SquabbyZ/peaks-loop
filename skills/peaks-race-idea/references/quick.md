# Race-idea quick reference

## Compact table

| Field | One line |
|---|---|
| Who raised it | requester and business owner |
| Verbatim | the original sentence, unchanged |
| Scenario | who, when, stuck where |
| Acceptance | one condition someone else can check |
| Not doing | what this version excludes |

## True/false tests

Ask all four; a "no" to any is a reason, not a veto — say which one failed.

1. **Goal** — does it move a goal the person can name?
2. **Common need** — do others have the same problem, or is this one voice?
3. **Existing solution** — is there already a way to solve it (including "do nothing")?
4. **Willingness** — does the person actually want to solve it, or only to be heard?

## Value sentence

One sentence, two halves: what the user gets, and what the business gets. If either half is
empty, the requirement is not ready for the full lane.

## Route matrix

| Situation | Route |
|---|---|
| Worth discovery (modeling, MVU, priority needed) | `peaks-idea` |
| Clear enough to write; scope and acceptance confirmed | `peaks-prd` |
| Pseudo-requirement, or the cost outweighs the value | not now, with the condition that would change it |
| More than one requirement, or a portfolio decision | `peaks-idea` (it owns the list and the roadmap) |

## Mode in one line

- toC: who pays, who uses, which journey step breaks, which emotion.
- toB: four roles, which workflow, which approval, what ROI.
- toG: which policy, which security class, who signs acceptance.

## Visual explanations (optional, reference only)

When a compact requirement note would be clearer with a diagram, read
`visual-explanations.md` for the optional external visualization skills and the
consent-gated `npx -y skills@latest use <owner>/<repo>@<skill>` temporary form. Save assets
under `.peaks/_runtime/<sessionId>/idea/visuals/<rid>/`, never in the project root; a visual
never replaces the note or its true/false tests and never turns an unmentioned fact into a
requirement.
