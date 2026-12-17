# Visual explanation and illustration skills (reference only)

When a requirement proposal, technical design, report or blog post is easier to understand
with a diagram or illustration, these optional external skills can help turn the key idea
into a visual. They are reference material only: they never replace the artifact's words,
facts or decisions, and Peaks gates remain authoritative.

**Pair plain words first, then one visual.** Use `peaks-eli5` to state the outcome, listener
and next decision in everyday language (one idea per sentence, no unexplained jargon), then add
at most one visual when the reader must see an order of events or an interaction to judge it
or spot a problem. Use this pair in requirement documents and briefs, technical designs, and
blog or other articles so a non-specialist can see at a glance what changes, where the risk
is and what to decide. Never use a visual to hide missing facts or to decorate a page; the text
artifact and its evidence stay authoritative.

**Explain a complex product concept in six beats.** Order beats information volume: scenario →
conflict (which resistance the listener meets, why today's alternatives fail) → definition (one
sentence: for whom, in what scenario, by what means, solving what problem) → mechanism → evidence
→ boundary (scope, neighbouring products, what it replaces, what this version drops). Anchor the
unknown with an analogy the listener already knows, demo what can be shown, name the category
early, and finish with the retell test: can the listener tell a third person in one sentence,
without a list of parameters, technical terms and adjectives? If not, the definition is not clear
yet.

**Choose the visual by the decision, not by its name.** Before a technical or business
diagram, answer in one line: who reads it, which decision they must make, which object and
abstraction layer it shows, whether it is time or state, and which details to leave out.
Business, product, functional, system, application, data, technology and information views
each answer a different question; draw only the views the story or change needs, and walk
one real path (normal, failure, late result) across them. A diagram nobody decides from is
decoration; a diagram that shows intent never proves correctness — evidence does.

## Which skill for which job

| Skill / source | License | What it makes | Best for | Requirements / cautions |
|---|---|---|---|---|
| `diagram-design` — `github.com/cathrynlavery/diagram-design` | MIT | Self-contained HTML + inline SVG, 54 editorial diagram types in current repo (article listed 38; verify count) | Requirement/technical proposals, reports: architecture, flow, sequence, state, data charts, strategy maps | No API key; optional Google Fonts network request or system-font mode; no build step; verify labels and numbers against the source |
| `VisualLearning.Skill` — `github.com/andrewalumkal/VisualLearning.Skill` | MIT (copyright andrewalumkal; name/logo not licensed) | Animated visual-explanation pages: guided walkthrough (chapters, captions, progress, speed, step controls) and interactive exploration (switch views, expand details, operate controls, tips) in single-file HTML + SVG + CSS variables + light/dark themes, no backend or build | Explaining a process that unfolds over time (protocol handshake, request flow, database page write) or several interacting objects (queue vs log, cache, network topology, state machine) in requirement docs, technical docs, reports and tutorials | Core is a Markdown skill instruction plus two HTML examples; research real sources first, offer 2–3 plans and wait for the person's pick, disclose sources and simplifications, independently review facts/teaching/browser behavior; keyboard/touch support. Confirm repo skill name before temporary use; no auto-install; never send private data |
| `smart-illustrator` — `github.com/axtonliu/smart-illustrator` | MIT | PNG illustrations/diagrams from three engines: Gemini (creative visuals), Excalidraw (hand-drawn diagrams), Mermaid (structured diagrams) | Blog article diagrams and mixed illustrations; architecture/flow/sequence visuals | Experimental; Bun + Mermaid CLI, optional Excalidraw deps, optional `GEMINI_API_KEY` (cost); auto-selects engine |
| `ian-xiaohei-illustrations` — `github.com/helloianneo/ian-xiaohei-illustrations` | MIT | White-background, black hand-drawn, sparse red/orange/blue Chinese annotations; Xiaohei character IP | Chinese blog article body illustrations, 1-3 for short posts, 4-8 for long posts | Needs an image-generation tool/model; one image per key cognitive anchor; regenerate on garbled Chinese text; IP can be customised on request |
| `guizang-material-illustration` — `github.com/op7418/guizang-material-illustration` | No license declared in repo at check time — verify before copying code | Material 3D labelled explainer diagrams, chart beautification, reference-assisted illustrations | Explainer visuals for reports and articles with short Chinese labels | Needs GPT-Image / imagegen capability; reference-only until license is confirmed; not for full slide/card layout |
| `stack-diagram` — `github.com/caru-ini/stack-diagram` | MIT | One-sentence tech stack → architecture diagram with official logos (unchanged brand colours; AWS/GCP/Azure official icons), light and dark versions, single-file HTML by default (PNG, React component or Claude artifact optional) | Explaining a concrete deployment or stack at a glance in technical designs, READMEs and posts | Python 3.9+, network to fetch logos, PNG export needs Playwright + Chromium; user-consented `npx skills add caru-ini/stack-diagram` only (never auto-install or persist); its public-gallery upload asks twice and sends no prompt — treat as external publishing requiring explicit consent; article 2026-11-11, not individually tested |
| `concept-infographic-engine` (name from the 2026-10-04 WeChat article) | Unverified | Infographic-style concept explanation images | Concept explainers and infographics when the source is confirmed | Exact public repository was not found on 2026-12-15; do not fetch or run it until the person supplies its link and license |

## Dynamic use without installing (npx)

Use this only when the skill is not already available and the person explicitly agrees.
Capability discovery comes first: check the installed skill/tool list, or let the person name
the skill they want.

- The official `skills` CLI (vercel-labs/skills, MIT) supports temporary use:
  `npx -y skills@latest use <owner>/<repo>@<skill>`.
  Omitting `--agent` prints the skill prompt to stdout for this session; do not use the
  installer form (`skills add`) and do not write into project or global skill directories.
- Example sources (confirm repo, skill name and license before use):
  - `npx -y skills@latest use cathrynlavery/diagram-design@diagram-design`
  - `npx -y skills@latest use axtonliu/smart-illustrator@smart-illustrator`
  - `npx -y skills@latest use helloianneo/ian-xiaohei-illustrations@ian-xiaohei-illustrations`
  - `npx -y skills@latest use op7418/guizang-material-illustration@guizang-material-illustration`
  - For `andrewalumkal/VisualLearning.Skill`, inspect its Markdown skill file and confirm the
    skill name and license before any temporary use; do not guess the `npx` name.
- Consent and safety gates:
  - Ask the person in plain language first; the LLM runs the command only after a yes.
  - Never auto-run npx, upstream installers, MCP servers or skill installers; never persist an
    upstream skill copy in the repository or project/global config.
  - Never send private source code, customer data, tokens or PII to an external service; use
    only the public catalog/reference material or local files the person supplied.
  - Image-generation skills may call a paid model or need an API key in an environment
    variable; explain the cost/tool choice and get consent before calling them. Never write a
    key into an artifact.
  - Keep the license notice when code or prompts are copied; do not use third-party brand
    marks or demo media as your own.
- Output location: save generated diagrams/images and their prompt records under
  `.peaks/_runtime/<sessionId>/design/visuals/<rid>/` (or the lane's runtime folder named
  below), never in the project root. Keep only the approved final asset path in the artifact.
- A diagram or image is a communication aid, not a gate. The source artifact, evidence and
  deterministic checks stay authoritative.

## By lane

- **peaks-code**: start the brief or design with a one-sentence plain summary (`peaks-eli5`
  style). Use `VisualLearning.Skill` when a design explains a process over time or several
  interacting parts; use `diagram-design` for a single static architecture/flow/state
  structure. Add one or two visuals only where a decision is hard to read in prose. Save
  under `.peaks/_runtime/<sessionId>/design/visuals/<rid>/`; cite paths in the artifact.
- **peaks-race-code**: optional for explaining a small change or a short report; pair one
  plain sentence with one simple diagram when needed, do not add ceremony. Use the same
  runtime path with `race/visuals/<rid>/`.
- **peaks-idea / peaks-race-idea**: pair plain words (`peaks-eli5`) with one visual — guided
  animated walkthrough (`VisualLearning.Skill`) for a step-by-step business flow, interactive
  exploration for interacting objects, or a static diagram for scope/relations — so a
  non-specialist can judge the brief and spot gaps quickly; still deliver the required text
  artifacts. Save under `.peaks/_runtime/<sessionId>/idea/visuals/<rid>/`; the visual never
  turns an unmentioned fact into a requirement.
- **peaks-content**: after the draft or outline is settled, write the plain-language summary
  first (`peaks-eli5`), then pick 1-3 illustration spots for a short post (3-5 for long-form),
  choose the skill by content type (Chinese blog body illustrations →
  `ian-xiaohei-illustrations` or `guizang-material-illustration`; technical diagram →
  `diagram-design`, `smart-illustrator` or a `VisualLearning.Skill` walkthrough/exploration
  page for a process or interacting system; combined → `smart-illustrator`), generate, QA
  labels/text, then save under `.peaks/_runtime/<sessionId>/peaks-content/assets/<slug>/`.
  The publish gate still needs the person's explicit pick; never publish images to an external
  channel without it, and never put PII or private data in a generated image.
- **peaks-eli5**: explain the outcome in plain words first; when a process or interaction is
  still hard to see, offer one matching visual from this file (guided walkthrough for a
  sequence, interactive exploration for interacting parts, static diagram for one structure).
  Keep the explanation text authoritative and never force a visual for a simple definition.

## Quality bar

- Every number, label, flow arrow and state matches the source artifact; never invent data or
  fill an unknown with an image.
- One idea per illustration; meaningful alt text; readable contrast; no secrets, cookies,
  tokens or PII in prompts, filenames or images.
- Chinese labels in image prompts are short and checked; regenerate on typos or garbled text.
- Prefer fewer, clearer visuals over decorating every page.
- Keep the plain-language summary beside any visual: a reader must be able to state the
  decision without opening the visual, and use the visual only to confirm order or interaction.

## Sources checked 2026-12-15 (updated 2026-12-17)

- 老王随想, 架构图别再乱画 series (2026-11-17 to 2026-12-16; e.g.
  `https://mp.weixin.qq.com/s/NkK01RorZkGdyWYt-PD4oA`) — diagram choice by decision,
  nine-question pre-draw card, six view groups, proving a diagram with scenarios.
- 陈天宇宙, 送架构图了，100多张经典「支付架构」图 (2026-12-04)
  (`https://mp.weixin.qq.com/s/c4u6ijP9A7KpHny7n90afw`) — reference-only catalog of ~125
  payment architecture/flow diagrams (global model, transaction core, clearing, ledger,
  reconciliation, wallet, domestic ecosystem, bank/cross-border, AI payments, verticals);
  images stay in the original article and reuse needs the stated attribution ("已经获得陈天宇宙授权").
- WeChat article "5个能让内容信息更易懂的可视化skill" (2026-10-04):
  `https://mp.weixin.qq.com/s/SWmBvy39T3y7ZDmZEwwk1w`
- WeChat article "VisualLearning.Skill：让 AI 制作可观看、可操作的原理讲解动画" (2026-12-12):
  `https://mp.weixin.qq.com/s/jKypzv5omB5m5_Mlprdy3A`; repository
  `andrewalumkal/VisualLearning.Skill` (MIT). The article reports the repo's last commit on
  2026-10-23; re-check the repository before citing a specific entry.
- 产品经理，如何把复杂产品概念讲明白 (2026-09-25) — six-beat concept explanation and the
  one-sentence retell test: `https://mp.weixin.qq.com/s/Uzxvkc7Te7hZU9MpDJUR9w`
- stack-diagram：一句话画图 (2026-11-11) — stack-diagram skill, MIT, `caru-ini/stack-diagram`:
  `https://mp.weixin.qq.com/s/2QSXT2icZJH9uSnRcaDAmA`
- GitHub API / repos: `cathrynlavery/diagram-design` (MIT), `axtonliu/smart-illustrator`
  (MIT), `helloianneo/ian-xiaohei-illustrations` (MIT), `op7418/guizang-material-illustration`
  (no license declared at check time).
- `vercel-labs/skills` README: `npx skills use <source>@<skill>` temporarily loads one skill
  without installing it (MIT).
