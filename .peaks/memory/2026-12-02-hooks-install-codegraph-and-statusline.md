<!-- peaks-memory:start -->
---
title: peaks hooks install 兼装 codegraph post-commit 与 statusLine
kind: lesson
date: 2026-12-02
session: 2026-12-02-session-d39beb
commits: [37b129bf]
---

# hooks install 的两个 setup extras

## 一句话

下游"commit 不刷新 codegraph"与"完全看不到状态栏"是同一类缺口：setup 需要两个
记忆中的动词。`peaks hooks install` 现在一次装好 statusLine 条目与项目级 codegraph
post-commit block，`peaks hooks uninstall` 对称移除。

## 非显然的边界

- `git rev-parse --git-path hooks` 在 husky 仓库返回 `.husky/_`（husky 的生成目录）。
  直接写它会丢，因为 husky 重新生成会覆盖；正确目标是用户可见的
  `.husky/post-commit`。检测依据：`<root>/.husky/_/h` 存在且解析出的 hooks dir
  位于 `.husky/` 内。
- `core.hooksPath` 解析到项目与 git common dir 之外时拒绝写入：一次安装不能改变
  共享该目录的所有仓库。
- 刷新必须放在 post-commit：pre-commit 在 `set -e` 下运行，任何 index 失败都会让
  一个本该成功的 commit 失败。
- 已存在的 post-commit 内容必须保留：只追加/替换带
  `>>> peaks codegraph post-commit >>>` 标记的 block，uninstall 只删这一块；文件只剩
  shebang 时删除文件本身。
- 下游已安装的仓库需要重跑一次 `peaks hooks install` 才能获得两个 extras（幂等）。

## 本次踩到的 gate 约束

- 新增 src 文件会同时改变三个 census：`silentWarning.scannedFiles`、
  `shadow.measuredFiles`、file-size 的每文件行。必须跑
  `node .husky/peaks-gate-baseline.mjs` 重新生成；ceilings 不得上升。
- 新文件超过 300 行会直接顶破 `fileSizeOverCap`；把 helpers 拆到
  `src/cli/commands/hooks-install-extras.ts` 后两个文件都在 cap 内。
- 所有 `child_process` 调用（包括测试文件）必须带 `windowsHide: true`，否则
  `spawn-windows-hide-guard` 的 debt ratchet 会失败。
- 新的无扩展名 tracked 文件会进入 `no-esm-require-mixing` 的 extensionless census，
  断言需同步（本次加了 `.husky/post-commit`）。
<!-- peaks-memory:end -->
