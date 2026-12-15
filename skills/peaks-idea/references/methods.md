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
abnormal paths: cancelled, stuck, returned.

**Data flow.** Mark which boxes a change touches. More than two boxes means re-estimate the work
and rewrite the tests; it is not a small requirement.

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
process flow, state, journey or quadrant), read `visual-explanations.md`. It lists the
optional external visualization skills and the temporary
`npx -y skills@latest use <owner>/<repo>@<skill>` form (only after the person explicitly agrees;
never install or persist a skill). Save assets under
`.peaks/_runtime/<sessionId>/idea/visuals/<rid>/`, never in the project root. A visual is a
communication aid: the brief, its setpoint and Peaks gates remain authoritative, and a visual
never turns an unmentioned fact into a requirement.

## Sources

Distilled (summarised, not reproduced) from articles the maintainer collected on 2026-12-03:
六步需求分析, 三视角四步闭环, 需求池工作流, 237 条需求归一, 需求确认表, 痛点爽点痒点,
产品经理工作流, 需求洞察机制, 需求管理全景, 需求分析超全版, PMBOK 六工具, AI 工作流,
需求调研五法, 需求管理全攻略, 大结果理论.
