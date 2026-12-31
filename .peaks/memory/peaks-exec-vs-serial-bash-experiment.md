---
name: peaks-exec-vs-serial-bash-experiment
description: 2026-12-30 小实验：串行 Bash/Edit 多工具调用 vs 单 Bash &+wait vs peaks exec 的真实墙钟与结论
metadata:
  type: project
  node_type: memory
  originSessionId: ff496746-c6a5-4bfc-b95d-2c530dee11d1
  modified: 2026-12-30T12:34:25.291Z
---

2026-12-30 在机器空闲（load ~5）时做了小实验（夹具/日志在 `.peaks/_runtime/2026-12-29-session-518718/experiment/`，含 `results.md`）：

- 实验 B（platform-web 10 个子应用各跑一次只读 `find … | wc -l`）：
  - B1 10 个串行 Bash 工具调用：墙钟 **89.0 s**（命令本身合计仅 0.67 s；9 个调用间隔 8.4–12.1 s，均值 9.8 s = 模型/工具回合往返）
  - B2 单个 Bash 内 `&` + `wait` 并发 10 条：**0.79 s**（shell 内计时）
  - B3 单个 `peaks exec` manifest（Go runner, jobs=10）：**4.97 s**（其中 runner report.durationMs=0.73 s，CLI 启动约 4.2 s；另一次编辑实验里同一启动为 ~1.87 s）
- 实验 A（10 个 platform-web-main 真实源文件副本，唯一匹配 old→new 替换）：
  - A1 10 个串行 Edit 工具调用：**90.98 s**（含一个收尾回合，约 82 s）
  - A2 单个 `peaks exec` manifest + apply-edit 助手：**2.01 s**（report.durationMs=0.14 s，10 任务 114–139 ms 并行）；产物与串行 Edit `diff -r` 完全一致

结论/含义：串行多工具调用的真正大头是每次调用约 9–10 s 的回合往返，而非命令本身。把 N 个独立命令/编辑合并进一次 Bash（`&`+`wait`）或一个 `peaks exec` manifest 都能把 90 s 级压到秒级；小命令时 `&`+`wait` 比 peaks exec 更快（CLI 启动开销），exec 的不可替代价值是 per-task 日志/超时/进程树清理/cwd/argv/结构化汇总。相关：[[peaks-loop-local-env-and-release-state]]
