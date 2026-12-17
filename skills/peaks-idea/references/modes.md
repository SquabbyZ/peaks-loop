# Product modes: toC, toB, toG

The mode changes the question set and the weight of compliance, never the skeleton. Infer it
from evidence, then let the person confirm the mode value as a plain choice.

## Evidence for the guess

- **Who pays and who uses.** Consumers paying for themselves → toC. An organisation pays, its
  staff use → toB. A public institution procures, its staff and the public use → toG.
- **Vocabulary in the material.** 用户 / 会员 / 留存 / 转化 / 增长 suggest toC; 客户 / 采购 /
  审批 / 权限 / 组织架构 / 投资回报 suggest toB; 合规 / 等保 / 涉密 / 验收 / 招标 / 监管 suggest toG.
- **Deployment and data.** Public cloud with consumer accounts → toC; tenant isolation, SSO,
  permissions, audit → toB; private deployment, classified data, long acceptance → toG.

A guess without evidence is a question, not a mode.

## toC — consumer

- **Who.** Segment by lifecycle (new / active / lapsed / churned), not just demographics. Pick
  typical users inside a data band; interview and observe them.
- **What to ask.** Which moment triggers use; what they do instead today; what they give up;
  which emotion is at stake; where the journey breaks (first screen, price, payment, return).
- **Metrics.** Activation, retention, conversion, frequency; the funnel step the requirement
  moves and the guard metric it must not hurt.
- **Growth diagnosis (five steps).** 1) Name one specific measurable goal, not "grow users"
  (for example "raise first core-feature use among new sign-ups"). 2) Check the six stages —
  acquisition, activation, retention, activity, monetisation, referral — to find the abnormal
  one. 3) Decompose: funnel (count and step conversion, find where most drop), retention
  (next-day / 7-day / 30-day, compare monthly cohorts), and cohorts (by channel, new vs
  returning, used core feature or not). 4) Explain the cause across four classes — product
  experience (entry, steps, onboarding), user-need fit (value vs expectation), acquisition
  channel (message fit, precision), operations guidance (onboarding, follow-up, reason to
  return) — data says *where*, not *why*; verify with user feedback, behaviour records and
  interviews before choosing a fix. 5) Pick the lever for that stage (channels for
  acquisition; onboarding and lower barrier after sign-up; entry and flow for core-feature
  use; value and experience for retention; value display and payment path for conversion),
  ship it, and compare the same metric before and after; if unchanged, revisit the cause.
- **Design weight.** Emotional appeal and memorability matter; a single awkward step can lose
  the user. Accessibility and reduced motion are part of the requirement.
- **Risks.** Sample bias (interview across segments), louder voices (receipts for feedback),
  and optimising a metric that harms trust.

## toB — business

- **Who.** Four roles: decision maker, purchaser, operator, administrator. Interview each; the
  operator's day is where the real requirements are. The decision chain decides adoption.
- **Four-step B-side research.** Business study (strategy, core flow, success metric) → role
  study (decision maker wants return and strategic value; manager wants flow efficiency and
  team control; operator wants simplicity and less work) → scenario study (observe on site,
  shadow the operator through one full flow — what people say and what they do differ) →
  alignment workshop (value/impact matrix + dot voting). Output: role map, requirement
  list, conflict list, agreed priority.
- **Balancing conflicts.** Decision maker vs operator: satisfy the wider-impact need first;
  short term vs long term: ship the quick result first and stage the long one; standard vs
  custom: standardise first, assess custom separately; function vs performance: core-flow
  function first, optimise performance in later iterations. Judge against business value
  (cost, efficiency, risk control, compliance), not a satisfaction score.
- **Self-check.** Do we understand the business model, core flow and success metric; cover
  decision maker, manager and operator; observe real work on site; name the conflicts; agree
  priority in a workshop; evaluate against business value?
- **What to ask.** Which workflow, which handoffs, which approval, which exception; who is
  accountable when it fails; what the current workaround costs; what ROI the buyer expects;
  which systems must integrate; what SLA is promised.
- **Metrics.** Cycle time, error rate, labour saved, adoption by role, audit completeness.
  ROI is the buyer's metric, not a slogan.
- **Design weight.** Permissions and roles, workflow closure, batch operations, import/export,
  audit trail. Elegance is secondary to not breaking the workflow.
- **Build vs buy boundaries.** IaaS is bare infrastructure, PaaS a managed platform, SaaS a
  finished application, IDaaS identity as a service (OIDC/SAML/OAuth2 SSO, MFA, SCIM
  provisioning, audit logs) — IDaaS answers "who are you", not "which row may you touch"
  (that is the permission model). aPaaS configures a business platform; iPaaS connects
  systems. Pick by sensitivity and core-link depth: sensitive or compliant data → IaaS or
  private; fast launch → SaaS; heavy second development or a core chain → PaaS/aPaaS;
  long-term high frequency → self-build on PaaS. Check export/open API and webhooks, SLA
  (99.9 vs 99.99), data residency, and multi-tenant isolation. Existing identity can move
  from days of account setup to minutes with SSO and cut password tickets; keep billing or
  the core calculation in-house even when the TMS/WMS is rented.
- **Permission depth.** RBAC roles plus ABAC attributes; separate data scope (which rows)
  from action scope (which commands); prefer multi-tenant configuration over one-off forks.
- **Compliance.** Data residency, access control, retention, and the buyer's procurement rules.

## toG — government / public sector

- **Who.** Procuring agency, supervising body, operating staff, and the public. Approval chains
  are long; the acceptance criteria are contractual.
- **What to ask.** Which policy or regulation governs it; which security classification applies;
  which audit and evidence are required; who signs acceptance; what happens during the
  procurement gap; which legacy systems must be replaced or integrated.
- **Hard gate.** 涉密 / 等保 / 数据隐私 — any one failing means the requirement returns, not
  proceeds. Record the check as a gate, not a note.
- **Metrics.** Acceptance checklist completion, service coverage, complaint handling time,
  audit findings closed.
- **Design weight.** Accessibility, multi-role approval, traceability, offline or degraded modes,
  and long-lived maintainability.

## Confirming the mode

Present the guess, the evidence, and what changes if the other mode is chosen (question set,
compliance gate, metric emphasis). Ask the person to pick one. If a project contract already
records the mode, reuse it and say so.

Source: toC growth diagnosis distilled from 产品进化论Lab, 产品经理用户增长系列 03 如何分析用户增长问题？
(2026-12-16) https://mp.weixin.qq.com/s/UvDebl3u7lOKg068giUVpA.
