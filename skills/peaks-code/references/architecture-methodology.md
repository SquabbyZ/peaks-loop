# Architecture methodology — decide the structure before coding

Use this reference in the `peaks-code` technical-design step (before dispatching RD) and
whenever a change touches structure: a new module or service, a data model, an integration,
a security boundary, a non-functional requirement, or a legacy area whose boundaries are
unclear. It produces the reasoning the dispatch brief carries; the person confirms the
direction. It adds no CLI verb.

The method combines established practice — SEI's ATAM and quality-attribute scenarios,
ISO/IEC/IEEE 42010 viewpoints, the 4+1 and C4 view models, arc42, architectural decision
records, evolutionary-architecture fitness functions, and risk-driven architecting — and
scales from a one-file change to a multi-team system.

## 1. Start from quality attributes, not from style names

Write each quality requirement as a scenario with a measurable response:

- **Stimulus:** what happens, from whom, to which part, in which environment.
- **Response:** what the system must do.
- **Measure:** the number that says pass or fail (latency, availability, error rate, time to
  recover, cost).

Example: "When a customer submits an order during a peak sale, the order service returns an
id within 300 ms at p95; when payment times out after 5 s, it returns pending and reconciles
asynchronously."

An architecture choice names the scenarios it improves **and** the ones it makes worse.
"Microservices" is not a decision. "Split the order service so a checkout failure does not
stop browsing, accepting eventual consistency and an extra deploy unit" is one.

Trade-off map (ATAM-style), written before choosing:

- **Sensitivity point** — a choice that strongly moves one quality attribute.
- **Trade-off point** — a choice that moves several quality attributes in opposite directions.
- **Risk** — an unproven assumption the choice depends on.
- **Non-risk** — an assumption that is well understood here.

**Right-size the effort (risk-driven).** List the few risks that could make this change
fail, apply only the architecture techniques that reduce those risks, then ask whether
each risk is handled. Deep design is justified by risk, not by a rule that every change
deserves the same ceremony: a small, reversible change stays small, while a change that
touches several teams, consistency or state, data migration, a security boundary, or a
one-way door gets the full pass.

**Quality-attribute prompts.** Walk these five tensions before choosing: reliability
(resilience, availability, recovery), security (confidentiality, integrity, availability),
cost (usage, budgets, waste), operational excellence (observability, safe deployment), and
performance efficiency (scaling, load testing). They mirror the Azure Well-Architected
Framework pillars, and the point is the friction between them — more replicas widen the
attack surface and add write latency; fewer backups and less telemetry save cost and lose
reliability and observability. Make every compromise intentional, written down, and tied to
the requirement it serves; never trade security or an accepted acceptance criterion below
the agreed risk level.

## 2. Describe with only the views the change needs (4+1)

| View | Answers | Usual diagram | Audience |
|---|---|---|---|
| Scenarios | Who uses the system, and for what | use-case | everyone; drives and validates the other four |
| Logical | What domain concepts, objects and relations exist | class / entity | product and developer |
| Development | How code is split into modules/components and how they depend | component / module | programmer |
| Process | How it runs: concurrency, sync/async, messages | sequence / activity | integrator |
| Physical | Where it runs: nodes, network, topology | deployment | operations engineer |

State every view as **view name + diagram + one-line purpose + audience**. Do not draw all
five by reflex; pick the ones the change actually moves. The scenario view is not a fifth
parallel view — it is the set of use cases that drive and check the other four.

ISO/IEC/IEEE 42010 frames the same idea from the stakeholder side: identify the
stakeholders and their concerns, select a viewpoint for each concern so every concern is
framed by at least one view, then record the correspondence between views and the
rationale for the choices. A view that no stakeholder's decision depends on is optional.

**C4 as a software-focused zoom.** When the question is about software boundaries rather
than people and hardware, the C4 model is a lighter alternative or companion: **System
Context** (the system as one box, its users and external systems — for technical and
non-technical readers), **Container** (deployable units, databases, their technology and
communication), **Component** (inside one container, behind its interfaces), **Code**
(classes/interfaces — generate on demand, rarely hand-drawn). Draw only the levels that
add value; context and container usually earn their place, code usually does not. Prefer
diagrams-as-code (for example Structurizr DSL or Mermaid) so the model stays in the
repository and views stay consistent instead of drifting from the code.

## 3. Model when one of three symptoms appears

1. One sentence is read differently by two people → draw a flowchart or a state machine.
2. A sentence does not say the order (report first, or switch the backup first?) → draw a
   sequence diagram.
3. Changing one requirement, the impact can only be guessed → draw a requirement or
   dependency graph.

If none of the three appears, text is enough. Do not draw to satisfy a process: a diagram
nobody maintains teaches the team that modeling is paperwork. When a diagram is drawn, every
edge must answer where it starts, where it ends, and under which condition it applies.

## 4. Separate the domain from the machinery (DDD + spec-driven)

- **Ubiquitous language:** one word per business concept; keep a synonym table so product,
  code and tests mean the same thing.
- **Bounded contexts:** split where the meaning of a word or a rule changes; state each
  boundary, the context map, and the relationship across it (for example customer/supplier,
  shared kernel, conformist, anti-corruption layer, open host service with a published
  language, or separate ways).
- **Aggregates and invariants:** for each aggregate write what may never become false (for
  example "a closed ticket cannot be modified"). Invariants live in the domain model, not in
  scattered conditionals.
- **Spec is the single source of truth:** models, rules and acceptance are structured text
  before code; code and tests trace back to them.
- **Existing systems:** reverse-model first — domains, contexts, entities, rules — before
  adding features; record inconsistencies as findings instead of silently fixing them in
  the slice.
- **Layering:** the domain core imports no framework or database; external systems sit
  behind adapters.
- **Flow techniques:** pick the one that fits the problem — event storming (actor → command
  → rule → event), finite state machine, decision table for multi-condition rules, or
  BDD/EARS acceptance phrasing. Do not mix them for ceremony.

## 5. Options, decision, consequence (ADR)

After the diverge-and-grill step in `peaks-code`, record one decision record per structural
choice:

- **Context:** the requirement, constraints and quality scenarios forcing a choice.
- **Options:** each with the trade-off it buys and the assumption it could die on.
- **Decision:** the chosen option, why, who confirmed it and when.
- **Consequences:** what gets easier, what gets harder, new risks and follow-ups.
- **Status and review:** accepted, superseded by a named record, or when to revisit.

Keep the decision record to one to two pages, written in the present tense, with at least
two genuine options and honest cons. A lightweight Nygard record (title, status, context,
decision, consequences) is enough for most choices; the fuller MADR template adds decision
drivers and per-option pros and cons when the trade-off is close. An accepted record is
never rewritten in place: a new record supersedes it, and the old one keeps its link.
When the project commits architecture documents, store records beside the code (for
example docs/adr/NNNN-slug.md); otherwise they live in the session runtime and travel in
the handoff.

Keep the rejected options with the test that killed them. They stop the next reader from
re-litigating the same choice. Implementation never silently switches an option: when the
code disproves it, say so and re-run the decision.

## 6. Invariants become checks

For every chosen architecture, write the checks that would notice it decaying:

- **Dependency direction:** outer layers depend on inner ones, never the reverse; cycles are
  refused.
- **Boundary ownership:** one owner per store and contract; cross-context calls go through
  the declared interface.
- **Contracts:** schema and contract tests; API compatibility checked against the handoff.
- **Budgets:** p95 latency, bundle size, memory, query count measured against the quality
  scenario.
- **Migration and rollback:** expand-contract (add nullable → dual write and backfill →
  switch reads → stop dual write → drop the old column after a release) with a rollback
  path; an irreversible change needs an explicit reason.
- **Change impact:** mark which views and boxes a change touches; more than two boxes means
  re-estimate and re-test.
- **Review:** code review, QA and final review look at these checks too, not only at a green
  test run.

Classify each check as a **fitness function** (an objective test of an architectural
characteristic):

- **Atomic vs holistic** — one aspect (no dependency cycle) vs a combination (cache on and
  data freshness within a bound).
- **Triggered vs continuous** — runs on an event (commit, CI) vs runs all the time
  (production monitoring, alerting).
- **Static vs dynamic** — fixed pass/fail threshold vs a threshold that depends on context.
- **Automated vs manual** — unit/contract/perf test vs an approval or expert review.
- **Temporal** — time-bound checks, such as a reminder to review a dependency or
  certificate.

Start with atomic triggered checks in CI; add holistic and continuous checks where the
quality scenario needs them. A check nobody runs is not protection.

## 7. What the dispatch brief carries

- the quality attribute scenarios the change must satisfy;
- the views used (name + diagram + purpose + audience), or "no model needed" with the reason;
- the chosen option, rejected options and the decision record;
- boundaries, aggregates, invariants and the language glossary;
- the modeling-trigger result;
- fitness checks and risks to verify;
- any architecture question that needs the person. When an accepted acceptance criterion
  becomes infeasible, hand back to `peaks-idea` or `peaks-prd` — never change the setpoint
  inside implementation.

## 8. Durable architecture document outline (arc42)

When a project needs a lasting architecture description rather than a slice brief, arc42's
twelve sections are a proven outline: (1) introduction and goals, (2) constraints,
(3) context and scope, (4) solution strategy, (5) building block view, (6) runtime view,
(7) deployment view, (8) cross-cutting concepts, (9) architecture decisions, (10) quality
requirements, (11) risks and technical debt, (12) glossary. For a single slice, fill only
the sections the change touches; do not copy all twelve into every dispatch.

## 9. Anti-patterns

- Choosing a pattern from a conference talk before naming a quality scenario.
- Drawing every diagram for every change.
- An architecture document with no trade-off, no rejected option and no measure.
- Letting domain rules leak into controllers or ORM hooks.
- Treating "no differences found" or a passing contract test as proof the whole system is
  correct.
- Changing an accepted setpoint inside implementation.

## Sources

Maintainer's collected articles:

- 技术需求为什么要画UML/SYSML模型
- 系统架构设计师 4+1 视图
- 系统架构师8大知识域 (frameworks only)
- 领域驱动，规范落地：如何将 SDD 融入 DDD 架构设计？

Established practice verified on the web (2026-12-16):

- [SEI Architecture Tradeoff Analysis Method (ATAM) collection](https://sei.cmu.edu/library/architecture-tradeoff-analysis-method-collection/) — utility tree, scenarios, sensitivity and trade-off points, risks and non-risks.
- [ISO/IEC/IEEE 42010:2022 conceptual model](http://www.iso-architecture.org/42010/cm/index.html) — stakeholder, concern, viewpoint, view, correspondence.
- [C4 model](https://c4model.com/) — system context, container, component, code; diagrams as maps of the code.
- [arc42 overview](https://arc42.org/overview/) — twelve-section architecture documentation template.
- [Architecture decision records](https://adr.github.io/) and [MADR](https://github.com/adr/madr) — Nygard's lightweight format and the fuller Markdown ADR template.
- *Building Evolutionary Architectures* (Ford, Parsons, Kua) — fitness-function taxonomy: atomic/holistic, triggered/continuous, static/dynamic, automated/manual, temporal.
- George Fairbanks, *Just Enough Software Architecture* — risk-driven architecting ([InfoQ interview](https://www.infoq.com/articles/fairbanks-jesa/)).
- [Azure Well-Architected Framework pillars](https://learn.microsoft.com/azure/well-architected/pillars) — reliability, security, cost, operational excellence, performance efficiency and their trade-offs.
- [Martin Fowler: Bounded Context](https://martinfowler.com/bliki/BoundedContext.html) and [Ubiquitous Language](https://martinfowler.com/bliki/UbiquitousLanguage.html).
- [Thoughtworks Technology Radar: diagrams as code](https://www.thoughtworks.com/radar/techniques/diagrams-as-code) and [Structurizr](https://structurizr.com/).
