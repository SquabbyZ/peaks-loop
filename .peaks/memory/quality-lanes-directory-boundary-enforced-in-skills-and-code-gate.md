---
name: quality-lanes-directory-boundary-enforced-in-skills-and-code-gate
description: Quality lanes directory boundary enforced in skills and code-gate
metadata:
  type: project
  sourceArtifact: .peaks/_runtime/2026-12-15-session-4c95a0/txt/handoff.md
---

`peaks-quality` and `peaks-race-quality` may write only under `.peaks/quality/` (durable config/scope/manifests/knowledge) and `.peaks/_runtime/<sessionId>/quality/` (ephemeral reports/evidence/ledger/browser/AI-eval/midscene/scratch). `skills/peaks-quality/SKILL.md` and `skills/peaks-race-quality/SKILL.md` carry the `## Directory boundary` rule; `src/services/hooks/quality-gate-containment.ts` + `pre-tool-code-gate.ts` enforce driver-scoped containment (lexical + canonical, fail-closed when projectRoot supplied and canonical null) with `PEAKS_CODE_PROHIBITED_DIRECT_EDIT`; `quality-tool-args.ts` defaults Midscene `--result-dir` to the session quality dir. Shipped in 5.1.9.
