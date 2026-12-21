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

## 消费者决策模型选型对照

LLM 内部判断思路（toC 需求发现用）：只作参考启发式，不作评分尺子，不进评分卡或检查点；不强制用户配合、不新增必填项；向用户解释用大白话，模型名最多一句带过；非消费者产品、工具界面、内部系统写“不适用，跳过”。

- **决策类型（FCB 方格）**：高介入×理性 → 重功能、性能、数据与对比评测（问：用户拿什么硬指标比较、凭什么信你）；高介入×情感 → 重品牌信任、身份与保障（问：用户怕失去什么、谁来保证）；低介入×理性 → 重习惯、便利与默认选择（问：一键完成或复购是否顺手）；低介入×情感 → 重品牌调性、情感共鸣与场景（问：什么场景或情绪触发购买）。
- **统一五段旅程**：问题认知 → 搜索/评估 → 购买 → 使用体验 → 购后（忠诚/推荐/再评估）。
- **五段该问的问题与该看的指标**：
  - 问题认知（AIDA 的 Attention；EKB 起点）：用户怎么意识到问题、第一眼看到什么？看触达、曝光→点击、搜索词。
  - 搜索/评估（AIDA 的 Interest/Desire；EKB 信息搜索/评估选项）：用户拿什么比较、缺哪条证据？看详情/定价页停留、对比完成率、加购或预约。
  - 购买（AIDA 的 Action）：哪一步卡住下单或注册？看支付转化、注册完成、放弃环节。
  - 使用体验（EKB 购后行为；CDJ 中部旅程）：首次使用是否达到预期？看激活、次留/7 日留存、任务完成率、投诉。
  - 购后（CDJ 忠诚/推荐/再评估闭环）：用户会复购或推荐吗？有社区/推荐入口时再看推荐率、评价与回访。
- **四个模型一句话**：AIDA＝线性注意力路径；FCB 方格＝定决策类型；EKB＝五阶段旅程范式（高介入产品）；CDJ＝购后循环闭环。
- **证据边界**：没有真实用户数据时标注为假设，不当作已验证结论。

Source: 《8个经典消费者行为决策模型》 LINKUX 体验设计咨询 2025-06-16 https://mp.weixin.qq.com/s/XM0rmrnM-ksdliT2Yi9iyg — 未附效果数据，仅作参考启发式，不作评分尺子。

## 用户行为三模型（toC 增长/流失诊断）

LLM 内部判断思路（只作参考启发式，不作评分尺子，不新增必填项；一次复盘只用一套，先写“若这个解释成立，哪个数会动”，再拿对照验收）：

- **福格 B=MAP — 这一次行为为什么没发生**：行为 = 动机（M）× 能力（A）× 提示（P），任一项接近零就不发生。排查顺序：先分提示与动机（同利益点只换入口位置，点击率拉开→问题在提示；同位置只换利益点，点击率拉开→问题在动机）；再看能力（用“相对上一步”的转化，而不是累计转化；补中位耗时和退出前停留——耗时远高于前几步且退出前停留久，就是步骤难，不是不想要）；最后才加动机上的钱，算清每人成本与下游首单/关键行为有没有一起变好。
- **Hooked — 习惯为什么没养成**：触发（Push 点击率、打开量中推送来源占比）→ 行动（打开后完成首次核心行为的比例与耗时）→ 可变奖励（有完播/互动的会话占比、重复曝光占比）→ 投入（首日关注/收藏渗透率及其后续留存）。留存下跌时四步一起看，只下钻掉得最多的那一步；相关不是因果（完播/收藏的人留存高只是线索，不写成“收藏导致留存”）。
- **AISAS — 投放/内容链路断在哪一段**：注意（曝光）→ 兴趣（CTR、详情停留时长占比）→ 搜索（点击后品牌词搜索占比）→ 行动（点击→支付）→ 分享（支付用户中分享占比）。五段用同一批点击往下算，人数要能对上，不要每段各报一个口径；断在哪一段就只改那一段，预算先不动。

Source: 《用户为什么点、为什么走：分析师要懂的用户行为理论》 码几手 2026-12-01 https://mp.weixin.qq.com/s/3vL0LTPbPhyXGKJDRlnhsw — 文中的示例数字仅作方法示意，不是项目事实。

## 用户研究方法速查（体验设计 / 需求探索）

- **定性（理解为什么，小样本）**：用户访谈、可用性测试、焦点小组、情境/田野观察、日记研究、卡片分类。**定量（知道有多少）**：问卷、埋点数据、A/B 测试、SUS/NPS/CSAT/HEART。实践顺序：先定性发现问题，再定量验证有多普遍；不要只靠问卷，也不要只靠几个访谈下结论。
- **七步流程**：明确研究目标（“找出新用户注册流程流失的原因和最容易卡住的环节”，不是“了解用户对 App 的看法”）→ 选方法与方案 → 按画像招募（避免只找熟人/内部员工）→ 执行收集 → 整理分析（亲和图；区分现象“用户找不到注册按钮”与洞察“新用户对‘下一步’引导不敏感”）→ 交付物 → 落地并持续迭代。
- **产出物要点**：Persona 是带目标、痛点、行为的典型用户，不是简历；CJM 按任务时间线拆“阶段→行为→想法→情绪→痛点→机会点”；心智模型要贴合用户已有的理解，而不是强迫用户适应产品逻辑。
- **常见坑**：用户直接说“我要 XX 功能”时，他说的是方案不是需求——追问为什么、想解决什么麻烦；样本偏差（流失用户、低频用户、边缘用户往往藏着最重要的痛点）；相关不等于因果，用定性解释原因；结论不能只有原话没有洞察；研究不落地（没转化为设计改动或决定）就等于文档。

Source: 《体验设计中的用户研究：让设计决策有据可依》 晓鱼设计 2026-11-11 https://mp.weixin.qq.com/s/DUb1vYdUA1vxrjhfH_U5Vg — 通用方法清单，仅作参考启发式。
