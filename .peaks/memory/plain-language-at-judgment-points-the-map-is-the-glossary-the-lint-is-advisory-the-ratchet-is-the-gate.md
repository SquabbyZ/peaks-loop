---
name: plain-language-at-judgment-points-the-map-is-the-glossary-the-lint-is-advisory-the-ratchet-is-the-gate
description: plain language at judgment points — the map is the glossary, the lint is advisory, the ratchet is the gate
metadata:
  type: lesson
  sourceArtifact: .peaks/_runtime/2026-12-08-session-ec008e/txt/handoff.md
---

- **A jargon rule needs two things, not one:** a canonical term map (internal term -> plain phrase -> one-sentence explanation) that doubles as the glossary, and a check that only inspects judgment questions and option labels. Widening the check to prose rebuilds the false-positive class the rule exists to prevent.
- **The readiness lint is advisory for this rule; the whole-tree test is the gate.** `ok` stays true when only plain-language findings exist, so 17 baselined findings do not turn `peaks skill lint` red; the shrink-only baseline is what blocks a new finding.
- **Baseline identity is `file|term|moment|sha256(excerpt)`, never the line number.** The two live fixes shifted lines; a line-keyed baseline would have reported them as new findings.
- **Two implementations must move together:** `skills/peaks-maker/scripts/lib/readiness.mjs` mirrors the TS lint and is held by the parity test; `dimensions.mjs` treats plain-language findings as advisory so 33 existing skill scores do not drop.
- **Adding a skill is a census move:** the hygiene count (33 -> 34 in all 34 SKILL.md), `skill-quality-baseline.json`, `presence-role.ts`, both output-style copies and `.claude-plugin/marketplace.json` must move together.
- **After a QA repair, refresh the evidence the final review reads:** it collects `qa/test-reports` and `rd/code-review`, not the QA request artifact; stale fails there produce a false 4-dim fail. A PRD handoff larger than 10,240 bytes is truncated and makes `functional-completeness` inconclusive — a delivery limit, not a regression.
