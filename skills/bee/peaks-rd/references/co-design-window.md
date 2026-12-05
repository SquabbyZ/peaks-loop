# Requirement / tech co-design window (RD side)

> Body of `## Requirement / tech co-design window`. RD joins the window when a
> technical spike changes a product assumption, or when a product decision moves
> a technical boundary. The shared record is `spike-<rid>.md`; the window closes
> only through the convergence-check.

## Where the window lives

`.peaks/_runtime/<sessionId>/prd/spike-<rid>.md` — the same file the PRD role
writes. RD appends technical questions and decisions; it does not fork a second
spike file.

## Parallel explore, serial freeze

- **Parallel explore.** PRD drafts acceptance while RD drafts the technical
  shape. Both leave open questions in `spike-<rid>.md`; neither draft is final.
- **Serial freeze.** Product acceptance freezes first (immutable PRD handoff),
  then RD locks its spec. The convergence-check is the gate between the two.

## Convergence-check (BLOCKING before `rd:spec-locked`)

1. no `open` entry remains — every question is `resolved` or `deferred`;
2. every resolution names the artifact it moved (acceptance criterion, contract
   field, migration, UI state);
3. a `deferred` entry names its owner and the trigger that re-opens the window;
4. `status: converged` was written after both roles read the file.

A spec lock taken while the window is `open` is a spec lock on a moving target;
if a post-freeze decision changes confirmed acceptance, record it with
`prd handoff init --version <n>` instead of editing the frozen handoff.

## ACL carries parallel development

After the freeze, the two sides build in parallel behind the anti-corruption
layer, and the ACL is the only seam either side may depend on:

- **shared contract** — one contract package (conventionally packages/contracts)
  owns the request/response shapes; consumers read it and nothing else;
- **generated mock** — the mock server/handlers are generated from that contract,
  so mock and contract cannot drift;
- **contract diff** — CI compares the contract against the previous released
  version (and the generated client/mock against the contract) and fails on a
  breaking change before merge.

The five ACL rules, the mapping seam and the anti-patterns live in
`frontend-acl-mapper.md` §"Five ACL rules (shared contract)".
