## RD dispatch policy — handoff contract

This policy is the static contract the `rd` dispatch carries. It is tracked; its
sha256 is the policy version recorded on the dispatch.

<!-- policy-version: v1 -->

## The generated artifact contract is authoritative

The `## Artifact contract` block already in this prompt is the authoritative,
request-type-dependent set of required artifacts. It is generated from the
prerequisite table, so it names every artifact this dispatch must produce and
the rows the request type adds; this policy does not repeat or narrow that list.

## Do not hand off before the contract is satisfied

Do not hand off to QA before the generated artifact contract is satisfied. A
missing or incomplete artifact is an incomplete handoff, not a warning to hand
off anyway. A measured feedback line, when the frozen benchmark is available,
names the rd failure hotspots; use it to close the gaps first.
