# Lane pool — the five orchestrator-tier lanes the composer may plan with

This table is the ONLY source of lanes. The planner never invents one: a lane id
outside this table is refused with a plain message naming the nearest allowed
lanes, the profile stays `settled`, and no plan is written.

The `source` column names the lane's own `SKILL.md` and the section there that
states its acceptance gate; a guard test holds every row to the shipped tree.
The `methodCard` column names the lane's `role-method` card in the shipped
method-card table (`skills/peaks-methodology/references/method-cards.md`); the
planner annotates a node with that card plus the three systemic cards, and the
card table's digest is recorded beside this table's.
Bees and the `peaks-race-*` fast lanes have no rows: a bee is reached only
inside its orchestrator, and a fast lane is not a plan node in v2.

| laneId | tier | oneLine | input | output | acceptanceGate | humanConfirmation | source | methodCard |
|---|---|---|---|---|---|---|---|---|
| peaks-idea | orchestrator | Turns an unframed product need into an accepted idea brief, entity model and MVU roadmap | The person's natural-language need, a pasted doc or a Feishu link | `idea/brief-<rid>.md`, `idea/model-<rid>.md`, `idea/mvu-<rid>.md` | The five-field requirement gate in `idea/brief-<rid>.md`: the acceptance and not-doing columns are confirmed and frozen | The person confirms the mode, acceptance, not-doing and the MVP cut | `skills/peaks-idea/SKILL.md` — The flow (one step at a time, each with a user gate) | role-method:peaks-idea |
| peaks-design | orchestrator | Design governance for a code repository: audits a page, sets the visual direction and gates delivery against the design contract | A design-shaped request, the project design contract and the `peaks design check` findings | A design contract or direction, a remediation plan and conformance evidence at `design/check-<rid>.md` | The pre-delivery design conformance gate: `peaks design check --gate` returns pass, or the person accepts a source-only note | The person confirms the contract and the named visual direction | `skills/peaks-design/SKILL.md` — Default flow (spec §9.3) | role-method:peaks-design |
| peaks-code | orchestrator | Code-domain orchestrator: PRD to RD to QA to verdict to handoff inside a code repository | A formed requirement or PRD, the target repository and the frozen setpoint brief | Code changes in `src/**` and `tests/**`, QA evidence and review artifacts under the session runtime | The request's `qa-handoff` transition, verified by `peaks workflow verify-pipeline --rid <rid>` | The person confirms at each `[CONFIRM]` gate and accepts the final verdict | `skills/peaks-code/SKILL.md` — Scope (RL-8 — red line, locked 2026-07-08) | role-method:peaks-code |
| peaks-content | orchestrator | The non-code content pipeline: draft, edit, publish and archive, with tone, citation, length and PII gates | A topic or piece slug, the target channel, the tone, the length target and the publish deadline | `.peaks/content/drafts/<slug>.md` plus the published and archived versions | The edit stage's four gates (tone, factual-claim, length, no-PII) and the publish confirmation | The person confirms the final draft and target channel before any external write | `skills/peaks-content/SKILL.md` — Default runbook | role-method:peaks-content |
| peaks-ops | orchestrator | The production-operations lane: SLI and SLO, observability, progressive delivery and rollback, runbooks and cost | The service name, its runtime and the person's worst outage story | `ops/slo-<rid>.md`, `ops/observability-<rid>.md`, `ops/deploy-<rid>.md`, `ops/runbook-<rid>.md`, `ops/cost-<rid>.md` | The deploy gate: a rollback plan, an SLO and observability evidence must all exist before any production deploy | The person confirms the scope, the deploy plan and the rollback trigger | `skills/peaks-ops/SKILL.md` — The flow (one step at a time, each with a user gate) | role-method:peaks-ops |

## Adding a lane

An extra orchestrator-tier lane may join only with a row here AND an update to
the guard test in the same change. A row whose lane changes its gate text must
be updated by that lane in the same change; a gate-text drift is not
machine-comparable, and the guard's source-heading check is the part that can
be machine-checked.
