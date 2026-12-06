# Builder Methodology Spike — 评测作为控制回路

> Status: feasibility spike · 2026-12-06 · 不是实现承诺，不先写产品代码。
> 目标：用一页地图 + 三个真实案例，验证“方法论层”是否值得做，以及它应该长什么样。

---

## 0. 论点

**岗位不会快速消失，而是进入融合期。** Builder 不是“一个人替代七个岗位”，而是七个岗位的方法论在一个人身上重新编排。融合期最危险的地方不是“不会写”，而是**交接处没有共同的质量语言**：产品/后端直接做 UI，需求能上线，但反复改也到不了 90 分。

钱学森的工程控制论给了这套东西一个准确的骨架：

```text
目标（rubric / 90 分锚点）
   ↓
传感器（评测：测试、截图评审、用户反馈、指标）
   ↓
比较器（目标 vs 实际 → 误差）
   ↓
执行器（按优先级改）
   ↓
再测量（闭环）
```

没有“评测”，系统就是开环：你在改，但不知道有没有变好。方法论提供**目标与比较器**；评测提供**误差信号**；LLM 提供**执行器的广度**。三者缺一，Builder 就会陷入“做了很多，但不知道好在哪”。

更准确的说法不是“方法论永不过时”，而是：

- **原则层永不过时**：用户价值、假设验证、边界与契约、证据优先、反馈闭环。
- **框架层有生命周期**：Scrum、微服务、某个前端框架、某个测试形状，都是上下文相关的工具。
- **元方法论是“会选、会改、会弃”**：用 Cynefin、阶段、可逆性、风险来决定用哪一层方法。

---

## 0.1 为什么是方法论，为什么是评测

技术迭代改变的是**执行器**：从手写代码到框架，从框架到 LLM。它不改变三件事：

1. **目标从哪里来**：谁的问题、什么 job、什么算成功。
2. **怎么知道变好了**：传感器、比较器、误差信号。
3. **怎么在不确定中做取舍**：边界、风险、可逆性、优先级。

这三件事由方法论和评测回答。钱学森的《工程控制论》诞生于 1954 年，讨论的是反馈、稳定性、可观测性、可控性——这些是**关系**，不是**技术**。所以 70 年后它仍然适用于 AI：AI 让执行器变便宜，反而让传感器和比较器变得更稀缺。

### 判断成本模型

| 判断成本 | 没有 rubric | 有 rubric |
| --- | --- | --- |
| 搜索成本：看哪里 | 凭感觉扫一遍 | 固定 8 个维度 |
| 比较成本：什么算好 | 和记忆里的模糊印象比 | 1–5 分锚点 + 2–3 个参考产品 |
| 停止成本：什么时候算完 | 改到不敢改 | 90 分 = 关键维度无短板 |
| 沟通成本：怎么说服别人 | “我觉得” vs “我觉得” | 同一张评分卡 |
| 验证成本：LLM 说得对不对 | 无法判断 | 证据清单 + 可复评的分数 |

所以评测不是“给大模型打分”，而是**给人的判断做降本**：把“审美/经验/直觉”变成“可分解、可比较、可停止、可沟通”的信号。LLM 越强，这个降本越值钱——因为执行变便宜后，瓶颈只剩判断。

### 一个必要的区分

- **原则层**（反馈、边界、证据、用户价值）：跨技术、跨时代，长期有效。
- **框架层**（Scrum、微服务、某个测试形状）：有生命周期，需要按上下文选择。
- **元方法论**：知道什么时候用哪层、什么时候弃用。

“方法论不会过时”成立的是前两层；把框架层也当成永恒，就会变成方法论原教旨主义。

---

## 1. 一页地图：七个领域 × 三层

| 领域 | 原则层（不过时） | 方法层（代表性） | 评测层（90 分抓手） |
| --- | --- | --- | --- |
| 产品 | 解决 job，而不是堆功能；先验证最危险的假设；结果优于产出 | JTBD、Continuous Discovery + OST、Lean Startup、Running Lean/Lean Canvas、Mom Test、Kano/RICE、PMF、定位/定价 | 机会解决方案树、Lean Canvas、JTBD 访谈、假设地图、PMF 仪表盘、定位声明 |
| 设计 | 以人为本；先发散再收敛；原型即证据；系统优于单页；无障碍是质量 | Double Diamond、Design Thinking、HCD、Lean UX、Design Sprint、Atomic Design/Design System、Nielsen 启发式、WCAG | 旅程图、原型测试、设计令牌/组件库、可用性审计、无障碍审计 |
| 前端 | 组件组合；关注点分离；性能是功能；渐进增强；设计系统保真 | 组件驱动、Atomic Design、服务端/客户端状态分离、性能预算/Core Web Vitals、Testing Trophy、BFF/微前端（按组织边界） | 组件清单、设计令牌、性能预算、a11y 清单、错误/加载/空状态矩阵 |
| 后端 | 建模领域；边界先于分布式；默认为无聊；契约与幂等；可观测 | DDD、Clean/Hexagonal、模块化单体优先、CQRS/ES（有门槛）、12-Factor、API-first/契约、Outbox/Saga、ADR/Fitness Function | 上下文地图、ADR、OpenAPI 契约、容量模型、威胁模型 |
| 数据库 | 数据比代码活得久；按访问模式 + 完整性建模；迁移是生产变更 | 概念/逻辑/物理建模、范式化、维度建模（星型/雪花）、Data Vault、数据契约、Expand-Contract 迁移、索引/执行计划 | ERD、数据字典、访问模式矩阵、迁移/回滚方案、备份/保留策略 |
| 测试 | 测试是风险管理，不是覆盖率 KPI；测行为不测实现；风险驱动 | 金字塔/奖杯/蜂窝（按架构选）、TDD/BDD、契约测试（Pact）、变异测试（Stryker）、属性测试、探索式测试 | 测试策略、风险矩阵、契约 Broker、变异/覆盖率报告、flake 清单 |
| 运维 | 可靠性是功能；测用户可见行为；错误预算治理速度；无指责学习 | DevOps/CALMS、SRE（SLI/SLO/错误预算）、DORA、渐进交付、GitOps、OpenTelemetry、IaC、事故复盘 | SLO 目录、Runbook、仪表盘、事故复盘、错误预算政策、DR/成本模型 |
| 商业/Seller | 产品要被购买，不只是被构建；信任是转化机制；分发是产品的一部分 | Lean Canvas/BMC、定位、定价、GTM（PLG/销售/渠道）、SPIN/MEDDIC、客户成功、单位经济 | ICP、定位声明、定价模型、GTM 计划、CAC/LTV/回本周期 |

**B 端额外硬门槛**：多租户、RBAC/权限、审计日志、SLA、集成/API、数据迁移、安全评审、采购流程。这些不是方法论，但它们是 B 端 90 分的入场券。

---

## 2. 评测层：缺的那只传感器

### 2.1 四个部件

1. **目标**：每个维度写 1–5 分锚点，90 分 = 关键维度没有短板，而不是每个维度都满分。
2. **传感器**：测试、截图评审、可用性测试、用户访谈、留存/转化、SLO、成本。
3. **比较器**：目标 vs 实际，输出“差在哪、差多少、先补哪个”。
4. **执行器**：按影响 × 成本排序的改动清单；每次只改少数变量，再测量。

### 2.2 三层评测

- **制品层**：这个页面、这个接口、这张表、这段代码是否达到质量标准。
- **产品层**：用户是否留存、是否愿意付费、是否推荐；PMF 是否成立。
- **商业层**：单位经济、渠道、定价、信任/采购是否闭环。

### 2.3 90 分评分卡（起点，不是教条）

| 维度 | 权重（示例） | 1 分 | 3 分 | 5 分 |
| --- | ---: | --- | --- | --- |
| 产品 | 30 | 没验证 job/人群 | 有假设，有少量证据 | 明确 ICP/job，PMF 信号 |
| 设计 | 20 | 能用但无系统 | 一致，有基本状态 | 有设计系统，可用性/无障碍有证据 |
| 工程 | 20 | 能跑，边界混乱 | 模块化，有测试 | 契约清晰，测试/变异/性能有证据 |
| 数据 | 10 | 能存 | 有模型/迁移 | 多租户/审计/迁移/备份闭环 |
| 运维 | 10 | 手工部署 | 有 CI/基本监控 | SLO/可观测/渐进交付/复盘 |
| 商业 | 10 | 没有定价/GTM | 有假设 | ICP/定价/渠道/单位经济有证据 |

用法：选 2–3 个参考产品做基准；先补最低的两个维度；复评。前沿创新的上限未知，方法论保的是**下限和迭代速度**。

---

## 3. 三个真实案例的诊断

### 3.1 没有 UI/前端，产品 + 后端直接做页面：反复改，越改越累

**症状**：功能能上线，但“美观/交互”反复改；每次改都是猜，无法判断是否更好。

**控制论解释**：目标模糊（“好看”），传感器缺失（没有设计 rubric/参考案例），比较器失效（不知道误差），执行器乱动（反复改）。这是典型的开环系统。

**修法**：
- 用 8 维设计 rubric 把“好看”拆开：层级、间距、字体、颜色、对齐/网格、密度、状态、无障碍。
- 选 2–3 个参考产品，做并排比较。
- 每次只改 1–2 个维度，截图复评；保留 before/after。
- 产品/后端也能用同一套 rubric 沟通，减少“我觉得”对“我觉得”。

### 3.2 全栈监控平台：Prometheus/Loki 数据展示，一看就是初学者

**症状**：功能都实现了，但页面“很拉”；不是不会写，是想不到该怎么调。

**根因**：监控产品的质量不在“把数据画出来”，而在**信息架构与视觉系统**：
- 指标选择：Golden Signals（延迟/流量/错误/饱和度）或 RED/USE，而不是把所有指标都堆上去。
- 层级：先全局健康，再服务，再实例；先异常，再细节。
- 时间上下文：时间范围、对比、刷新、时区、聚合粒度。
- 异常与下钻：阈值/基线、告警状态、从图表到日志/链路的路径。
- 状态：空、加载、错误、无权限、部分数据缺失。
- 视觉：颜色语义（红/黄/绿只表达状态）、密度、对齐、图表默认样式、图例与单位。

**修法**：给监控页面单独一份 rubric + 参考案例（Grafana 的成熟 dashboard、云厂商控制台），先做“信息架构评审”，再做视觉。这样“初学者感”会从“审美问题”变成“可检查的清单问题”。

### 3.3 老板说“页面很丑”，但你不是设计专业，不知道怎么美化

**症状**：“丑”是一个低分辨率传感器；没有设计背景，无法把它翻译成动作。

**修法**：
- 把“丑”拆成 8 个可判断的维度（同上），每个维度给 1–5 分。
- 让 LLM 基于截图给出：哪里好、哪里不好、为什么、3 个可选方向（保守/平衡/大胆），并给出每个方向的代价。
- 用 before/after + 参考产品校准品味；你只做选择，不做美学考试。
- 记录“老板最终选了哪个方向、为什么”，形成本地的品味记忆。

**peaks-design 现在的差距**：它更像“规则门禁 + 动效契约”，能判 fail，但不直观；它没有把“参考案例、截图标注、3 个方向、before/after”做成一个教练式界面。下一步应该补一个 **design critique** 模式，而不是继续加规则。

---

## 4. ModelBank 90 分诊断（假设，待证据）

> 这是基于现有描述的假设，不是对产品的最终判决；需要真实用户/数据来验证。

| 维度 | 暂评 | 证据问题 |
| --- | ---: | --- |
| 产品 | 2/5 | 谁的具体 job？替代方案？wedge？PMF 信号？ |
| 设计 | 3/5 | 关键工作流验证过吗？有设计系统/状态矩阵吗？ |
| 工程 | 3/5 | 边界清晰吗？契约/测试/性能有证据吗？ |
| 数据 | 2/5 | 多租户/权限/审计/迁移/备份定义了吗？ |
| 运维 | 1/5 | 部署/可观测/SLO/回滚有故事吗？ |
| 商业 | 1/5 | ICP/定位/定价/GTM/单位经济是什么？ |

**结论**：它更像一个 **pre-PMF 的 demo**，不是“可竞争产品”。前端局限是事实，但不是根因；根因是产品、商业、运维三层没有方法论支撑。

**下一步三个动作**：
1. 收窄 ICP/job，写一页 Lean Canvas + 定位声明；先回答“谁、为什么现在换、wedge 是什么”。
2. 做一条端到端垂直切片：UI → API → DB → auth/租户 → tests → observability → deploy；用 LLM 补后端/数据/运维的广度。
3. 找 5 个真实用户，做任务测试 + 留存/付费信号；用评分卡复评，而不是继续加功能。

---

## 5. 这套东西在 peaks-loop 里长什么样

- **Methodology layer**：每个领域一份 playbook（原则/方法/产物/评分卡/反模式/参考案例）。
- **Selector**：问 5 个问题（0→1/迭代、B2B/B2C、风险、可逆性、团队规模），返回推荐方法论栈。
- **Evaluation layer**：每个门禁都带“传感器 + 比较器”；设计侧先做 design critique，再做规则门禁。
- **Builder vertical slice**：从产品到运维跑一条最小端到端，用评分卡复评。

**Spike 的下一步**：先把第 3.3 节的 design critique 做成一个可用的薄原型（截图 → 8 维评分 → 3 个方向 → before/after），再用 ModelBank 或一个真实页面验证它是否“直观”。如果这个薄原型有效，再扩到七领域 playbook。

---

## Sources

- 控制论：钱学森《工程控制论》（1954）
- Builder/Seller：[IT之家](https://www.ithome.com/1/025/891.htm) · [21 世纪经济报道](https://m.21jingji.com/timeline/c15ffec26e1677ca02662856a1602f41.html)
- 产品：[Product School](https://staging.productschool.com/blog/user-experience/customer-discovery) · [Lean vs Agile 2026](https://www.ideaplan.io/compare/lean-vs-agile) · [CRV Lean Canvas](https://www.crv.com/content/lean-startup-model-canvas)
- 设计：[UX Methodologies 2026](https://uxmagic.ai/ru/blog/ux-design-methodologies-2026) · [Double Diamond](https://uitop.design/blog/double-diamond-design-model)
- 后端：[Backend Architecture Patterns 2026](https://codelit.io/blog/backend-architecture-patterns-guide) · [SOTA Architecture](https://github.com/martinholovsky/SOTA-skills)
- 数据库：[Appwrite Data Modeling](https://appwrite.io/docs/products/databases/postgresql/concepts/data-modeling) · [Oracle DW Logical Design](https://docs.oracle.com/database/121/DWHSG/ch2logdes.htm)
- 测试：[Layered Testing 2026](https://raw.githubusercontent.com/K11-Software-Solutions/Whitepapers/main/Layered_Testing_for_Node.js_Applications_Kavita_Jadhav_March2026_v1.pdf)
- 运维：[Google SRE Books](https://sre.google/books) · [DevOps Best Practices 2026](https://vallettasoftware.com/blog/post/devops-best-practices)
- Builder 角色：[Product Builder](https://converteo.com/blog/product-builder-roles-pm-dev-designer/) · [InfoQ Culture & Methods 2026](https://www.infoq.com/podcasts/infoq-culture-trends-2026/)
