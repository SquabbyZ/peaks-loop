# Learn/Sell operating model

Six blocks, one order. Each block answers one question and writes one artifact; the artifact is
the gate before the next block.

| Block | Question | The evidence | Artifact |
|---|---|---|---|
| ICP and job | Who has which job, and what do they use today? | one segment, one job, one named alternative | `sell/lean-canvas-<rid>.md` |
| Positioning | Why switch to us, in one sentence? | the statement, the wedge, three competitors | `sell/positioning-<rid>.md` |
| Pricing | What will they pay, and how do we test it? | a ladder, a test, a decision rule | `sell/pricing-<rid>.md` |
| GTM and channel | Where do the first ten users come from? | three channels, the first ten users, cost | `sell/gtm-<rid>.md` |
| Unit economics | Does one customer make money? | CAC, LTV, payback, the break-even source | `sell/unit-economics-<rid>.md` |
| Retention | Do they come back, pay and recommend? | the retention curve and a PMF verdict | `sell/lean-canvas-<rid>.md` |

## The order is fixed

ICP and positioning first, because a price test on an undefined customer measures noise. Unit
economics follows the channel, because CAC is a channel fact. Retention is last and is the only
block that can support a PMF claim.

## The one-line test for each block

- **ICP:** one segment that a single sentence can describe; "developers" is not a segment.
- **Positioning:** the statement names the alternative the customer uses today.
- **Pricing:** the test has a decision rule written before the result arrives.
- **Channel:** each channel names its cost per user and the first ten users by source.
- **Unit economics:** every number carries its source; an unsourced number is `假设`.
- **Retention:** the curve is measured over real accounts, not a demo cohort.

## Who does what

The person chooses the ICP, the positioning and the price direction; the LLM runs
`peaks evaluate --preset business`, reads the evidence and writes every artifact. The person
never types a CLI verb.
