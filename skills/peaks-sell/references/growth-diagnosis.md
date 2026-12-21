# Growth diagnosis — 人货场 3.0

Use this framework when growth has stalled or a team asks "为什么增长不动 / 哪里漏了"
and the answer needs structure before a plan. It diagnoses the growth system, not a
single channel; it complements the Learn/Sell blocks and never replaces their
evidence gates.

## Core model

```text
增长 = 用户资产 × 内容化供给 × 全域触点 × 匹配效率
       人          货            场          数据 + 算法中枢
```

- **人（用户资产）** — behavior, interest, relationship and value. Track AIPL
  (awareness → interest → purchase → loyalty), cohorts, LTV / RFM. A list of
  phone numbers is not an asset; an identifiable relationship and repeated
  behavior is.
- **货（内容化供给）** — product + content + emotion + service. Classify offers
  by role: traffic (引流), profit (利润), image (形象), sniper (狙击). C2M means
  the demand signal shapes the offer, not that the factory guesses.
- **场（全域触点）** — content field, transaction field and relationship field;
  touchpoints across channels must reinforce one journey rather than fight as
  silos.
- **匹配效率（数据 + 算法中枢）** — how well the right offer meets the right
  person at the right touchpoint. Bad matching looks like traffic but no
  conversion; good matching compounds.

The four factors multiply, not add: a zero or negative edge in any one caps the
whole. Optimize the weakest edge first.

## Three breakpoint types

| Breakpoint | What it looks like | Where to look |
| --- | --- | --- |
| 接不住 (cannot catch) | traffic arrives but does not land, staff/stock/response cannot absorb it | landing page, entry offer, service capacity, inventory |
| 流转不通 (cannot flow) | users stop between touchpoints or stages; handoff loses context | content → transaction → relationship, channel handoff, follow-up |
| 效率不可比 (cannot compare) | no shared definition of user/offer/touchpoint, so tests cannot rank | metric definitions, attribution windows, cohort tags, experiment logs |

Name the breakpoint before proposing a fix. A "traffic problem" is often a
catch or flow breakpoint wearing a traffic costume.

## Seven-step analysis

1. **Fix the business model and target** — what is sold, to whom, at what
   repeat cadence, and what "growth" means in this business (revenue, active
   users, retention). Write it down before looking at numbers.
2. **Map 人** — cohorts, AIPL stages, key behavior, relationship depth, LTV/RFM.
   Label what is measured versus assumed.
3. **Map 货** — offer portfolio by role, content around it, emotion/service
   layer, C2M signal loop. Find missing roles and cannibalization.
4. **Map 场** — list every touchpoint, the job it does and its handoff to the
   next one; mark content, transaction and relationship coverage.
5. **Measure matching efficiency** — compare segments against offers and
   touchpoints; look for high-traffic/low-conversion and high-intent/wrong-offer
   cells.
6. **Locate breakpoints** — assign each gap to 接不住 / 流转不通 / 效率不可比 with
   evidence, not adjectives.
7. **Pick one edge and re-measure** — choose one breakpoint, write a baseline,
   run one bounded change, compare before/after on the same definition. Do not
   fix four edges at once.

## AI-channel diagnosis (营销 7.0)

When customers filter content and let AI assistants summarise before they decide,
"are we seen?" becomes "do the AI summary and customers repeat our position?". Run
this lens on the 场 (touchpoints) edge; it uses the same evidence discipline and
never replaces the 人货场 assessment.

Three checks, before any spend:

- **Unprompted recall.** Ask a few unrelated customers (not close contacts) what
  first comes to mind when they hear the brand. Record their exact words. An
  answer made only of "good quality / good service" is no position — it fits any
  competitor.
- **AI summary test.** Search three groups of terms (brand; brand + category; a
  question customers really ask) in the AI tool they use, and ask: what does the
  company do, how is it different, what evidence supports that? Four outcomes:
  blank (not found), empty talk (correct but generic), mismatch (a rival's
  strength attributed to you), negative (a real complaint — fix the business
  issue first).
- **Word of mouth.** Scan sales notes, customer chats and industry events for
  people mentioning the brand; only mentions volunteered unprompted count.

Then work in order — diagnose → prepare → place → accept:

1. **Prepare** what can be quoted and verified: one position (a sentence a rival
   cannot say about itself), three real cases (when, who, what problem, what was
   done, what result — confirmed by the customer for external use), a customer
   as the story's subject, and one vocabulary list (words that are ours, words
   not to use, answers to challenges). A claim only we can prove does not travel.
2. **Place** first on owned channels (website, public account, text documents —
   AI reads text, not text inside images), then earned (customer technical
   leads, industry veterans, vertical media, communities), then paid (only
   amplify stories people already repeat). Keep product names and wording
   consistent across channels.
3. **Accept** by repeating the three checks one business cycle later; if nothing
   moved, return to the failing step (diagnose, prepare, place) before adding
   budget. No real cases → what enters the AI channel is empty talk.

Source: 《营销7.0 | 认知营销时代方法论！》 华弈商略 2026-12-16
https://mp.weixin.qq.com/s/hVZ6Fie-jcy-2X7wBXfeaw — adapts only the customer-filter
and machine-summary premise of Kotler et al., Marketing 7.0; the four-step method
is the author's. Treat its examples as method illustrations, not project facts.

## Discipline

- Diagnose before prescribing: no tactic list until the breakpoint is named.
- One edge at a time; each change carries a before/after metric and a rollback
  rule.
- Separate facts from assumptions; every unsourced number stays `假设`.
- Use the smallest cohort that answers the question; do not dress a demo as a
  market result.
- When the business model differs (subscription, marketplace, offline service),
  calibrate the definitions first and say which variant you used.

## Artifacts

Diagnosis lives under `.peaks/_runtime/<sessionId>/sell/growth-diagnosis-<rid>.md`:

```markdown
# Growth diagnosis — <product / period>
Business model and target: <...>
Growth definition and baseline: <metric, window, source>

## 人 / 货 / 场 / 匹配效率
| Edge | What we know | Evidence | Assumption vs fact |
| --- | --- | --- | --- |

## Breakpoints
1. <type> — evidence, affected segment/touchpoint, severity

## One-edge plan
- Chosen edge, change, baseline, decision rule, rollback rule, follow-up date.
```

Use the existing Learn/Sell artifacts (`sell/lean-canvas-<rid>.md`,
`sell/unit-economics-<rid>.md`) as inputs rather than duplicating them.

## Failure branches

- If the business model is undefined -> stop and fill the target/business model
  first; a growth diagnosis without a model is noise.
- If no shared metric definition exists -> mark the comparison `效率不可比` and
  propose one definition before optimizing.
- If data is unavailable -> state the assumption and the smallest test that would
  confirm it; never invent a conversion or retention number.
- If the person proposes several tactics at once -> map them to breakpoints,
  choose one edge, and record the rest as backlog.
- If the evidence conflicts with the person's belief -> show the evidence and
  record the disagreement; do not overwrite the data.

## Hard rules (never do these)

- Never propose tactics before naming a breakpoint and its evidence.
- Never fabricate user assets, conversion rates, LTV or competitor numbers.
- Never treat traffic as growth when retention or task success is unmeasured.
- Never change a price, offer or customer-facing message without the person's
  explicit choice under the Learn/Sell gate.
- Never require the person to type a command or hand-author JSON; the LLM writes
  the diagnosis and runs any measurement on their behalf.
