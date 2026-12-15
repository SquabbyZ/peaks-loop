# Visual explanation and illustration skills (reference only)

When a requirement proposal, technical design, report or blog post is easier to understand
with a diagram or illustration, these optional external skills can help turn the key idea
into a visual. They are reference material only: they never replace the artifact's words,
facts or decisions, and Peaks gates remain authoritative.

## Which skill for which job

| Skill / source | License | What it makes | Best for | Requirements / cautions |
|---|---|---|---|---|
| `diagram-design` — `github.com/cathrynlavery/diagram-design` | MIT | Self-contained HTML + inline SVG, 54 editorial diagram types in current repo (article listed 38; verify count) | Requirement/technical proposals, reports: architecture, flow, sequence, state, data charts, strategy maps | No API key; optional Google Fonts network request or system-font mode; no build step; verify labels and numbers against the source |
| `smart-illustrator` — `github.com/axtonliu/smart-illustrator` | MIT | PNG illustrations/diagrams from three engines: Gemini (creative visuals), Excalidraw (hand-drawn diagrams), Mermaid (structured diagrams) | Blog article diagrams and mixed illustrations; architecture/flow/sequence visuals | Experimental; Bun + Mermaid CLI, optional Excalidraw deps, optional `GEMINI_API_KEY` (cost); auto-selects engine |
| `ian-xiaohei-illustrations` — `github.com/helloianneo/ian-xiaohei-illustrations` | MIT | White-background, black hand-drawn, sparse red/orange/blue Chinese annotations; Xiaohei character IP | Chinese blog article body illustrations, 1-3 for short posts, 4-8 for long posts | Needs an image-generation tool/model; one image per key cognitive anchor; regenerate on garbled Chinese text; IP can be customised on request |
| `guizang-material-illustration` — `github.com/op7418/guizang-material-illustration` | No license declared in repo at check time — verify before copying code | Material 3D labelled explainer diagrams, chart beautification, reference-assisted illustrations | Explainer visuals for reports and articles with short Chinese labels | Needs GPT-Image / imagegen capability; reference-only until license is confirmed; not for full slide/card layout |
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

- **peaks-code**: use for requirement proposals, technical design records, audit/report
  summaries and handoff capsules. Prefer `diagram-design` for architecture/flow/state
  diagrams; add one or two diagrams only where a decision is hard to read in prose. Save
  under `.peaks/_runtime/<sessionId>/design/visuals/<rid>/`; cite paths in the artifact.
- **peaks-race-code**: optional for explaining a small change or a short report; do not add
  ceremony. Use the same runtime path with `race/visuals/<rid>/`.
- **peaks-idea / peaks-race-idea**: use for requirement proposals and briefs — concept map,
  process flow, state, journey or quadrant — when the person wants a visual; still deliver
  the required text artifacts. Save under `.peaks/_runtime/<sessionId>/idea/visuals/<rid>/`;
  the visual never turns an unmentioned fact into a requirement.
- **peaks-content**: after the draft or outline is settled, pick 1-3 illustration spots for a
  short post (3-5 for long-form), choose the skill by content type (Chinese blog body
  illustrations → `ian-xiaohei-illustrations` or `guizang-material-illustration`; technical
  diagram → `diagram-design` or `smart-illustrator`; combined → `smart-illustrator`), generate,
  QA labels/text, then save under `.peaks/_runtime/<sessionId>/peaks-content/assets/<slug>/`.
  The publish gate still needs the person's explicit pick; never publish images to an external
  channel without it, and never put PII or private data in a generated image.

## Quality bar

- Every number, label, flow arrow and state matches the source artifact; never invent data or
  fill an unknown with an image.
- One idea per illustration; meaningful alt text; readable contrast; no secrets, cookies,
  tokens or PII in prompts, filenames or images.
- Chinese labels in image prompts are short and checked; regenerate on typos or garbled text.
- Prefer fewer, clearer visuals over decorating every page.

## Sources checked 2026-12-15

- WeChat article "5个能让内容信息更易懂的可视化skill" (2026-10-04):
  `https://mp.weixin.qq.com/s/SWmBvy39T3y7ZDmZEwwk1w`
- GitHub API / repos: `cathrynlavery/diagram-design` (MIT), `axtonliu/smart-illustrator`
  (MIT), `helloianneo/ian-xiaohei-illustrations` (MIT), `op7418/guizang-material-illustration`
  (no license declared at check time).
- `vercel-labs/skills` README: `npx skills use <source>@<skill>` temporarily loads one skill
  without installing it (MIT).
