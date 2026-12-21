# Requirement value judgment — three layers and a seven-dimension score

Use before a requirement is confirmed as "must do", enters a roadmap or becomes a PRD.
Both the full lane (`peaks-idea`) and the fast lane (`peaks-race-idea`) read this file. The
output is a recommendation with its evidence; the person confirms the verdict.

## Above every layer: a request is not proof of value

A request may be recorded as **to be verified**. It becomes **confirmed, schedulable**
only when its evidence chain exists.

### Evidence chain (minimum)

- Who is affected and in which scenario; how often — ideally the most recent occurrence.
- How it is handled today and why that is not enough.
- The loss if it is not solved (an observable consequence or data).
- The result metric that must improve after it ships.

Missing items → status **to be verified**; do not enter proposal design yet.

### Evidence strength: L1 to L4

Label every piece of evidence so a review can see how strong it is:

- **L1 — fact:** an order, contract, payment, completed transaction.
- **L2 — behaviour:** a trial, a lead left, a deep price inquiry, a pilot commitment, or an
  observed past event (the workaround the person actually used last week).
- **L3 — attitude:** an interview says "interested", "sounds good", "would try", or
  "I think it is important".
- **L4 — assumption:** desk research, team judgement, a report estimate.

Rules:

- "Interested" is **L3 attitude**, not validated demand. Moving from L3 to L2 needs a
  concrete action or a recorded past event.
- Keep raw signals (a lead list, unsorted, each with its source and evidence level) separate
  from judgement (a weighted gap table). Never write weights into the raw list.
- Any weight or score that comes from interviews or questionnaires is an **L3 hypothesis**:
  label it as a hypothesis, attach the condition that would invalidate it and who updates
  it.
- The core need and channel reachability should not rest only on L3/L4. When they do, list
  them as to-verify items before the review.
- Optional buying lens: $APPEALS (IBM/IPD) groups evidence under price, availability,
  packaging and appearance, performance, ease of use, assurance and reliability,
  life-cycle cost, social acceptance. It groups evidence; it is not a second score.

Five questions a review will ask:

1. "They are interested" — which evidence level is that, and did it reach a behaviour?
2. Are raw signals and judgement kept separate?
3. Are weights marked as hypotheses, with invalidation conditions and an update source?
4. Did the question ask about the most recent real event, or about a wished-for feature?
5. Did we deliver evidence and a decision we can defend, rather than invent facts?

## Layer 1 — is the pain real?

Four elements, present together when possible: a concrete role (not "users" or
"everyone"), a concrete scenario, the most recent or repeatable occurrence, the current
workaround and the loss.

| Verdict | Meaning | Handling |
|---|---|---|
| Confirmed | role, scenario, recency, workaround and loss are basically clear | go to layer 2 |
| Unverified | some facts, key elements missing | mark to be verified; a small check only, no full proposal |
| False / weak | almost no concrete scenario or pain, or pure benchmark / verbal preference | not must-do; if it stays on the list, write it under "not this round" with the reason |

Interview in three moves: **current state** (how it is handled, most recent time, who,
what happened) → **pain** (which step fails most, what happens, how it was resolved) →
**consequence** (if it stays, what loss; what can be observed). Avoid future-intent
questions ("would this be useful?", "would you use it?", "is it important?") — they earn
polite answers, not verifiable facts.

The LLM may organise remarks and cluster similar complaints. It cannot replace checking
whether the most recent occurrence really happened.

### Six disguises of a pseudo-requirement

A pseudo-requirement is not a lie; it is a value claim that fails counter-evidence. It can
sound like a real business problem — a scenario, supporters, a competitor and a feasible
plan — yet it breaks on the evidence-chain questions ("most recent time", "current
workaround", "loss if unsolved", "result after it ships"). Name the disguise, ask its
falsifying question, then decide by the evidence:

| Disguise | Typical wording | Falsifying question |
|---|---|---|
| Benchmark anxiety | a competitor has it; the industry is doing it | How do our users do this today, and what is not good enough to make them switch? |
| Leader preference | the boss said it must be done | After it ships, which observable result must improve? If it does not, will we stop? |
| Technology-driven | we can apply AI / a new architecture / a new platform | Without this technology, what loss do users or the business carry? With it, which result changes? |
| Department power | our department needs its own dashboard / entry / process | What is the net effect on the company-level metric? Will other departments pay a cost or hold inconsistent data? |
| Advance planning | we may need it later; do it just in case | What is the definite loss of not doing it now? Is there a verifiable use case within six months? |
| Verbal want, no behaviour | users said they want it; many picked it in a survey | How did they actually handle it last time? Are they already using a workaround and accepting it? Who will pay or invest time? |

Handling (evidence-based, not a meeting conflict): (1) name the disguise type; (2) ask its
falsifying question and give the requester a chance to supply evidence; (3) decide by the
evidence — evidence supplied → return to the three layers and seven-dimension score;
not supplied → mark to be verified with the smallest check, or not now; the same disguise
raised again → write it under "not this round" with the reason.

## Layer 2 — can the result be perceived?

Three common mismatches: an action substituted for a result (a dashboard ships while the
metric does not move); a result that cannot be quantified ("improve efficiency", "better
experience"); result and solution pointing at different things (claiming lead leakage
while building a report).

A qualified result description has four parts: **observable** (time, count, rate, amount,
complaint count), **subject** (whose result changes), **context** (which region, stage,
period), **comparable** (against a baseline, better or worse).

Shape: in `<context>`, `<object>` changes `<measure>` in `<direction>`. Example: "For
market leads arriving on workdays, median first follow-up time falls from about 26 hours
to under 8 hours."

When the business can only say "it will be better": do not invent a metric and do not
schedule. Choose one: clarify the result definition and how the baseline is taken; drop to
**to be verified** and run a small observation or minimal solution; or write it as not now
/ later with the reason.

## Layer 3 — does input/output match the current stage?

The same true, result-bearing requirement can be a burden now and right in six months.
This layer answers "should it be done **now**". Three misreads: "worth doing later" read as
"must do now"; only development counted, not the whole lifecycle; opportunity cost
ignored.

Cost is split into four blocks: **one-time** (discovery, design, development, testing,
launch); **rollout** (implementation, migration, training, adoption, permissions and
organisation coordination); **ongoing** (operation, support, configuration, rule tuning,
incident handling); **expected return** (time or error cost saved, revenue or conversion
added, risk reduced) and roughly how long payback takes.

Three questions must be answerable: is total cost controllable (who supplies people and
time, who stands duty after launch)? does the return land inside the window the business
can wait for? what is the opportunity cost (which higher-value current goal gets crowded
out)?

Two of the three unclear → do not promise "must do".

| Verdict | Meaning | Handling |
|---|---|---|
| Do now | total cost bearable, return window matches, opportunity cost acceptable | enter scope and priority |
| Conditional | right direction; shrink scope, validate a key assumption, or wait for a dependency or capacity | write the premise, stop condition and review date; no full scheduling until they are met |
| Not now | cost too high, payback too slow, or clearly crowds out higher-value items | write it as later / not doing with the reason; stops repeated re-entry |

"Not now" is not "never": name the condition that would reopen it.

## Seven-dimension score — one ruler for a review

Use after the three layers when a review needs one comparable conclusion. Each dimension
scores 1–5 and every evidence cell must be filled. Check the fatal line first.

| Dimension | 1–2 | 3 | 4–5 | Fatal line (not doing, or verify only) | Evidence (required) |
|---|---|---|---|---|---|
| Market opportunity | few users, no growth, no window | population exists, trend unclear | clear population, growing need | target population does not exist, or a free solution fully solves it | size / trend source, time window |
| Competition | easily replaced, no difference | alternatives exist but a gap | unmet point clear, rivals weak | users have no reason to switch | alternative list, including spreadsheets, manual work, chat groups, existing process |
| Feasibility | team cannot build it, dependency immature | can build, risk concentrated | key path clear, risk controlled | core dependency unmet or compliance forbids | key path, dependency, skill gap |
| Moat | copyable at launch | weak difference | accumulates data, process or experience | not usually fatal alone; if the business model relies entirely on it and it scores 1–2, read it with profit | what copying takes and how long |
| Total cost | build + run + acquire + rollout clearly above return | roughly break-even | cost structure clear and bearable | maintenance or rollout will keep exceeding any reasonable return | itemised cost, internal rates |
| Profit and return | no payer, no saving, payback too long | assumption, unverified | budget, saving or paying evidence exists | business model does not hold and cannot be proven in the verification window | who pays or what is saved; payback period |
| Strategic fit | off the main line or crowding out key resources | related, not priority | directly serves the current-stage goal | violates an explicit company "not doing" | the owner's own wording of the goal |

Notes: competition must include non-software alternatives; return looks at behaviour and
budget, not verbal willingness; strategic fit never invents a company goal — the owner
confirms it.

Scoring rules:

- A fatal line hit on any dimension → verdict **not do** (or verify only, never scheduled
  for development).
- No fatal line, at least two dimensions ≥ 4, and total cost and profit both ≥ 3 → **worth
  doing**.
- Anything else → **conditional**: write the evidence to gather, the stop condition and
  the review date.
- Never let high scores average away "profit = 1" or a fatal line.

The three layers feed the score; the score does not replace the layers.

## Worked example (illustrative — not project facts)

Request: "Give sales automatic lead assignment to improve efficiency."
After clarification: "Leads arriving on workdays are assigned to one owner within 10
minutes, reducing the share not followed up within 24 hours."

Scores: market 4; competition 4 (manual two-round dispatch is the alternative); feasibility
4; moat 2; total cost 3 (rollout needs supervisor cooperation); profit and return 3 (saving
must be verified after launch); strategic fit 5. No fatal line; at least two dimensions
≥ 4; cost and profit ≥ 3 → worth doing or conditional (start with a minimal loop, skip the
complex dashboard; check first follow-up and overdue share at 30 days).

If "AI scoring" is bundled into the same period, moat may not improve while cost and
feasibility drop — re-score instead of bundling by default.

## AI and the person

Before the review the LLM may produce: the alternative list, a public-information summary,
candidate result metrics, the cost item list, and the questions to verify. Every line
carries a source or is marked "no source = speculation". The LLM never outputs "recommend
approve" by itself.

In the review the person discusses the evidence column and the fatal lines. After the
review the LLM organises the conclusion, evidence and next step; the person deletes any
sentence without evidence. AI market figures never enter a decision record as fact, and
"users will like it" is not profit evidence.

## Examples to calibrate against

Read the pairs in the requirement-examples reference beside this file (pain point, outcome
statement, acceptance condition, not doing, boundary and test case).

## Sources

Distilled from the maintainer's collected articles (2026-12-16): 需求价值三层判断 (第一、二、三层),
把"接到需求"直接当成"有价值"，团队会付出什么代价, 一个简单可复用的需求价值打分模型.
Six disguises added from 伪需求的六种常见伪装 (2026-12-17)
https://mp.weixin.qq.com/s/vwwBw8r5xCIIJI0V0yfsdg.
