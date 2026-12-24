# Reproducible benchmark evidence (hyperfine protocol)

Use this reference when a change claims a CLI/process performance improvement
or you need a before/after comparison that another person can reproduce. It
turns "it feels faster" into a recorded measurement with warmup, repeated runs,
outlier handling and a machine-readable export.

It is supplemental evidence in the quality lane: it never replaces the
deterministic latency/Lighthouse checks and never flips a release verdict on
its own. A missing or noisy measurement is `not measured`, never a pass.

## When to use

- Comparing two implementations, flags or commits of a CLI command or batch job.
- Checking a claimed speed-up before accepting a performance change.
- Recording a baseline for `peaks-perf-audit` (`EMPIRICAL` strategy).

Not for: HTTP p95/p99 budget checks (autocannon), frontend Core Web Vitals
(Lighthouse lab data or `peaks perf vitals summary` field p75), or memory
profiling (use the heap/profile tool named by the audit). Use the right tool
for the question.

## Tool and availability

- [hyperfine](https://github.com/sharkdp/hyperfine) is an optional external CLI
  for reproducible command benchmarking. Do not install it or any package
  automatically; check availability first and ask the person if installation is
  needed.
- If hyperfine is unavailable, either use the project's existing benchmark
  harness or a small bounded Node timing script; label the tool and version in
  the evidence. Never present an unavailable tool as a pass.
- Never pipe untrusted input into a shell; benchmark only commands defined by
  the project. Prefer hyperfine's default no-shell execution (v2) and keep
  command arguments fixed in the evidence file. Never use hyperfine to run
  arbitrary user-supplied shell strings.
- Hyperfine v2.0 can also record peak memory, CPU time and some hardware
  counters; availability is platform-dependent and hardware counters are
  disabled when shell mode is enabled. Use shell mode (`-S`) only when a pipe,
  redirect or shell syntax is genuinely required, record the flags in the
  evidence, and keep results exportable as Markdown/CSV/JSON. If a requested
  metric is unavailable on this platform, mark it not measured rather than
  silently reporting only wall clock.

Source: 《Hyperfine：命令行性能基准工具》 (2026-12-09) https://mp.weixin.qq.com/s/vp_rWIpBCBSsW_L2ifQZrw .

## Measurement contract

1. **State the question** — one sentence: which command, which metric (wall
   clock, CPU, or both) and what decision depends on it.
2. **Freeze the conditions** — same machine, same build inputs, same working
   directory and environment variables. Record OS, architecture, CPU, memory,
   Node/tool versions, commit SHA, command line and date. Close heavy background
   jobs when possible.
3. **Warm up and repeat** — use `--warmup 3` (at least 1) and `--runs 10`
   (prefer 20 for short commands). A single run is not evidence. Keep setup
   outside the timed region: put cache reset/warmup in `--prepare`, and put
   cleanup in `--cleanup`; never measure setup as part of the command.
4. **Compare in one invocation** — hyperfine compares commands in randomized
   order by default; keep both commands in the same run so machine drift hits
   both. Example:

   ```bash
   command -v hyperfine
   hyperfine --warmup 3 --runs 10 \
     --prepare 'node scripts/reset-fixture.mjs' \
     -n before 'node bin/peaks.js check --project .' \
     -n after 'node bin/peaks.js check --project . --fast' \
     --export-json .peaks/_runtime/<sessionId>/quality/bench/check-<rid>.json \
     --export-markdown .peaks/_runtime/<sessionId>/quality/bench/check-<rid>.md
   ```

   Use `--parameter-scan` for a deliberate input-size sweep, not to hide a
   failed run. Do not use `--ignore-failure` to mask a nonzero exit: a failed
   command invalidates the comparison.
5. **Inspect outliers and spread** — read `mean`, `stddev`, `median`, `min`,
   `max` and hyperfine's outlier report. If `stddev / mean` is above 5% or the
   before/after ranges overlap materially, rerun with more runs and report the
   result as `inconclusive` rather than claiming a win.
6. **Record relative change** — report absolute values plus `(after - before) /
   before`; state the direction (lower is better for latency) and the threshold
   used for the decision. Never report only a percentage without the raw data.
7. **Keep the raw export** — store the JSON and Markdown under
   `.peaks/_runtime/<sessionId>/quality/bench/` with the environment block. The
   report references the paths; raw data is the evidence, the summary is derived.

## Deterministic check

Write the evidence JSON described by the artifact outline (schemaVersion 1,
name, question, verdict, thresholdPct, environment, commands, runs, before/after
stats, outliers, exports, limitations) and validate it deterministically:

```text
peaks quality benchmark-check --project . --input .peaks/_runtime/<sessionId>/quality/bench/<name>-<rid>.json --json
```

The check requires `runs.warmup >= 1`, `runs.count >= 10`, both `before` and
`after` stats with `exitCode: 0`, finite mean/stddev/median/min/max with
`min <= median <= max`, non-negative outlier counts, and existing `exports.json`
and `exports.markdown` paths under the project root. `improvement` and
`regression` must clear `thresholdPct`, have non-overlapping ranges and keep
`stddev / mean <= 5%`; otherwise the verdict must be `inconclusive`.
`not-measured` needs a non-empty `notMeasuredReason`. A non-zero exit is a
contract failure, not a pass.

## Environment record

Include this block in the Markdown artifact and keep the same values in any
envelope summary:

```text
Platform: <OS + version> | Arch: <x64|arm64>
CPU: <model, cores> | Memory: <GB>
Node: <version> | hyperfine: <version or "unavailable">
Repo: <commit SHA> | Build: <build command or artifact path>
Date: <ISO timestamp> | Working dir: <relative path>
```

On Windows, filesystem caching, antivirus scanning and timer resolution can add
noise; record the platform and do not compare a Windows run with a Linux CI run.
For microbenchmarks, prefer a stable Linux environment (for example WSL) when
available and state which environment produced each number.

## Decision rules

| Condition | Result |
| --- | --- |
| after range clearly below before range, spread acceptable | improvement |
| ranges overlap materially or spread is high | inconclusive; rerun/report |
| after range clearly above before range | regression |
| command failed, tool unavailable, setup inside timing | not measured |

A decision threshold is project-defined; when no threshold exists, report the
raw delta and `inconclusive` rather than hiding the threshold choice.

## Artifact outline

```markdown
# Benchmark evidence — <name> — <date>
Question: <what decision this supports>
Verdict: improvement | regression | inconclusive | not measured

## Environment
<the environment block>

## Commands
before: `<command>`
after: `<command>`

## Results
| Variant | Runs | Mean | Stddev | Median | Min | Max |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| before | 10 | ... | ... | ... | ... | ... |
| after | 10 | ... | ... | ... | ... | ... |

Relative change: <n>% | Threshold: <n>% | Outliers: <count/notes>

## Evidence paths
JSON: `.peaks/_runtime/<sessionId>/quality/bench/<name>-<rid>.json`
Markdown: `.peaks/_runtime/<sessionId>/quality/bench/<name>-<rid>.md`

## Limitations
<platform, load, sample caveats>
```

## Failure branches

- If hyperfine is missing and no project harness exists -> mark the benchmark
  `not measured` and offer a bounded Node timing fallback; do not invent numbers.
- If a command exits non-zero during the run -> stop, fix the command or report
  the failure; never compare failed runs as timings.
- If the spread stays above the noise rule after more runs -> report
  `inconclusive` with the data and a proposed environment fix.
- If `--prepare` changes repository state -> restore it in `--cleanup` or refuse
  the prepare command; never leave untracked or modified files behind.
- If a benchmark would run untrusted input or a shell string -> refuse and ask
  the person for a fixed project command; never execute arbitrary commands.

## Hard rules (never do these)

- Never report a single run as benchmark evidence or drop the spread/outliers.
- Never install hyperfine or another tool automatically or send project data
  outside the project without explicit consent.
- Never move setup, cleanup or cache reset inside the measured command.
- Never hide a failed command with `--ignore-failure` or compare different
  machines/platforms as if they were one run.
- Never let benchmark evidence override a deterministic quality gate; missing
  evidence is `not measured`, not pass.
- Never require the person to type a command or hand-author JSON; the LLM runs
  the benchmark and writes the artifact on their behalf.
