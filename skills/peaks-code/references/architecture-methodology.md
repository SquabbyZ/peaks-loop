# Architecture methodology — decide the structure before coding

Use this reference in the `peaks-code` technical-design step (before dispatching RD) and whenever a change touches structure: a new module or service, a data model, an integration, a security boundary, a non-functional requirement, or a legacy area whose boundaries are unclear. It produces the reasoning the dispatch brief carries; the person confirms the direction. It adds no CLI verb.

The method combines established practice — SEI's ATAM and quality-attribute scenarios, ISO/IEC/IEEE 42010 viewpoints, the 4+1 and C4 view models, arc42, architectural decision records, evolutionary-architecture fitness functions, and risk-driven architecting — and scales from a one-file change to a multi-team system.

Architecture is the system's own concepts, properties, relationships and principles of design and evolution; an **architecture description** — views, models, documents, diagrams — is a snapshot of it, not the thing itself (a map is not the territory; ISO/IEC/IEEE 42010). The judgement behind the picture — what to abstract, what to drop, where to draw a line, what to trade — is the architecture; a diagram only records intent.

## 0. Translate the business architecture before the software structure

For a business-system change, first write the chain: business model (how money is made) → business architecture (value blocks, who does what, how they cooperate) → functional architecture (which tools support them) → technical architecture (how the tools are built). A menu tree is not a business architecture.

- Walk one concrete transaction end to end (sales order → plan/MRP → purchase missing material → production → shipping and settlement) and trace information, goods and money; every stock movement passes inventory and every confirmed document reaches finance.
- Layer the map: roles → touchpoints → MECE core business domains (sales, planning/production, procurement, inventory, finance) → shared foundation (master data, permissions, approval, BI) → external integrations. Keep same-layer blocks comparable in weight; an independent domain such as inventory serves several others.
- Show 2–3 key flow arrows; name business capabilities, not screens or menus, and drop jargon that blocks agreement.
- **Work one money example across every layer.** For a merchant's 98 yuan payable: five value stages (trusted collection → net-amount explanation → verify incoming funds cover it → release approval → arrival or exception), each with start, result and owner; the platform explains and approves, the institution executes, and settlement and refund share one fund control. Separate allocation (whose money it is) from reservation (how much is still spendable); a refund reserves first, so a concurrent refund and release can never both pass. Separate the clocks (credit, proof, match confirmation) and show each cross-layer decision as a row: business decision → application responsibility → data constraint → technical acceptance. Metrics: approval coverage, on-time initiation, arrival time.
- Carry three answers into the technical brief: where the money comes from, how goods, money and information move between roles, and which capabilities the system must hold. A boundary that ignores this map is re-drawn at integration time.

**Five architectures cooperate.** Business architecture sets the direction (strategy, capabilities — what the enterprise must be able to do — alongside processes that say how, organization responsibility, and rules); application architecture carries it (which system owns each capability, who owns shared master data such as stock, integration through API/message/sync, and coupling — N systems wired point to point in both directions grow to N×(N−1) connections, 10 systems → 90, so design an integration layer); data architecture connects information (sources, fact and dimension models, grain, keys, relations, one metric calibre such as whether returns subtract and which timestamp counts, plus master data, metadata, quality, lineage and batch vs real-time needs); technology architecture provides the base (compute, storage, network, middleware, deployment/ops — choose for compatibility, maintainability and cost, not novelty); security architecture runs through all of them (identity and SSO/MFA, least-privilege access control, data classification with encryption/masking/backup/audit and transport protection, network and application security, audit trail). Walk one order across all five — business rules → system owners (CRM/ERP/MES/WMS/BI) → shared codes and data model → reliable transfer → per-role permissions — and state what changes in each layer when one layer changes.

## 1. Start from quality attributes, not from style names

Write each quality requirement as a scenario with a measurable response:

- **Stimulus:** what happens, from whom, to which part, in which environment.
- **Response:** what the system must do.
- **Measure:** the number that says pass or fail (latency, availability, error rate, time to recover, cost).

Example: "When a customer submits an order during a peak sale, the order service returns an id within 300 ms at p95; when payment times out after 5 s, it returns pending and reconciles asynchronously."

An architecture choice names the scenarios it improves **and** the ones it makes worse. "Microservices" is not a decision. "Split the order service so a checkout failure does not stop browsing, accepting eventual consistency and an extra deploy unit" is one.

Trade-off map (ATAM-style), written before choosing:

- **Sensitivity point** — a choice that strongly moves one quality attribute.
- **Trade-off point** — a choice that moves several quality attributes in opposite directions.
- **Risk** — an unproven assumption the choice depends on.
- **Non-risk** — an assumption that is well understood here.

**Right-size the effort (risk-driven).** List the few risks that could make this change fail, apply only the architecture techniques that reduce those risks, then ask whether each risk is handled. Deep design is justified by risk, not by a rule that every change deserves the same ceremony: a small, reversible change stays small, while a change that touches several teams, consistency or state, data migration, a security boundary, or a one-way door gets the full pass.

**Know when not to design.** Complexity should grow with real business need, not with technical enthusiasm; a 3-person team and a 300-person team need different answers. Abstract from changes that already happened, not from imagined future channels — if a unified login interface is not a planned product capability, one simple implementation is enough until the second channel really appears; ask whether ahead-of-time design costs less than later rework. Refuse a technology offered as a remedy before the root cause is measured: if a page takes 800 ms in a third-party call while the database query takes 30 ms, Redis does not fix it — cut calls, set timeouts, cache what is allowed, load asynchronously, degrade non-core data. Compare total cost — development, deployment, operations, troubleshooting, team learning, maintenance — not initial build effort. Before adopting a component ask what problem it solves, what it adds in cost, and whether the benefit is larger at this stage. "Not worth solving this way yet" is a valid architecture answer, recorded with the condition that would change it.

**Focus and abstraction first.** Resources never match demand: pick at most three red-line quality goals for this version and downgrade the rest — twenty non-functional targets means none. Focus decides what to do; decomposition decides how to split; keep them apart. Abstraction means extracting only the attributes that answer the question (position, connections, direction and congestion for navigation — not asphalt grade): missing one decisive attribute (battery over-temperature) and dumping raw sensor waveforms are both failures. Constraints are design inputs (time, cost, team capability, legacy stack, compliance, usage scenario) — only "optimal under this constraint set" exists; architecture faces outward to the environment while design faces inward once boundaries are set; and a trade-off is a ranking with a stated loser, not a middle point. Write the choice down for the reader half a year later, who will otherwise remember a tidier reason.

**Quality-attribute prompts.** Walk these five tensions before choosing: reliability (resilience, availability, recovery), security (confidentiality, integrity, availability), cost (usage, budgets, waste), operational excellence (observability, safe deployment), and performance efficiency (scaling, load testing). They mirror the Azure Well-Architected Framework pillars, and the point is the friction between them — more replicas widen the attack surface and add write latency; fewer backups and less telemetry save cost and lose reliability and observability. Make every compromise intentional, written down, and tied to the requirement it serves; never trade security or an accepted acceptance criterion below the agreed risk level.

## 2. Describe with only the views the change needs (4+1)

| View | Answers | Usual diagram | Audience |
|---|---|---|---|
| Scenarios | Who uses the system, and for what | use-case | everyone; drives and validates the other four |
| Logical | What domain concepts, objects and relations exist | class / entity | product and developer |
| Development | How code is split into modules/components and how they depend | component / module | programmer |
| Process | How it runs: concurrency, sync/async, messages | sequence / activity | integrator |
| Physical | Where it runs: nodes, network, topology | deployment | operations engineer |

State every view as **view name + diagram + one-line purpose + audience**. Do not draw all five by reflex; pick the ones the change actually moves. The scenario view is not a fifth parallel view — it is the set of use cases that drive and check the other four.

**Choose the diagram by the decision, not by its name.** Diagram names are not one layer; start from who reads it and what they must decide. Eight kinds, each a question its reader asks: business architecture — which result belongs to which role; product architecture — what we offer to whom; functional architecture — what use cases must do; system architecture — how the parts cooperate; application architecture — who hosts and integrates; data architecture — which source is the authority for each fact; technology architecture — how it runs stably and safely; information architecture — how a user finds information. A pre-draw card answers nine things: who reads it, what decision it serves, what result they get, which object is designed, which concern is in focus, which abstraction layer, time or state, what missing detail blocks the decision, and which details to leave out. Converge on six view groups — business capability and value, product and function, system responsibility, application and integration, data and information, deployment and operation — and mark each with outcome → view → must-say. Walk one real path (for example a payment timeout whose callback arrives late) across the diagrams to expose conflicts. "Pick a diagram name first" is an anti-pattern. For payment-domain examples (global model, transaction core, clearing, ledger, reconciliation, wallet, bank/cross-border, verticals), the reference-only catalog in Sources indexes ~125 diagram topics; images stay in the original article.

ISO/IEC/IEEE 42010 frames the same idea from the stakeholder side: identify the stakeholders and their concerns, select a viewpoint for each concern so every concern is framed by at least one view, then record the correspondence between views and the rationale for the choices. A view that no stakeholder's decision depends on is optional.

**C4 as a software-focused zoom.** When the question is about software boundaries rather than people and hardware, the C4 model is a lighter alternative or companion: **System Context** (the system as one box, its users and external systems — for technical and non-technical readers), **Container** (deployable units, databases, their technology and communication), **Component** (inside one container, behind its interfaces), **Code** (classes/interfaces — generate on demand, rarely hand-drawn). Draw only the levels that add value; context and container usually earn their place, code usually does not. Prefer diagrams-as-code (for example Structurizr DSL or Mermaid) so the model stays in the repository and views stay consistent instead of drifting from the code.

## 3. Model when one of three symptoms appears

1. One sentence is read differently by two people → draw a flowchart or a state machine.
2. A sentence does not say the order (report first, or switch the backup first?) → draw a sequence diagram.
3. Changing one requirement, the impact can only be guessed → draw a requirement or dependency graph.

If none of the three appears, text is enough. Do not draw to satisfy a process: a diagram nobody maintains teaches the team that modeling is paperwork. When a diagram is drawn, every edge must answer where it starts, where it ends, and under which condition it applies.

## 4. Separate the domain from the machinery (DDD + spec-driven)

- **Ubiquitous language:** one word per business concept; keep a synonym table so product, code and tests mean the same thing.
- **Bounded contexts:** split where the meaning of a word or a rule changes; state each boundary, the context map, and the relationship across it (for example customer/supplier, shared kernel, conformist, anti-corruption layer, open host service with a published language, or separate ways).
- **Aggregates and invariants:** for each aggregate write what may never become false (for example "a closed ticket cannot be modified"). Invariants live in the domain model, not in scattered conditionals.
- **Spec is the single source of truth:** models, rules and acceptance are structured text before code; code and tests trace back to them.
- **Existing systems:** reverse-model first — domains, contexts, entities, rules — before adding features; record inconsistencies as findings instead of silently fixing them in the slice. For a legacy back-office refactor, read four cards first: role–permission–entry matrix (roles that see unrelated menus are a permission bug), data model (entity relations, duplicate fields, one authority per fact), state machines (with stuck states), and interfaces/jobs (sync what can be synced). Score candidates on core-flow impact, data accuracy and use frequency, then split into batches: data accuracy first, high-frequency core next, low-use merge/retire last; an entry with no log for 30 days is a retirement candidate and 60 days enters the retire review. Order the work: close data holes → fix state transitions → tighten permissions.
- **Modules on a diagram are not decoupled code.** Decoupling means deciding which facts, result meanings, completion conditions and recovery entries exist. A payout and its notification are two facts with two entry points: the payout use case and the notification worker. The anti-pattern is one `Pay` function chaining reserve → channel → capture → notify with one error, so retrying a failed notification can pay twice. Commit the success state with the pending notification (or outbox row) in the same local transaction; commit the reservation, payout order and pending channel operation together too; keep network calls outside the transaction; give events stable ids and dedupe on them. The ledger changes funds only through Reserve/Capture/Release, and a consumed hold is never released. Normalize channel codes: accepted (`code=0`) is not `SUCCESS`, timeout is not "unpaid", and a missing query or cancel capability belongs in the contract. Check seven things in code: where each rule lives, which fact each function owns, what each result means, where recovery starts, what data crosses a boundary, what happens on a duplicate, and which files a change touches.
- **Layering:** the domain core imports no framework or database; external systems sit behind adapters.
- **Flow techniques:** pick the one that fits the problem — event storming (actor → command → rule → event), finite state machine, decision table for multi-condition rules, or BDD/EARS acceptance phrasing. Do not mix them for ceremony.

**Layered styles, used deliberately.** A layered architecture splits responsibilities into layers where each upper layer is served by the lower one, dependencies point one way (upper → lower; lower knows nothing of upper), and abstraction increases downward. Classic four layers: presentation → business logic → data access → database. Stable interfaces let an implementation be swapped and keep a change to adjacent layers. Strict layering calls only the adjacent layer; relaxed layering allows a cross-layer call that trades coupling for performance — make that trade explicit. A layer is a logical view, not a deployment unit (microservices still layer internally), and too many layers become a layercake. Layering fits business systems whose rules and UI change often; it fits poorly for a small single-purpose or embedded function, a performance-critical path, or a data pipeline (pipe-and-filter is the better shape). DDD's dependency inversion is a deliberate refinement: dependencies point inward to the domain core.

**Decompose by what will change, then draw four boundaries.** Parnas (1972): hide the design decisions most likely to change (for example the storage format) behind stable interfaces, rather than splitting validate → compute → store → print, which makes one format change touch every module. Module boundaries follow change frequency and independent delivery/verification, not the org chart; too coarse and too fine both fail, and abstraction and decomposition come in pairs. Then draw four lines explicitly: module boundary (who belongs together), responsibility boundary (one owner per capability), data boundary (one authority may write a fact; others request it), system boundary (inside vs outside, crossed only by contract). Unclear-boundary symptoms: one small logic change breaks a wide area; an incident has no owner; a new feature must touch five modules; two controllers both drive one actuator. A contract names interface, protocol, timing and data format; the dangerous one is implicit ("everyone knows A is called before B"). No contract, no architecture — stable contracts are what make evolution safe.

**Batch or stream (data pipeline choice).** Batch accumulates then computes: precise, full history, hours to days late; stream computes as data arrives: seconds to milliseconds, approximate while a window is open. Lambda runs both — batch layer (full history), speed layer (recent data) and serving layer that merges views; merging needs monoid properties (associative, commutative, identity — sums and max merge; unique-visitor dedup does not) and costs two codebases ("Lambda tax"). Kappa treats everything as a stream: the durable queue is both channel and history, Offset 0 replays all and new results overwrite old; it needs replayable storage and exactly-once (for example Flink checkpoints), and is limited by queue retention and hard stream dedup metrics. Choose Lambda for full-history accuracy plus real-time together; Kappa for real-time first, small history, a small team or fast-changing algorithms; Kappa+ reads HDFS history directly. Record the choice as an ADR.

## 5. Options, decision, consequence (ADR)

After the diverge-and-grill step in `peaks-code`, record one decision record per structural choice:

- **Context:** the requirement, constraints and quality scenarios forcing a choice.
- **Options:** each with the trade-off it buys and the assumption it could die on.
- **Decision:** the chosen option, why, who confirmed it and when.
- **Consequences:** what gets easier, what gets harder, new risks and follow-ups.
- **Status and review:** accepted, superseded by a named record, or when to revisit.

Keep the decision record to one to two pages, written in the present tense, with at least two genuine options and honest cons. A lightweight Nygard record (title, status, context, decision, consequences) is enough for most choices; the fuller MADR template adds decision drivers and per-option pros and cons when the trade-off is close. An accepted record is never rewritten in place: a new record supersedes it, and the old one keeps its link. When the project commits architecture documents, store records beside the code (for example docs/adr/NNNN-slug.md); otherwise they live in the session runtime and travel in the handoff.

Keep the rejected options with the test that killed them. They stop the next reader from re-litigating the same choice. Implementation never silently switches an option: when the code disproves it, say so and re-run the decision. When a review finds a problem, record it as trigger → risk → decision needed → change → verification, and close the architecture discussion with one sentence: because scenario X occurs, we chose boundary Y, accepted cost Z, and verify it with evidence E.

## 6. Invariants become checks

For every chosen architecture, write the checks that would notice it decaying:

- **Dependency direction:** outer layers depend on inner ones, never the reverse; cycles are refused.
- **Boundary ownership:** one owner per store and contract; cross-context calls go through the declared interface.
- **Contracts:** schema and contract tests; API compatibility checked against the handoff.
- **Budgets:** p95 latency, bundle size, memory, query count measured against the quality scenario.
- **Migration and rollback:** expand-contract (add nullable → dual write and backfill → switch reads → stop dual write → drop the old column after a release) with a rollback path; an irreversible change needs an explicit reason. For a legacy migration name the owner of the switch and the rollback path (shadow → switch → rollback write ownership), and keep the old field for the agreed grace window.
- **Change impact:** mark which views and boxes a change touches; more than two boxes means re-estimate and re-test. Treat a change scenario as a test: a new channel code, a capability difference between institutions, a notification backlog, an independent ledger release, a migration — say which boxes change and which do not.
- **Review:** code review, QA and final review look at these checks too, not only at a green test run.

**Prove the architecture with scenarios, not with the picture.** A diagram shows intent; it cannot prove correctness. Walk normal, failure and change scenarios through it. Start with a scenario card: participants, normal result, key exception, money constraints, display conventions, review goal. Then ask five questions: what may each box decide; what does each arrow promise; when there is no intermediate result, what lets work continue; is each box a logical module or an independently deployed unit; when one thing changes, what else changes? Write two tables. **Fact ownership:** one fact, one authority; no cross-boundary writes. **Arrow contract:** for each arrow record input, receiver guarantee, result meaning, what happens when the response is lost, and the next action. Fix stable identities and idempotency scope early. List unknown results explicitly — reservation response lost, channel timeout, cancel intent, late success, ledger confirmation lost, notification failure — and for each the state kept and the recovery path. When splitting a logical module into a deployment unit, compare local transaction vs outbox boundary, partial completion, and cost. Correctness comes from implementation, tests, drills and observability evidence, never from the diagram. Write a quality scenario in four parts: condition, requirement, measure, evidence. A review checklist is the five questions above; a finding record closes with its evidence. Acceptance includes at least: the normal path, a notification failure then recovery, replay of a fact (dedupe, no double effect), refusal to release a consumed hold, and the change-scope test.

**Evolution test.** Ask how many places a new requirement must change: one is a good architecture, five acceptable, ten means the modules have grown together — the count is a more honest score than any architecture review grade. Evolution is the compound of accurate abstraction, clear boundaries and stable contracts.

Classify each check as a **fitness function** (an objective test of an architectural characteristic):

- **Atomic vs holistic** — one aspect (no dependency cycle) vs a combination (cache on and data freshness within a bound).
- **Triggered vs continuous** — runs on an event (commit, CI) vs runs all the time (production monitoring, alerting).
- **Static vs dynamic** — fixed pass/fail threshold vs a threshold that depends on context.
- **Automated vs manual** — unit/contract/perf test vs an approval or expert review.
- **Temporal** — time-bound checks, such as a reminder to review a dependency or certificate.

Start with atomic triggered checks in CI; add holistic and continuous checks where the quality scenario needs them. A check nobody runs is not protection.

## 7. What the dispatch brief carries

- the quality attribute scenarios the change must satisfy;
- the views used (name + diagram + purpose + audience), or "no model needed" with the reason;
- the chosen option, rejected options and the decision record;
- boundaries, aggregates, invariants and the language glossary;
- the fact ownership table, arrow contracts and unknown-result recovery paths;
- the modeling-trigger result;
- fitness checks and risks to verify;
- any architecture question that needs the person. When an accepted acceptance criterion becomes infeasible, hand back to `peaks-idea` or `peaks-prd` — never change the setpoint inside implementation.

## 8. Durable architecture document outline (arc42)

When a project needs a lasting architecture description rather than a slice brief, arc42's twelve sections are a proven outline: (1) introduction and goals, (2) constraints, (3) context and scope, (4) solution strategy, (5) building block view, (6) runtime view, (7) deployment view, (8) cross-cutting concepts, (9) architecture decisions, (10) quality requirements, (11) risks and technical debt, (12) glossary. For a single slice, fill only the sections the change touches; do not copy all twelve into every dispatch.

## 9. Anti-patterns

- Choosing a pattern from a conference talk before naming a quality scenario.
- Picking a diagram by its name first, or drawing a view no decision depends on.
- Drawing every diagram for every change; treating the diagram as proof of correctness.
- An architecture document with no trade-off, no rejected option and no measure.
- Adopting microservices, cache or a queue to look advanced before measuring the root cause; designing for imagined futures instead of observed change.
- Cutting modules by the org chart or by process step instead of change frequency.
- Over-layering into a layercake, or relying on an implicit contract nobody wrote down.
- Letting domain rules leak into controllers or ORM hooks.
- Treating "no differences found" or a passing contract test as proof the whole system is correct.
- Changing an accepted setpoint inside implementation.

## Sources

Maintainer's collected articles:

- 技术需求为什么要画UML/SYSML模型
- 系统架构设计师 4+1 视图
- 系统架构师8大知识域 (frameworks only)
- 领域驱动，规范落地：如何将 SDD 融入 DDD 架构设计？
- 什么是业务架构？一文给你讲透 (https://mp.weixin.qq.com/s/n4HCI8ba-elxIodLMGSKcQ) — business→functional→technical chain, main flow with information/goods/money, layered MECE map.
- 老王随想, 架构图别再乱画 series (2026-11-17 to 2026-12-16): 八类架构图与九问卡, 图画完了怎么证明架构合理 (https://mp.weixin.qq.com/s/NkK01RorZkGdyWYt-PD4oA), 图上分了模块代码为什么还没解耦, 商户应结 98 元为什么不能直接承诺明天到账 — diagram choice by decision, scenario walkthrough, arrow contracts, unknown-result recovery, code-level decoupling and cross-layer money flow.
- 大皮不皮, B端后台重构3天指南 (2026-11) — legacy back-office reverse-model, scoring, batched rollout and rollback.
- 金陵村舍布衣 (灵启软件工作室), 架构师最重要的能力，不是设计系统，而是知道什么时候不该设计 (2026-11-05) (https://mp.weixin.qq.com/s/LQTez4G_ICtjvlmmEJIbbA) — complexity follows real need, abstraction from observed change, diagnose before remedy, total cost.
- 陈天宇宙, 送架构图了，100多张经典「支付架构」图 (2026-12-04) (https://mp.weixin.qq.com/s/c4u6ijP9A7KpHny7n90afw) — reference-only catalog of ~125 payment architecture/flow diagrams (global model, transaction core, clearing, ledger, reconciliation, wallet, domestic ecosystem, bank/cross-border, AI payments, verticals); images stay in the original article and reuse needs the stated attribution ("已经获得陈天宇宙授权"); not copied into this repo.
- Leo聊系统思维, 架构师必须具备的8个底层能力 (2026-10-19) (https://mp.weixin.qq.com/s/nO4K1Fkx35HpY4UuaqTrpQ) — architecture vs architecture description (ISO 42010), abstraction/focus/decomposition (Parnas)/four boundaries/contracts/trade-offs/constraints/evolution.
- 细说软考高级架构, 46-分层架构本质与经典风格 (2026-12-11) (https://mp.weixin.qq.com/s/-awK8aRo9LDMZy_baZrRBQ) — separation of concerns, one-way dependency, abstraction increase, strict vs relaxed layering, layer as logical view, layercake.
- Data实战笔记, 一张图看懂企业IT架构：业务架构、应用架构、数据架构、技术架构、安全架构 (2026-11-04) (https://mp.weixin.qq.com/s/-BwCgyXgx_hXUnF5xzm7yw) — five cooperating architectures, N×(N−1)/2 coupling, data governance and batch/real-time, security across layers (product mentions in the article are ignored).
- 黎明信使, 软考系统架构设计师 | Lambda与Kappa：一篇讲透 (2026-10-20) (https://mp.weixin.qq.com/s/y768RNUDUgB2b0U2wToM7w) — batch/stream, Lambda layers and monoid merge, Lambda tax, Kappa replay and exactly-once, selection.
- 乐说有理 (老付), 架构设计TOP 10 Skill (2026-11-05) (https://mp.weixin.qq.com/s/X16JwK7STpfnWOfgHt7HTw) — reference-only AI-skill catalog by design stage; document survey, not individually tested (see `external-skill-invocation.md`).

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
