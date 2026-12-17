# Idea methods

The reusable method behind `peaks-idea`'s steps. The SKILL.md names a step; the method lives here.

## 1. Intake and insight

**Four sources.** User feedback, data, business needs, competitor moves. Four layers — strategic,
business, operational, passive — each with a trigger signal; without the trigger a source is a
table nobody fills.

**Intelligence loop.** A fixed template (what scenario, what problem, how often and how wide,
what business value after solving), a fixed rhythm (a short weekly sync, not "when we have
time"), and a two-way receipt (accepted / not accepted + reason). Without the receipt, front-line
people stop reporting.

**Research methods.** Interviews (staff the roles: decision maker, operator, manager), surveys
(short and precise; B-side by role, C-side within three minutes), field observation (find the
implicit need), competitor analysis (choose dimensions by product stage), data analysis (answers
"what", never "why").

**Interview technique.** Ask point by point along the user's action path; set questions around
one point and deepen in order; dig into the solution the person offers until the real need
appears. Treat yourself as the beginner during collection, never pre-assume.

**Three risks.** Missing (only the loudest voice heard), biased (one channel distorts), broken
(insight resets after each project). Answer them with source coverage, a verification gate, asset
sedimentation and a sustaining routine — in that order, one at a time.

### Research levels, failure modes and the golden triangle

- **Three levels.** Collect what users say → understand why they say it (motive, behaviour,
  scenario) → decide what we should do (analyse, prioritise, weigh feasibility). Most teams
  stop at level 1 and call a feedback list "research".
- **Four failure scenarios.** Wrong respondents (asked the boss, not the operator); leading
  questions ("do you find the new feature efficient?"); collected without analysis (a
  feedback list treated as a requirement list); conclusions never turned into a do /
  don't-do decision.
- **Golden triangle.** A study covers user (who, goal, pain, scenario), business (goals, key
  flow, success metric) and technology (current capability, constraints, integration cost)
  together. Missing one gives a product users like but the business will not buy, or a
  boss's system nobody uses.
- **Before scheduling a request.** A request rarely arrives as a problem; it arrives as a
  proposed solution. Ask how the work is done now, which step costs the most, and what
  happens if nothing is done this month. When someone says "by Friday", ask what must
  happen at that moment — a demo, a promise, or real production delivery — because the
  three change the scope. Clarification is not a fixed interrogation: match its depth to
  risk (several people, an existing flow changed, an expensive mistake); a small, clear
  edit stays light.
- **Write the judgement before the solution.** A few plain lines before the design: who is
  blocked in which part of the work, how they get round it today, which step this change
  improves, and what is still unconfirmed.

### 5 Whys, scenario walk-through, prototype confirmation

- **5 Whys.** Keep asking why until the answer stops being about the task and becomes about
  motive or context; do not ask mechanically five times. Example: "add report export" →
  "the leader wants regional progress weekly" → "he doesn't like logging into the system"
  → "he reads it in chat" → the real need is a weekly progress chart pushed to his chat.
- **Scenario walk-through.** Walk the whole flow with the requester, from the first trigger
  to closure, recording the normal path plus at least three abnormal paths (cancelled,
  stuck, returned), implicit rules ("this kind needs special approval") and cross-role
  handoffs where each side assumes the other owns it.
- **Prototype confirmation.** Show a low-fidelity sketch and ask which concrete option is
  meant ("dropdown or keyword search?"), not "is this OK?". Ask the requester to reply or
  sign on the annotated page and keep that confirmation as the scope evidence.
- **Requirement list fields.** id, description, source (who raised it and why), priority,
  status (to confirm / confirmed).

### B-side intake depth (five layers)

When the request is for a business product, check the five layers a B-side product person must hold, and name the weak layer in the brief:

- **Business understanding and requirement analysis (L1):** explain the role's closed loop (trigger, steps, exception, result) without reading a prototype; name who is affected and what they do today.
- **Domain modeling (L2):** entities and relations (a waybill has many orders; a waybill has many goods), permissions (RBAC plus ABAC; data scope vs action scope), configurable process and rule tables (approval branches by amount, type, department and budget balance), and multi-tenant configuration.
- **Delivery and operations (L3):** funnel, reconciliation variance, approval rejection rate, exception-order share; milestones, change review, and a decision log.
- **Commercial sense (L4):** pricing, renewal, lifetime value and delivery cost; industry knowledge, competitor teardown, expert interviews.
- **Influence and reuse (L5):** cross-team review, agreed priority, and sedimented checklists, PRD templates and retrospectives.

Missing L1–L2 means the requirement is still a screen list; missing L3 means no one can tell whether the change worked.

**B-side intake pitfalls to catch early.** A request arrives as a solution — take the problem, not the fix; ask who, when, how often, the current workaround and the impact before accepting the proposed feature. Do not prototype before the flow is clear; do not make the first release cover every role and scenario; do not leave fields, validation, exceptions, permissions and non-functional needs vague in the PRD. After launch read usage, completion rate, error rate and duration, review about two weeks later, and decide keep / adjust / stop. Use a KANO split — basic expectations, performance improvement, delight — basic gaps only stop complaints; performance and delight earn adoption.

### Requirement template: four fields and three acceptance lines

- **Four fields — problem, trace, criteria, boundary.** Problem: the scenario and its cost.
  Trace: which stated need this item backs (number needs R1… and technical items T1…, with
  each T pointing to its R). Criteria: how a pass is judged. Boundary: when it holds and
  what this version will not do. A field earns its place only if filling it changes
  someone's decision; cut fields nobody has acted on.
- **Three acceptance lines.** Completeness: no empty field, and a to-confirm value names an
  owner and a closing date. Consistency: product, development and test describe the same
  thing without contradiction. Traceability: every technical item points back to at least
  one stated need, and every stated need has at least one item backing it.
- **Contrast.** Weak: "add remote monitoring, priority high." Strong: "in an unattended
  night shift an alarm is found two hours later, losing about four hours of output; the
  device must push to the on-duty phone within 10 minutes of the anomaly; acceptance by
  push delay ≤ 10 minutes."

## 2. Confirmation table

| Field | What goes in it |
|---|---|
| Who raised it | Requester **and** business owner (they decide who confirms and who signs off) |
| Verbatim words | The original sentence, unchanged; the real problem hides in it |
| Concrete scenario | Who, when, stuck at which step; someone not in the room must be able to retell it |
| Measurable acceptance | One condition someone else can check; "feels better" is not a condition |
| Not doing | At least one sentence of what this version excludes; range protection |

Five fields, five checks. The acceptance column is the gate; a missing not-doing column is why
scope creeps. The person confirms acceptance and not-doing.

## 3. Modeling

**Three perspectives.** Process (how things happen over time), data (which entities exist and how
they relate), role (who does what, and why them). The overlap of the three is the entry point.

**Process and the human/system split.** Draw the flow with the role at each node and the decision
points; add a table of what the system does automatically and what a human does. Anything a system
can do should not be left to a person.

**Data in three questions.** What data is (attributes of business entities), what type it is
(text, number, enum, date, relation, file), how to model it (tables first, fields and keys next,
relationship paths last).

**Four rule classes.** Validation (hard constraints at entry), flow (state transitions and order),
business logic (calculation and decisions that follow policy), exception handling (degrade and
recover). Each missing class is a class of "we did not think of it".

**Entities, not modules.** Modules make one requirement appear in three groups; entities make it
converge. Build a synonym table first (one standard word per business concept), then list at most
15 entities, hang each requirement on exactly one, and keep an "unplaceable" pile — that pile is
what you do not understand yet.

**State machines.** For each entity: how it enters a state, how it leaves, and what happens when
it is stuck. The third question is the one everyone skips. Draw the normal path, then force three
abnormal paths: cancelled, stuck, returned. Name the real states (for example draft → submitted
→ reviewed → stocked → closed); a reversal is a new adjustment record, never an edit of history.
Hunt duplicate fields and pick one authority per fact.

**Design order for a business flow.** Business process → task flow → information architecture
→ prototype (include empty, loading, failure and no-permission states) → PRD (background,
goal, scope, function, exceptions, tracking, acceptance). A prototype review asks a concrete
choice question, not "is this OK?".

**Permission model.** Write the role–permission–entry matrix first; RBAC supplies roles and
ABAC adds attribute rules; separate data scope (which rows) from action scope (which
commands). A role that sees unrelated menus is a permission bug.

**Data flow.** Mark which boxes a change touches. More than two boxes means re-estimate the work
and rewrite the tests; it is not a small requirement.

### Business architecture before entities (for business systems)

When a requirement changes how a business runs, map four layers before the entity model:
business model (how money is made) → business architecture (which value blocks exist, who does
what, how they cooperate) → functional architecture (which tools support them) → technical
architecture (how the tools are built). A copy of the menu tree is not a business architecture.

- **Main flow and three flows.** Walk one concrete transaction end to end (sales order → plan
  and material check via BOM/MRP → purchase missing material → production → shipping and
  settlement). Trace information, goods and money; every stock movement passes inventory and
  every confirmed document reaches finance. Skipping this loop is how a local change breaks a
  far end (for example sales ships while finance cannot reconcile).
- **Layer and split domains.** Roles → touchpoints → core business domains (MECE: for example
  sales, planning/production, procurement, inventory, finance) → shared foundation (master
  data, permissions, approval flow, BI) → external integrations. Same-layer blocks carry
  comparable weight; an independent domain such as inventory serves several others. One
  concept needs one master-data name across departments.
- **Draw flows, not a feature list.** Use 2–3 core arrows to show how documents and goods
  connect; write business capabilities, never list pages, filters or buttons.
- **Four traps to reject:** copying menus as architecture; uneven block granularity; boxes
  with no flow arrows; jargon that keeps business and engineering from agreeing.
- **Three questions for the brief:** where does the money come from; how do goods, money and
  information move between roles; which core capabilities must the system hold.

## 4. Slicing and ranking

**Minimum value unit.** Independently shippable + a complete value experience + the smallest
feature set. Walk the end-to-end journey and keep only the necessary steps; ship the rest later.

**Priority.** Score business value, compliance rigidity, cost and strategic fit, 0–3 each; the
LLM proposes with reasons and the person edits. Alternatives when the portfolio is small: the
urgency/importance quadrant, or value ÷ cost. Whichever is used, the order must be explainable.

**Red team.** For a key requirement, one person argues three questions: is there another
explanation, what is the cost of not doing it, will it create a new problem.

**Roadmap.** Sort the main lines by demand density × business impact. Fix the dense lines before
adding features; the distribution is the plan.

## 5. Verification and change

**Review rules.** Agree the pass rule before the review: unanimous, majority, relative majority,
or one owner decides. Ambiguity here is where reviews fail.

**Traceability.** Forward (need → document → product), backward (product → document → need), and
self (requirement document ↔ product document).

**Change control.** Causes: wrong requirement, scope creep, requester changed their mind, policy
change, new technology, market change. Risk is highest early, cost is highest late. Three steps:
keep watching, judge whether a change happened, and run propose → assess → approve → implement →
verify.

## 6. Human and AI split

AI is good at repetition: merging material, reformatting, comparing two versions. Humans keep
judgement: what to cut, external commitments, and the definition of a metric. The AI drafts; the
person owns truth and acceptance. Every inferred line is a doubt with its basis.

## 7. Visual explanations (optional, reference only)

When a requirement brief or proposal would be easier to understand with a diagram (concept map,
process flow, state, journey or quadrant), read `visual-explanations.md`. Pair it with plain
words first (`peaks-eli5`): say the outcome and the decision in everyday language, then add one
matching visual — a guided animated walkthrough (VisualLearning.Skill) for a process that
unfolds over time, an interactive exploration for interacting objects, or a static diagram for
one structure — so the reader can judge and spot gaps at a glance rather than decode jargon.
It lists the optional external visualization skills and the temporary
`npx -y skills@latest use <owner>/<repo>@<skill>` form (only after the person explicitly agrees;
never install or persist a skill). Save assets under
`.peaks/_runtime/<sessionId>/idea/visuals/<rid>/`, never in the project root. A visual is a
communication aid: the brief, its setpoint and Peaks gates remain authoritative, and a visual
never turns an unmentioned fact into a requirement.
Explain a complex product concept in six beats — scenario → conflict → definition → mechanism →
evidence → boundary — define it in one sentence (for whom, in what scenario, by what means, solving
what problem), and test whether the listener can retell it in one sentence to a third person.

## Sources

Distilled (summarised, not reproduced) from articles the maintainer collected on 2026-12-03:
六步需求分析, 三视角四步闭环, 需求池工作流, 237 条需求归一, 需求确认表, 痛点爽点痒点,
产品经理工作流, 需求洞察机制, 需求管理全景, 需求分析超全版, PMBOK 六工具, AI 工作流,
需求调研五法, 需求管理全攻略, 大结果理论.

Extended 2026-12-16 from: 需求调研，为什么是产品/项目的“生死线”？, 新需求进来，先别急着问多久能做完,
需求调研实操：怎么问才能问到真需求, B端需求调研实战, 需求模板怎么设计，才不沦为形式,
需求与概念验证：别把感兴趣当成会买.

Extended 2026-12-17 from: 什么是业务架构？一文给你讲透
(https://mp.weixin.qq.com/s/n4HCI8ba-elxIodLMGSKcQ).

Extended 2026-12-17 from 大皮不皮 (王大皮产品分享) 产品经理入门 album (7 articles):
B端产品经理能力模型 (https://mp.weixin.qq.com/s/4Gt8d75YuL2xkC8XCEwcXw), 产品经理入门能力清单,
产品新人避坑指南, B端后台重构3天指南, B端产品经理必懂的SaaS/PaaS/IaaS/IDaaS选型账与边界划分指南 —
the five capability layers, B-side pitfalls and permission/state modeling are folded in here and
in `modes.md`; the career roadmap and résumé-rewrite articles stay as material-layer notes only
(job-search advice, not a product or architecture method).

Extended 2026-12-17 from: 产品经理，如何把复杂产品概念讲明白 (https://mp.weixin.qq.com/s/Uzxvkc7Te7hZU9MpDJUR9w)
— six-beat concept explanation and the one-sentence retell test (full beats in `visual-explanations.md`).
