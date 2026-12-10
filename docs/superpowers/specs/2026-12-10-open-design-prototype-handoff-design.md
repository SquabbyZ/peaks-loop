# OpenDesign × peaks-design：原型链接 + 本地前端项目的交接闭环

- **日期**：2026-12-10
- **状态**：**用户已确认（2026-12-10）**；brainstorming 已完成方向选择（A）+ builder check 一轮；三个关键输入已确认（公开+局域网、需要/不需要登录、有设计系统包）。进入 `writing-plans`。
- **真实输入状态**：用户的两张截图与 OpenDesign 设计在另一台电脑上，用户将把设计系统包/原型导出拷贝到本机；在拷贝到位前，单元测试用合成 fixture，手工验收等真实包。
- **已定大方向**：**A（链接快照 + 既有 fidelity/diff 闭环）**，外加 OpenDesign 设计系统包（`DESIGN.md` + `tokens.css` + `manifest.json`）的只读导入。
- **上游**：用户直接提出；参照为 <https://github.com/nexu-io/open-design>（Apache-2.0，只读参照，不执行其 installer / MCP / 插件 / skill）。
- **约束（项目级，binding）**：
  1. **Human-NL-Choice-Only**：用户只贴链接、选方向或自然语言描述；`peaks design *` 由 LLM 代跑，用户不敲 CLI。
  2. **Two-Forms-Only**：桌面端只是 UI 加速器，不新增动词面。
  3. **Enhancement, not new AI CLI**：本能力是 `peaks design` 的子命令 + 两个既有 skill 的新章节，不占 shell prompt、不注入 system prompt。
  4. **外部能力只做参考**：OpenDesign 的包只经 Peaks CLI 读取/封装；不执行 `od`、不安装其 MCP/插件/skill、不改 agent settings。
  5. **红规则**：本设计涉及的提交不得带任何 AI 署名 trailer。
  6. **硬禁**：任何产物不得落在 `.peaks/<YYYY-MM-DD-*>/`；reviewable artifact 一律走 `.peaks/_runtime/<sessionId>/design/...`。
  7. **vendor-neutral**：OpenDesign 是可选适配器，不是核心依赖；没有它时，现有的截图/HTML 输入路径必须仍然可用。

---

## 0. 起因

用户用当前 5.1.0 的 `peaks-design` 优化了一个后台页面（`1.png`）：白底、蓝色主色、细边框、卡片和表格都成立，但整体像 Ant Design 默认值铺开，没有品牌记忆点。同一产品用 `peaks-design` + OpenDesign 后（`2.png`）：深色侧栏、深蓝渐变主视觉卡片、状态色只出现在需要的地方，留白和层级更克制。

差别不在组件库，而在**设计方向和 token 的来源**：

- `peaks-design` 目前只有 3 个 token family（paper-editorial / product-calm / poster-contrast）和 12 张方向卡；
- OpenDesign 可带走 151 个可移植设计系统包（`DESIGN.md` + `tokens.css` + `manifest.json`）、设计模板，以及导出独立 HTML / PNG / PDF 的能力；
- `peaks-design` 已有 `design check`、`critique`、`fidelity`、`diff`、prototype-to-code，但输入一直是截图、URL 或 HTML，没有“设计源文件/原型链接”的一等入口；
- `peaks design fidelity` 已能接受 `--prototype <file|url>` 和 `--implementation <url>`，但 URL 必须在信任边界内（loopback 或 `engine.json` 记录的 URL）；公开原型链接无法直接进入。

因此本设计补两层：

1. **原型链接入口**：把 OpenDesign（或任意）原型链接抓成本地、可复现的快照，再与本地启动的前端项目做像素/critique 对比。
2. **设计系统入口**：把 OpenDesign 的设计系统包只读解析成方向、token、反例和来源证据，写进项目 contract。

---

## 1. 定位与边界

**一句话**：在 Claude CLI 里，`peaks-design` 接收“原型链接 + 本地前端 URL”，把原型快照成证据，提取它的设计系统，落到本地项目，再用既有的 `diff` / `critique` 闭环测量。

**它是什么**

- `peaks design prototype capture`：确定性原语，抓 HTML + 三档截图 + 实现侧截图 + 像素 diff。
- `peaks design system inspect`：确定性原语，校验并归一化一个 OpenDesign 设计系统包。
- 两个 skill 的新章节：`peaks-design`（治理泳道）和 `peaks-race-design`（快速泳道）的同一套交接流程。

**它不是什么**

- 不嵌入 OpenDesign 工作台，不要求 daemon/`od`/MCP 常驻；不执行上游 installer，不安装其插件/skill。
- 不负责“生成更美的页面”；生成仍由 OpenDesign 或 `peaks-ui` 完成，本能力负责**接收、盘点、落地、测量**。
- 不替换 `designlang` / `peaks design check`；capture 证据是 advisory，不是新 gate。
- 不把 151 个设计系统包 vendor 进 repo；只读取用户提供的包，记录来源与许可证。
- 不默认提交第三方原型/截图；运行产物落在 `.peaks/_runtime/<sessionId>/`。

---

## 2. 目标 / 非目标 / 反目标

### 目标

- **G1**：用户贴一个**本机 loopback / 局域网内网链接**或本地 HTML / PNG 文件，LLM 能把它快照成 `index.html`（或图片副本）+ 三档 viewport PNG + `meta.json`，并记录 sha256。公开 HTTPS 链接在 Phase 1 先由 LLM 在浏览器里按三档截图，再作为本地图片传入；Phase 2 再直接支持公开链接。
- **G2**：若同时给出本地启动的前端 URL，同一条命令在相同 viewport 抓实现侧截图并产出**首屏**像素 diff（mismatch %、hotspot 网格、报告）；整页/分段 diff 仍交给现有 `peaks design diff` 对用户选定的裁剪图执行。
- **G2b（用户明确要求）**：目标页需要登录时，支持可选的 Playwright storage state（cookie/localStorage），让实现侧截图能拍到登录后的页面；没有登录态时遇到登录墙必须 blocked，不能把登录页当成品。
- **G3**：用户给出一个 OpenDesign 设计系统包目录时，LLM 能只读解析出 manifest、`DESIGN.md` 的章节、`tokens.css` 的语义 token、许可证/来源，并提议 contract 更新（`styleBaseline: open-design/<slug>` + token 映射 + 反例）。
- **G4**：两个 skill 都记录这条流程、失败语义、回退路径；用户始终只贴链接/选方向，不敲 CLI。
- **G5**：安全默认值：SSRF 防护、路径逃逸防护、大小上限、不转发 cookie/凭据、不把不可信 HTML 当可执行内容在 peaks 进程里运行。

### 非目标

- 不在本 slice 里实现“用 OpenDesign 生成原型”的生成桥（`od project create` / `od export` 的自动调用）。
- 不为外部原型注入 `data-peaks-object` 标记，也不承诺几何 fidelity 对外部原型可用。
- 不自动下载/同步整个 OpenDesign 目录，不实现 `od` 的替代品。
- 不做 Figma 同步、品牌/印刷/幻灯片设计（沿用现有 RL-8 边界）。

### 反目标（即使技术上成立也算失败）

- capture 抓不到页面却返回成功，或把空白页/登录墙读成“没问题”。
- 公开链接抓取可以被指向 `127.0.0.1`、私网、云元数据地址或重定向到这些地址。
- 设计系统包导入静默覆盖已有 contract，或把第三方 `DESIGN.md` 原文整段抄进项目 contract。
- 用户被要求手写 JSON、手填 manifest、或记住 `peaks design prototype capture` 的拼写。

---

## 3. 用户流程（Claude CLI）

1. 用户说：“这是原型链接 `<link>`，本地前端跑在 `http://localhost:<port>`，按这个原型把页面改一下。”
2. LLM 运行（用户不敲）。若链接是公开 HTTPS，Phase 1 先用浏览器/OpenDesign 在 390/834/1280 三档截图（或导出 HTML/PNG），把结果作为本地 `--prototype <file>`；本机 loopback 链接可直接传：
   ```
   peaks design prototype capture --project . \
     --prototype <link|file> --implementation http://localhost:<port> --json
   ```
   公开链接的截图由 LLM 的浏览器完成，`prototype capture` 本身不抓公开 URL；这样 SSRF 面留在用户已授权的浏览器会话里，命令只处理本地文件与 loopback。
3. 命令返回：快照目录、三档 viewport、prototype/implementation 截图路径、每档 mismatch %、top hotspots、任何 refusal。
4. 若用户同时给出 OpenDesign 设计系统包目录，LLM 运行：
   ```
   peaks design system inspect --project . --path <package-dir> --json
   ```
   并把它映射成 contract 提案（`styleBaseline: open-design/<slug>`、token 表、反例、来源/许可证）。
5. LLM 盘点原型的 token / 区域 / 组件 / 状态，按现有 prototype-to-code 方法交给 `peaks-rd` / `peaks-ui`（治理泳道）或在本窗口实现（快速泳道）。
6. 改完再跑同一 capture；把 diff %、hotspot 和 `peaks design critique --url <local> --design <prototype-png>` 的结果读回给用户；按 section 修到预算内。
7. 交付前仍跑 `peaks design check --gate`；capture 是 advisory 证据，不替代 gate。

---

## 4. 方案与取舍

### A. 链接快照 + 既有闭环（选定）

新增 `prototype capture` 和 `system inspect` 两个确定性原语；skill 把“链接 + 本地 URL”串起来。

- 优点：不依赖 OpenDesign 运行时；任何原型链接/HTML 都能用；证据持久、可复现、可测试；与现有 `diff`/`critique`/`check` 无缝；符合“外部能力只做参考”。
- 代价：要写两个命令和测试；公开链接需要 SSRF 防护；像素对比受字体/渲染栈影响（沿用现有“不超过 100%”的诚实目标）。

### B. 只改 skill 文档，不写命令（否决）

用浏览器工具手工截图、手工存快照。

- 否决原因：截图与留存靠模型自觉，不可复现；证据没有 sha256 绑定；无法在 QA 里稳定验收。

### C. OpenDesign 生成桥（本 slice 不做）

用 `od` CLI/MCP 生成原型再导出。

- 否决原因：要求 OpenDesign 安装并运行 daemon（Node 24 + 本地 agent/BYOK）；本机 `od` 是 GNU coreutils、7456 无 daemon，无法验证；项目约束禁止执行上游 installer / 安装 MCP。作为 A 稳定后的后续增强。

---

## 5. 详细设计

### 5.1 CLI 表面

```
peaks design prototype capture --project <path>
  --prototype <url|file>            # 必填；原型链接或本地 HTML/PNG
  --implementation <url>            # 可选；本地启动的前端 URL
  [--allow-private-host <host>]     # 可重复；局域网/私网 host 的显式豁免
  [--storage-state <file>]          # 可选；登录后的 Playwright storage state
  [--out <dir>]                     # 默认 .peaks/_runtime/<sid>/design/prototypes/<slug>/
  [--viewport <list>]               # 默认 390x844,834x1112,1280x800
  [--slug <name>]                   # 默认从标题/URL 派生
  [--json]

peaks design system inspect --project <path>
  --path <package-dir>              # OpenDesign 设计系统包目录
  [--json]
```

- 两个命令都挂在既有 `design` parent 下（与 `diff`/`fidelity`/`critique` 同级），不新增顶层命令。注册走 `registerDesignFidelityCommand` 同样的“找到既有 `design` parent”模式，并在 `src/cli/commands/_register.ts` 的 `REGISTRATIONS` 里排在 `design-commands` 之后。
- `prototype capture` 的成功退出码为 0（即使像素 mismatch 存在；它是 advisory）；URL/路径/抓取/截图 refusal 为 2（沿用 `design diff`/`design fidelity`/`design layout` 的 refusal 约定）；不写报告。
- `system inspect` 成功为 0；manifest 不合法、路径逃逸、缺文件为 2；不写任何文件。
- 两个命令都只读用户输入、只写运行产物；不修改 `src/**`、不修改 contract。contract 映射是**用户确认后的编辑**：`design init --refresh` 只重写 `engine.json`，不会重写 `contract.md`/`tokens.json`（见 `src/services/design/design-init.ts`），所以不能用它来应用 OpenDesign；写入必须走 `contract-writer.ts` 的安全路径（缺失则写、已存在则保留、`--force` 先备份），或后续单独的 `design system apply` 命令。Phase 1 先只做只读 `inspect` + LLM 提议，写入路径在计划里明确。

### 5.2 原型来源与安全策略

来源分四类：

1. **本地 HTML 文件**：必须在项目根内（`resolveInsideProject`）；拒绝 `..`、symlink/junction 逃逸、非 `.html/.htm`、超过 5 MiB。
   - 也接受 **PNG/JPEG/WebP**：图片直接作为 expected 侧（不再抓三档），仍按同一大小/头校验；适合 OpenDesign 导出的 PNG 截图。此时 `meta.json` 记录 `source.kind: "image"`，实现侧仍可抓三档并逐档对比。
2. **loopback URL**（`localhost` / `127.0.0.1` / `[::1]`，任意端口）：允许，用于本机 OpenDesign 预览或本地静态服务；沿用 `isLoopbackUrl`。
3. **局域网 / 私网 URL（Phase 1，用户明确要求）**：例如 `http://192.168.1.10:3000`。只有在该 host 被 `--allow-private-host <host>` 显式列出时才允许；命令把这次豁免写进 `meta.json`。即使列出，也永远拒绝链路本地/元数据地址（`169.254.0.0/16`、`169.254.169.254` 等）、`0.0.0.0`、多播/保留地址。没有显式 host 豁免 → `DESIGN_PROTOTYPE_URL_PRIVATE`。
4. **公开 HTTPS URL（Phase 2）**：Phase 1 **不直接抓取**，返回 `DESIGN_PROTOTYPE_URL_PUBLIC_DEFERRED` 并给出下一步（“先用浏览器在目标 viewport 截图，或 OpenDesign 导出 PNG/HTML，再作为本地文件传入”）。这条回退路径在 Claude CLI 里由 LLM 完成，用户不需要手工截图。原因：Playwright 自己解析 DNS，Node 侧的预解析无法钉住浏览器连接；只做顶层预检会把“SSRF 防护”说成真的。Phase 2 的两个候选实现：
   - (a) Node 侧用固定 DNS/lookup 的客户端抓 HTML → 存本地 → 由 loopback 静态服务渲染本地副本；子资源仍要 `page.route` 拦截私网主机，接受 DNS-rebind 的 TOCTOU 残余；
   - (b) Chromium 走一个只允许公网 HTTPS 的过滤代理（Playwright `proxy`），把私网/元数据地址挡在浏览器之外。
   Phase 2 还必须：只允许 `https:` + 443、拒绝裸 IP 字面量、拒绝用户名/密码、重定向 ≤ 3 次且每次重校验、连接/总超时 10s、响应体 ≤ 5 MiB、只接受 `text/html`、不转发 cookie/Authorization/referer。

所有 refusal 都有稳定 code，例如：

- `DESIGN_PROTOTYPE_URL_PUBLIC_DEFERRED`（Phase 1）
- `DESIGN_PROTOTYPE_URL_UNSAFE`
- `DESIGN_PROTOTYPE_URL_PRIVATE`
- `DESIGN_PROTOTYPE_REDIRECT_LIMIT`
- `DESIGN_PROTOTYPE_TOO_LARGE`
- `DESIGN_PROTOTYPE_NOT_HTML`
- `DESIGN_PROTOTYPE_PATH_UNSAFE`
- `DESIGN_PROTOTYPE_BLANK`
- `DESIGN_PROTOTYPE_CAPTURE_FAILED`

**失败即 blocked，永不 pass**：抓不到、空白、登录墙、只看得到标题没有正文，都返回 refusal，不写半份报告。

### 5.3 快照与截图

默认目录：

```
.peaks/_runtime/<sessionId>/design/prototypes/<slug>/
  index.html                 # 抓到的 HTML（或本地文件副本）
  meta.json                  # 来源、sha256、抓取时间、最终 URL、viewport、标题
  screenshots/
    390x844.png
    834x1112.png
    1280x800.png
  implementation/
    390x844.png
    834x1112.png
    1280x800.png
  diff/
    <viewport>-diff.png
    report.md
    report.html
    result.json
```

`meta.json` 至少包含：

```json
{
  "schemaVersion": 1,
  "source": { "kind": "url|file", "ref": "...", "sha256": "..." },
  "finalUrl": "...",
  "title": "...",
  "capturedAt": "...",
  "viewports": [{ "width": 1280, "height": 800, "file": "screenshots/1280x800.png" }],
  "implementation": { "url": "...", "sha256OfUrlShape": "..." }
}
```

- slug 从页面标题 → URL path → host 派生；只保留 `[a-z0-9-]`，冲突加 `-2`、`-3`。
- 默认 runtime-only；`--out design/prototypes/<slug>` 只在用户确认“这些内容可以进 repo”后使用，且沿用 exemplars 的“只提交脱敏/合成素材”规则。
- 快照的 sha256 是后续 stale 判断的绑定；源变化后旧报告不可当作当前证据。

### 5.4 抓取与对比

- 复用 `src/services/design/layout/layout-geometry.ts` 的 Playwright 启动/`settlePage`/`screenshot` 缝隙；新增一个“抓页面 + 截图”的函数，不复制浏览器启动逻辑。
- 浏览器上下文：默认无 cookie、无 storage、禁用下载/弹窗、`deviceScaleFactor: 1`、固定 UA；等待 `networkidle` + settle；**截图取 viewport（不取 `fullPage`）**。
- 登录态（用户明确要求）：`--storage-state <file>` 把 Playwright storage state 载入上下文。文件必须在项目根/运行目录内、大小受限、内容永不写进报告或日志；`meta.json` 只记 `auth: "storage-state"`。没有登录态且命中登录墙 → blocked。登录态由 LLM 在一次 headed 浏览器登录后保存（用户只在浏览器里操作，不手写文件）。
- 局域网/私网：`--allow-private-host <host>` 只豁免列出的 host；`page.route` 对每个子资源 host 做检查，未列出的私网/链路本地/元数据地址一律 abort；`169.254.0.0/16`、`0.0.0.0`、多播/保留地址即使列出也拒绝。
- **为什么不是整页**：`compareImages` 默认 `fit=none`，尺寸不同会直接拒绝；原型与实现的全页高度几乎不会相等。项目自己的 `prototype-to-code.md` 也明确“大原型按 section 拆，不做整页 diff”。因此内置 diff 只比每个 viewport 的首屏；整页/分段对比由用户在 `peaks design diff` 里选裁剪图完成。
- 实现侧用同一函数、同一 viewport；实现 URL 用既有 `checkedUrl`（loopback 或 `engine.json` 记录的 render URL）。
- 像素对比复用 `src/services/design/image-diff.ts` 的 `compareImages`，输出与 `peaks design diff` 同构的 `mismatch % + hotspot grid + top regions`。
- 空白/登录墙判定沿用并收紧现有 heuristic：`page-probe-http.ts` 的“密码框 + 可见正文 < 300 字符”视为登录墙；`page-probe-stages.ts` 的“没有可见字体族/渲染文本”视为空白；再补一条：最终 URL 路径命中 `/login|/signin|/auth` 且出现密码框 → blocked。
- **几何 fidelity 的诚实边界**：外部原型默认没有 `data-peaks-object`，`peaks design fidelity` 会因“两侧都没有 marker”而 blocked。因此本 slice 的对外承诺是**像素 + critique**；几何 fidelity 仅在原型/实现都带 marker 时可用，skill 必须如实说“not-applicable”，不能把它读成 pass。
- `peaks design critique --url <local> --design <prototype-png>` 继续由 LLM 打分；capture 只提供截图和像素证据，不替 LLM 打分。

### 5.5 OpenDesign 设计系统包（只读）

`peaks design system inspect` 读取一个目录，不执行任何代码。包来源：用户指向的本机目录；若 OpenDesign 已安装，LLM 可在其数据目录里定位包并交给本命令。本 slice 不自动下载整个目录，也不执行 `od`。

1. **manifest 校验**：`schemaVersion === "od-design-system-project/v1"`；`id` 与文件夹名一致（`/^[a-z0-9-]+$/`）；`files.design === "DESIGN.md"`；`files.tokens === "tokens.css"`；声明的路径都存在且留在包目录内；拒绝 symlink/junction 逃逸。
2. **token 解析**：只读 `tokens.css` 的 `:root { ... }` 声明，抽出 `--name: value`；按 OpenDesign 的共享 schema 报告缺失的必填 token（A1/A2/B-slot），但不把整个 schema vendor 进 peaks（只保留一份小名单）。
3. **DESIGN.md 结构**：抽出 H2 标题、首段摘要、反例/Do/Avoid 相关章节；不把全文复制进 contract。
4. **可选文件**：`USAGE.md`、`components.html`、`design-tokens.json`、`tailwind-v4.css`、`preview/`、`assets/` 的存在性；大小上限。
5. **来源与许可证**：保留 `manifest.source`、包内 `LICENSE`/`NOTICE` 的文件名与 sha256；提示用户“只引用，不 vendor”。

输出 envelope：

```json
{
  "schemaVersion": 1,
  "id": "linear-app",
  "name": "Linear",
  "category": "Productivity & SaaS",
  "description": "...",
  "source": { "type": "bundled", "origin": "..." },
  "tokens": { "--bg": "#08090a", "--fg": "#f7f8f8", "--accent": "#5e6ad2", "...": "..." },
  "missingRequiredTokens": ["--container-max"],
  "sections": ["Visual Theme & Atmosphere", "Color Palette & Roles", "..."],
  "files": { "design": "DESIGN.md", "tokens": "tokens.css" },
  "provenance": { "path": "...", "sha256": "...", "license": "..." }
}
```

### 5.6 contract 映射

LLM 拿到 `system inspect` 的结果后，**提议**而不是直接覆盖 contract：

- `styleBaseline: open-design/<slug>`（沿用现有的 `styleBaseline` 约定）；
- 把 `tokens.css` 的语义值映射到项目 `design/tokens.json` 的现有四组（`color` / `space` / `font` / `radius`；DTCG 形状，见 `src/services/design/token-contract.ts`）。映射时：`var(--x)` 先解析到被引用的 token；`color-mix()` 等无法落成字面值的表达式留在 contract 文字里，不硬塞进 `tokens.json`；`[data-theme="dark"]` 的暗色值单独记录（项目现有 token 文件只存一组字面值），不覆盖 `:root`。`--motion-*`、`--elev-*`、`--focus-ring`、`--border-*` 不在 DTCG 四组里，写进 contract 的 Motion / Color / Anti-patterns 文字；映射不确定的 token 列为“待决”，不静默发明；
- 用 `DESIGN.md` 的章节填 contract 的九个 section（Visual Theme / Color / Typography / Spacing / Layout / Components / Motion / Voice / Anti-patterns）；
- 在 contract 的来源/说明里记录包路径、sha256、许可证与“只引用，不 vendor”；
- 已有 contract 时，展示 diff 让用户确认；绝不静默覆盖。注意：`design init --refresh` 只重写 `engine.json`，`contract.md`/`tokens.json` 只在 `--force` 下重写（先备份），所以本能力的映射不能假装 `--refresh` 会应用它。
- **Phase 1 的写入方式（本设计的裁决）**：`system inspect` 保持只读；LLM 把 token 映射与 contract 章节提案展示给用户，用户确认后，LLM 直接编辑 `design/contract.md` / `design/tokens.json`（遵守 read-before-edit），并在编辑前把原文件复制为 `.bak`。这是“用户确认后的编辑”，不是静默写入；`contract-writer.ts` 的路径安全规则仍适用于 `design/` 内文件。确定性的 `design system apply` 命令（自动备份、schema 校验、diff）留到 Phase 2，避免本 slice 同时开两个写命令。

### 5.7 skill 改动

**`skills/peaks-design/SKILL.md`**

- 新增章节 “OpenDesign prototype handoff（链接 + 本地项目）”，内容包括：
  - 何时进入：用户贴原型链接/HTML/OpenDesign 设计系统包，并要求按原型改本地前端；
  - 第一步永远是 `peaks design prototype capture`，不是手看截图；
  - 有设计系统包才跑 `peaks design system inspect`；没有就只用原型，不假装有 token；
  - 实现仍派 `peaks-rd`/`peaks-ui`，本窗口不写 `src/**`；
  - 交付仍以 `peaks design check --gate` 为准；capture/diff 是 advisory；
  - 失败语义：URL 不安全、抓不到、空白、登录墙 → blocked，不是 pass；
  - 回退：没有 Playwright → 让 LLM 用浏览器工具截图并存本地文件；没有 OpenDesign → 任意 HTML/截图仍可用。
- 新增 `skills/peaks-design/references/open-design-handoff.md`：完整命令、快照布局、token 映射表、refusal codes、像素预算与 section 拆分方法。

**`skills/peaks-race-design/SKILL.md`**

- 新增 “OpenDesign handoff（fast lane）” 小节：单页场景下，贴链接 + 本地 URL → capture → 在本窗口实现 → 再 capture；仍遵守“先审计、方向由人选、不提交 runtime 截图”。
- 明确：跨路由、共享组件、需要持久审计的，交给 `peaks-design`。

**两个 skill 都要遵守**

- 用户不敲 CLI；LLM 代跑。
- 不执行 `od`、不安装 MCP/插件/skill。
- 不把外部 `DESIGN.md` 全文复制进 contract。
- 不把 capture 的 mismatch 当作 gate verdict。

### 5.8 失败 / 阻塞语义

| 情况 | 结果 |
|---|---|
| 原型 URL 是公开 HTTPS（Phase 1） | `blocked`（`DESIGN_PROTOTYPE_URL_PUBLIC_DEFERRED`），给出“先在浏览器截图/导出本地文件”的下一步；不抓取 |
| 原型/实现 URL 是私网但未 `--allow-private-host` | `blocked`（`DESIGN_PROTOTYPE_URL_PRIVATE`） |
| 私网 host 已豁免但命中链路本地/元数据/保留地址 | 永远 `blocked`（豁免不能洗白这些地址） |
| 需要登录但没有 `--storage-state` | `blocked`（登录墙），不把登录页当成品 |
| `--storage-state` 文件在项目外/超限/不可读 | `blocked`，不回显内容 |
| 重定向超过 3 次（Phase 2） | `blocked` |
| HTML > 5 MiB / 非 HTML | `blocked` |
| 页面空白、登录墙、只有标题 | `blocked`（`DESIGN_PROTOTYPE_BLANK`） |
| Playwright 启动失败 | `blocked`，提示 `npx playwright install chromium` |
| 没有可用 session（默认输出目录无法解析） | `blocked`（`DESIGN_PROTOTYPE_REQUIRES_SESSION`）；`--out` 显式给出时才继续 |
| 实现 URL 不在信任边界 | `blocked`，沿用 `checkedUrl` 的 reason |
| 原型无 `data-peaks-object` | 几何 fidelity `not-applicable`；像素/critique 继续 |
| 设计系统包 manifest 不合法 | `blocked`，列出具体字段 |
| 设计系统包缺 `tokens.css` | `blocked`（不是“空 token 也 pass”） |

### 5.9 运行产物与证据

- 快照、截图、diff 报告全部在 `.peaks/_runtime/<sessionId>/design/prototypes/<slug>/`；不提交。
- `meta.json` 的 sha256、`result.json` 的 diff 数字、capture 时间，是 skill 在对话里引用给用户的证据。
- 若用户明确要求把某个原型作为 exemplar/合成素材提交，走现有的 `design/exemplars/README.md` 规则：脱敏/合成、用户确认、不含 runtime 截图。

### 5.10 代码落点（供计划使用）

- 注册：`src/cli/commands/_register.ts` 的 `REGISTRATIONS` 里在 `design-commands` 之后加 `design-prototype-command` / `design-system-command`；命令模块沿用 `design-fidelity-command.ts:199-225` 的“找到既有 `design` parent”模式。
- 截图：复用 `src/services/design/layout/layout-geometry.ts` 的 `launchLayoutBrowser` / `settlePage`；现有 `captureDomMeasure` 只写 viewport 截图（`dom-measure-capture.ts:151-152`），本能力需要 `fullPage: true` 的新 capture 函数，不复制浏览器启动逻辑。
- 沿用：`url-trust.ts`（`isLoopbackUrl`）、`screenshot-inventory.ts`（`resolveInsideProject`、大小/扩展名/头校验）、`image-diff.ts`（像素对比）、`page-probe-http.ts`（手动重定向、响应体上限、登录墙 heuristic 的写法）。
- 新增：`src/services/design/prototype/`（source 分类 + SSRF fetch + capture + snapshot + diff 编排）与 `src/services/design/open-design/`（manifest/token/DESIGN.md 解析）。每个文件控制在 300 行内，必要时拆分。
- 测试：`tests/unit/design/open-design-*.test.ts`、`tests/unit/cli/design-prototype-command.test.ts`；用注入的 fake fetch/capture，不联网、不开浏览器。

---

## 6. 测试与验收

### 仓库门禁与基线（必须随 slice 一起更新）

- 新 `src/**` 文件受 300 行上限约束，测试文件 500 行（`.peaks/lint/gate-baseline.json`，由 `.husky/peaks-gate-baseline.mjs` 生成）；落地后重跑 baseline。
- 新命令名会进入 `scripts/audit-capability-usage.mjs --check` 的审计：`prototype`/`system` 必须在 `skills/**` 里被引用，或进入 `docs/capability-triage.md`，否则 CI 三个 OS 都会红；更新基线用 `--update`。
- `tests/unit/standards/doc-command-claims.test.ts` 会解析真实 Commander 树，`docs/`/`skills/` 的可执行命令示例必须能解析；新命令的示例要能被它找到。
- 改 `SKILL.md` 会触发 `.peaks/lint/plain-language-baseline.json` 的判断语言 ratchet；新增判断点用日常语言。
- 覆盖率地板 `45.68%`（`.peaks/lint/coverage-floor.json`）；新 src 代码必须带测试，否则覆盖率下降。

### 单元测试（不联网、不开浏览器）

- URL 分类表：loopback / 公开 HTTPS（Phase 1 拒绝）/ http / file / 凭据 / IP 字面量 / 私网 / 元数据 / `.local` / 重定向链（Phase 2）/ 超限。
- 路径安全：`..`、symlink、junction、项目外文件、非 `.html`、> 5 MiB。
- 快照写入：临时目录、slug 派生与冲突、meta schema、sha256 绑定、stale 判定。
- 截图尺寸：同一 viewport 的 prototype/implementation 截图尺寸一致；不同尺寸时 `compareImages` 的拒绝被转成明确的 blocked，而不是静默 `fit`。
- 空白/登录墙：密码框 + 可见正文 < 300 字符、`/login|/signin|/auth` 路径、没有可见字体族的页面 → blocked。
- 设计系统包：合法包、manifest 字段错误、id/文件夹不一致、缺文件、token 解析、缺失必填 token、symlink 逃逸。
- 命令注册：`design prototype capture` / `design system inspect` 出现在 help 与 capability baseline；不新增顶层命令。
- 注入的 fake capture/fetch：证明 refusal 不写半份报告、成功路径不启动真实浏览器。

### 集成 / 手工验收

- 一个真实 OpenDesign 公开分享链接 + 一个本地启动的前端 URL：capture 产出三档截图与 diff，热门 hotspot 与截图肉眼一致。
- 一个本机 OpenDesign 预览（loopback）：capture 成功；公开链接的 SSRF 防护不影响 loopback。
- 一个 OpenDesign 设计系统包目录：`system inspect` 输出 token 与章节；LLM 能写出 `styleBaseline: open-design/<slug>` 的 contract 提案。
- 无 Playwright / 无 OpenDesign 的回退：命令给出明确 next action，skill 不把 blocked 读成 pass。

---

## 7. 分阶段

- **Phase 1（本 slice）**：`prototype capture`（loopback + 本地 HTML/PNG + 显式豁免的局域网/私网 + 可选 storage state；**不直接抓公开 URL**）、`system inspect`、两个 skill 的章节与 reference、测试。公开链接先由 LLM 在浏览器按三档截图再传入；这是 Claude CLI 里可完成的一步。
- **Phase 2**：公开 HTTPS 链接的直接抓取，二选一：固定 DNS 的 Node fetch + 本地渲染 + `page.route` 拦截私网子资源，或 Chromium 过滤代理；同时加 `design system apply` 的确定性写入。
- **Phase 3**：若外部原型需要几何 fidelity，提供可选的 marker 注入/映射（不改变“外部原型默认只做像素”的诚实边界）。
- **Phase 4**：OpenDesign 生成桥（`od`/MCP）作为可选适配器，仍不进入核心依赖。

---

## 8. 用户已确认的输入

1. **链接类型**：以公开分享链接为主，同时必须支持局域网/内网访问本机服务。裁决：公开链接 Phase 1 由 LLM 在浏览器按三档截图后传本地图片；局域网/私网 URL 由 `prototype capture` 直接抓，但必须 `--allow-private-host` 显式豁免。
2. **登录**：两种都要。裁决：Phase 1 支持可选 `--storage-state`；没有登录态且命中登录墙 → blocked；登录态文件只进 runtime、不入日志/报告。
3. **设计系统包**：用户有，且会把包从另一台电脑拷贝过来。裁决：Phase 1 做 `system inspect`；单元测试用合成 fixture，手工验收等真实包。

**待用户提供的真实输入**（不阻塞计划，阻塞手工验收）：设计系统包路径；原型导出（HTML 或 390/834/1280 PNG）；本地前端 URL/端口；若目标页需要登录，登录后的截图/说明。

已由本设计裁决、不再问用户的项：

- 公开链接的抓取/渲染（Phase 2 的 a/b 方案）、端口只允许 443、拒绝裸 IP。
- contract 的写入方式（Phase 1 只读 inspect + 用户确认后直接编辑，编辑前 `.bak`）。
- diff 只比 viewport 首屏，整页/分段交给 `peaks design diff` 的裁剪图。
- 测试 fixture 自行合成，不复制上游 Apache-2.0 包内容（避免许可证与来源混淆）。
- 快照默认 runtime-only；`design/prototypes/` 只在用户明确确认后使用。

---

## 9. builder check

独立子代理已跑一轮，提出 7 个问题；裁决如下：

| # | 问题 | 裁决 |
|---|---|---|
| 1 | 公开原型如何抓取/渲染（Playwright 自己解析 DNS，Node 预检钉不住） | Phase 1 不抓公开 URL；公开链接先本地化，Phase 2 用固定 DNS 的 Node fetch + 本地渲染，或 Chromium 过滤代理。 |
| 2 | 设计系统映射写到哪里（`--refresh` 只写 `engine.json`） | Phase 1 只读 `inspect`；用户确认后 LLM 直接编辑 `contract.md`/`tokens.json`，先 `.bak`；`design system apply` 留 Phase 2。 |
| 3 | 内置像素 diff 比整页还是 section（高度不一致，`fit=none` 会拒绝） | 只比 viewport 首屏；整页/分段用 `peaks design diff` 对裁剪图。 |
| 4 | 验收用什么真实输入（公开/loopback、是否有系统包） | 用户确认：公开为主 + 局域网/内网；有设计系统包，稍后拷贝到本机。测试 fixture 自行合成。 |
| 5 | Phase 1 是否要抓登录后的实现页 | 用户确认两种都要；Phase 1 支持 `--storage-state`，没有登录态时登录墙 blocked。 |
| 6 | 什么算 blank / 登录墙 | 复用 `page-probe-http.ts` 密码框 + <300 字符 heuristic，补 `/login|/signin|/auth` 路径规则；没有可见字体族算 blank。 |
| 7 | 公开 URL 端口与裸 IP | Phase 2 只允许 HTTPS 443，拒绝裸 IP 字面量；loopback 与显式豁免的局域网 host 不受此限，但链路本地/元数据/保留地址永远拒绝。 |
