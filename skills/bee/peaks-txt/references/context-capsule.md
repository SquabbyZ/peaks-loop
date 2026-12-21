# Context Capsule

A context capsule is the smallest durable context needed by downstream roles.

## Contents

- original request;
- goals and non-goals;
- confirmed decisions;
- assumptions;
- discarded options;
- risks;
- role-specific slices;
- skill-usage lessons and workflow habits worth reusing;
- staleness conditions.

Do not dump full conversations into downstream artifacts.

## Durable project memory

Only stable and reusable project facts should be marked for memory extraction. Use `.peaks/memory` as the project-local primary source. Keep TXT capsules and skill-usage lessons in local `.peaks/_runtime/<session-id>/txt/` by default; let Peaks SC sync or commit them only after explicit authorization or an active profile that clearly permits it.

## Memory kinds and provenance

- Mark each capsule item with its memory kind: working/recent context, episodic
  (what happened), semantic (a project fact/decision with validity), or procedural
  (a rule/skill/workflow). Do not mix a derived guess into a confirmed fact.
- Every extracted memory carries its source artifact/section and evidence level; when
  a fact changes, write the successor and keep the old validity window (for example
  "moved from MySQL to Postgres") instead of overwriting silently.
- A capsule is a read-model, not a dump: route reads by kind, keep broad lists out of
  the prompt, and include source attribution so a downstream role can re-check.
- A recurring failure is a rule or skill-evolution candidate, not only an experience
  note; a rule that code can enforce belongs in the gate/tests, not only in prose.
- Forget/archive is scoped and recorded; keep hard rules out of soft memory that
  rotation can archive (see `skills/peaks-code/references/step-11-memory-sediment.md`).
