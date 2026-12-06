# Methodology map — seven disciplines × three layers

Five cross-cutting principles: **user value, assumption testing, boundaries and
contracts, evidence first, feedback loop.** Every discipline below is a lens, not a
religion; pick the layer that matches the stage and risk.

| Discipline | Principles (durable) | Methods (representative) | Evaluation / artifacts |
| --- | --- | --- | --- |
| **Product** | Solve a job, not a feature list; test the riskiest assumption first; outcomes over output | JTBD, Continuous Discovery + Opportunity Solution Tree, Lean Startup / Build-Measure-Learn, Running Lean / Lean Canvas, Mom Test, Kano/RICE, PMF (Sean Ellis 40%, retention cohorts), positioning/pricing | Opportunity solution tree, Lean Canvas, JTBD interviews, assumption map, PMF dashboard, positioning statement |
| **Design** | Human-centred; diverge before converge; prototype is evidence; system over screens; accessibility is quality | Double Diamond, Design Thinking, HCD, Lean UX, Design Sprint, Atomic Design / Design System, Nielsen heuristics, WCAG | Journey map, prototype test, design tokens/component library, usability audit, accessibility audit, design critique scorecard |
| **Frontend** | Component composition; separation of concerns; performance is a feature; progressive enhancement; design-system fidelity | Component-driven development, Atomic Design, server-state vs client-state split, performance budgets / Core Web Vitals, Testing Trophy, BFF/micro-frontends only on an organisational boundary | Component inventory, design tokens, performance budget, a11y checklist, error/loading/empty state matrix |
| **Backend** | Model the domain; boundaries before distribution; default to boring; contracts and idempotency; observability | DDD, Clean/Hexagonal (ports and adapters), modular monolith first, CQRS/event sourcing with an adoption bar, 12-Factor, API-first/contracts, Outbox/Saga, ADR/fitness functions | Context map, ADR, OpenAPI contract, domain model, capacity model, threat model |
| **Database** | Data outlives code; model for access patterns + integrity; migrations are production changes | Conceptual/logical/physical modelling, normalisation (1NF–BCNF), dimensional modelling (star/snowflake), Data Vault 2.0, data contracts, expand-contract migrations, indexing/query plans | ERD, data dictionary, access-pattern matrix, migration/rollback plan, backup/retention policy |
| **Testing** | Tests are risk management, not a coverage KPI; test behaviour not implementation; risk-based | Test pyramid/trophy/honeycomb by architecture, TDD/BDD/ATDD, contract testing (Pact), mutation testing (Stryker), property-based testing, exploratory testing | Test strategy, risk matrix, contract broker, mutation/coverage report, flaky-test log |
| **Operations** | Reliability is a feature; measure user-visible behaviour; error budgets govern velocity; blameless learning | DevOps/CALMS, SRE (SLI/SLO/error budgets), DORA, progressive delivery, GitOps, OpenTelemetry observability, IaC, incident review | SLO catalogue, runbook, dashboards, incident review, error-budget policy, DR/cost model |
| **Business / Seller** | A product must be bought, not just built; trust is the conversion mechanism; distribution is part of the product | Lean Canvas/BMC, positioning, pricing, GTM (PLG/sales/channel), SPIN/MEDDIC, customer success, unit economics | ICP, positioning statement, pricing model, GTM plan, CAC/LTV/payback |

## The three layers

- **Principles** — durable across technologies: user value, feedback, boundaries,
  evidence, reversibility.
- **Methods** — contextual: use Cynefin, stage and risk to choose; a framework that
  is right for a mature platform can be wrong for 0→1.
- **Evaluation** — the sensor and comparator: a rubric, a scorecard, reference
  products, evidence. Without it, the method is a slogan.

## B2B hard gates

For a B2B product, add these quality dimensions to every relevant rubric:
**multi-tenancy, RBAC/permissions, audit log, SLA, integration/API, data migration,
security review, procurement/trust.** They are not methodologies, but they are the
entry ticket to a 90-point B2B product.

## Sources

- Builder/Seller: IT Home, 21st Century Business Herald coverage of Baidu World 2026.
- Product: Product School customer discovery; Lean vs Agile 2026; CRV Lean Canvas 2026.
- Design: UX Methodologies 2026; Double Diamond; human–AI Double Diamond.
- Backend: Backend Architecture Patterns 2026; SOTA Architecture.
- Database: Appwrite data modelling; Oracle DW logical design; Holistics star/snowflake.
- Testing: Layered Testing for Node.js 2026; Pact/mutation-testing practice.
- Operations: Google SRE books; DevOps Best Practices 2026; DORA.
