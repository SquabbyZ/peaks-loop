kind: standard

# Case-generation standards

## API standard

- required field missing, wrong type, boundary and optional field
- at least one case per documented error code
- invalid input never returns 200
- auth missing, expired and unauthorized
- idempotency and concurrency

## Functional standard

- main flow, branch and end-to-end scenario
- state and role matrix
- UI interaction
- data and dependency failure

## Performance standard

- response time, throughput and resource budget at baseline, steady and peak
- stepped load and degradation
- stability at peak

## Automation standard

- stable, repeatable and clearly asserted cases are automation candidates
- subjective or one-off checks are manual

## Templates

- id, title, preconditions, steps, expected, assertions, C01–C14 tags, priority
- one positive case and at least three exception/boundary cases per function
- boundary cases sit at value-1, the value and value+1
