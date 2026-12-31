---
name: promo-copy-style-rules
description: "写对外文案的三条硬要求：书面语、不混英文、别用口语词（如\"套路\"）"
scope: non-actionable
notToPromote: non-actionable
notToPromoteReason: 对外提报/宣传文案的文体偏好，仅作 LLM 写作提示；仓库没有可执行的钩子、流程或硬性停顿层来承接它
metadata:
  type: feedback
  node_type: memory
  originSessionId: 14196a19-af20-498a-9f63-b08229fb457f
  modified: 2026-11-06T06:00:39.278Z
---

用户对对外文案（提报 / 宣传语）的文体要求，三条一起生效：
1. **书面语**，不要大白话——"当场不让跑""拉下来就懂""越用越顺手"这类口语表达被明确否掉。
2. **不混英文**——CI→持续集成流水线、review→评审、SOP→流程、PRD→需求文档、compact→上下文压缩、force push→强行覆盖推送历史、token→上下文消耗、agent→智能体。正文只保留产品名和"AI"这类通用缩写。
3. **避免口语化词汇**——例如"套路"被否，改为"可复用资产"这类与产品概念一致的说法。

同时：读者多为行外人，术语要换成日常说法，但不等于口语化；字数与上一版持平（浮动 ±5% 内）。

**Why:** 同一份稿子既要让非技术读者看懂，又要保持正式宣发的调性——"易懂"和"口语"是两件事。

**How to apply:** 改完文案自检三遍：有没有英文缩写、有没有口语词、每个术语行外人能不能猜到意思。相关：[[promo-copy-must-be-terse]]、[[peaks-loop-pitch-facts-sources]]
