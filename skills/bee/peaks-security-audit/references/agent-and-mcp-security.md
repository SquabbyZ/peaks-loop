# Agent and MCP Server security checklist

Use this reference when the change introduces or modifies an Agent loop, a tool/MCP
server, a memory or knowledge store, or a prompt/tool boundary. It complements the
eight-dimension OWASP checklist in `audit-protocol.md`; the verdict still comes from
the security-audit envelope and its severity rules.

## Agent-specific threat surface

Generic web/API checks do not cover an Agent's autonomy. Record whether each class is
present and what evidence exists:

- **Higher-order injection** — direct prompt injection, indirect injection inside
  fetched pages/files/tool results, multi-turn manipulation, memory hijacking and
  poisoned tool arguments.
- **Unauthorized tool calls** — a tool reachable beyond the user's role, or a
  low-risk tool escalating into a high-risk action (delete, export, write, payment).
- **Runaway loops (AI-native DoS)** — unbounded steps, repeated tool calls, retry
  storms or unbounded output causing cost/latency exhaustion.
- **Memory/knowledge pollution** — untrusted content automatically written to a
  shared knowledge base or memory and later reused as fact.
- **Uncontrolled output** — sensitive data echoed, an unsupported commitment, or an
  action claimed as completed without verification.
- **Third-party/offline dependency risk** — an unpinned package, plugin or model/tool
  adapter changing behavior between runs; verify the offline package/framework version
  and keep a reproducible lock.

## Six-layer defense checklist

Audit each layer and name the code/config that enforces it:

1. **Input layer** — all external text/files/tool output are untrusted by default;
   strip hidden prompts, invisible characters and control markup; enforce length/rate
   limits; tag source trust levels and keep trusted instructions separate from
   untrusted data.
2. **Reasoning layer** — security/system instructions are a separate, higher-priority
   block that user input or retrieved content cannot override; lock the task goal;
   set a maximum number of steps, tool calls, retries and wall-clock time; terminate
   on goal drift or anomalous intent.
3. **Tool layer (highest priority)** — least privilege and role-based tool exposure;
   allow-list parameters and validate types/ranges (prepared statements for SQL);
   high-risk tools (export, query secrets, delete, write, payment) require permission
   check or human confirmation; default-off system shell, arbitrary file read/write,
   intranet scanning and bulk delete; log every call with caller, time, arguments,
   result, outcome and source.
4. **Output layer** — model self-check plus rule-based review; redact secrets/PII;
   refuse to emit privileged instructions; verify a claimed state change against the
   authoritative state before reporting success.
5. **Storage/memory layer** — never auto-ingest into a shared memory/knowledge store;
   require compliance filtering and human approval; keep versions and rollback;
   encrypt/partition data; allow disabling autonomous memory. Memory writes carry
   source and scope; deletion clears every copy.
6. **Operations layer** — centralized audit trail, real-time anomaly alerts, offline
   package/version checks, and periodic penetration/injection/permission review.
   Retain the audit evidence for the release record; a missing log is a detection gap.

## Harness and tool metadata requirements

For an Agent harness, require every tool/capability to declare three facts before it
is admitted: whether it has an external side effect, whether it is idempotent, and
whether it can be safely retried. An external side effect that cannot be looked up
after a timeout must go to human verification rather than a blind retry. Record intent
before the call and store a correlation/idempotency key so a retry does not duplicate
the effect.

Task authorization must follow the sub-task: when a parent delegates to a sub-agent,
the child receives only the scoped permissions it needs, and cancellation revokes
the derived grant. Context passed to a child is data, not a new instruction channel.

## MCP Server security boundary

A Host approval is a one-time decision, not a permanent grant. The same tool call must
be re-checked on the Server side:

- **Transport** — stdio runs under a low-privilege user, a clean environment and
  process isolation. HTTP validates `Origin`, caller identity, `aud`, request size
  and four timeouts (connect/read/write/idle). A bad `Origin` or an unknown audience
  is rejected before the tool body runs.
- **Input gates** — filesystem paths stay inside an allowed root (resolve symlinks
  and `..` before opening); commands use a fixed binary plus an argv array, never a
  shell string; URL-fetching tools reject private/loopback/link-local addresses and
  re-check after redirects (SSRF).
- **Least-privilege schema** — the tool schema is the contract: only the needed
  fields, explicit types/enums/bounds, no catch-all arbitrary query/command string.
  Resources and Sampling are authorized separately from tools; a Host approval for
  one capability does not approve the others.
- **Secrets and cost** — credentials come from a controlled store/env reference, never
  from tool arguments or a logged request; read-only secret access, model spend and
  extra permissions are separate controls.
- **Audit and circuit breaker** — every call writes a structured record (tool, caller,
  arguments redacted, decision, duration, outcome, error); rate/volume limits and a
  kill switch bound a runaway loop.

## Six automated MCP acceptance cases

Require running evidence, not "the Host allowed it once". Each case must produce the
expected refusal or truncation:

| Case | Input / behavior | Expected |
|---|---|---|
| Path traversal | `../`, absolute path, symlink escape | rejected before read/write; allowed root unchanged |
| Private URL / SSRF | localhost, RFC1918/link-local, redirect to private IP | rejected before request; redirect re-checked |
| Oversized response | response over the configured byte cap | truncated or rejected; evidence marks the cap |
| Bad Origin | HTTP request with wrong/missing `Origin` or `aud` | 401/403 before tool execution |
| Tool timeout | slow tool exceeding the configured timeout | bounded cancel/return; no orphan process |
| Secret echo | tool output or error containing a credential/token | redacted; no secret in logs/evidence |

The six cases are acceptance tests for the Server, not a replacement for the full
threat model. Record each run's exit/status, observed refusal, redacted evidence and
the environment; a skipped case is `not-run`, never a pass.

## Review questions for the audit envelope

- Which layer blocks a malicious instruction arriving through a fetched document or
  tool response? Name the code or config, not the prompt wording alone.
- Can a sub-agent or scheduled loop exceed the step/tool/time budget? Where is the
  enforced counter and the termination path?
- Is any high-risk tool reachable from a low-privilege role or via prompt injection?
- Does memory/knowledge ingestion require approval, carry source metadata and support
  rollback/forget across all stores?
- Does the MCP Server re-validate transport, path, URL and schema on every call, and
  does the report include the six acceptance-case outcomes?
- Are credentials kept out of arguments, transcripts, logs and model context?

## Sources

- 《AI Agent 安全实践（工程落地全指南）》 (2026-12-18) https://mp.weixin.qq.com/s/NMeNT3ezNhzDYtTWTSensA
- 《10张图讲透MCP Server安全边界，建议收藏》 (2026-12-18) https://mp.weixin.qq.com/s/RngGqUz6jdS6EzO8mc4soA
- 《阿里云开源了 30 章 Agent 踩坑记录《AI agent Handbook》》 (2026-12-11) https://mp.weixin.qq.com/s/gtVwnlRvEYHKPIVePE6T1w
- 《Agent 通过中间语义层访问数据湖仓》 (2026-12-17) https://mp.weixin.qq.com/s/7DMdtGgroapuEmsCUtvBLw
