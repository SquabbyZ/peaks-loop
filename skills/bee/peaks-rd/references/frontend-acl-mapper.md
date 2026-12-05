# Frontend anti-corruption layer (ACL) + Mapper aggregation (RD)

> Body of `## Frontend anti-corruption layer (ACL)`. When RD work touches the frontend (pure frontend OR full-stack), the frontend's internal model MUST NOT be polluted by external / API data shapes. Enforce the anti-corruption layer (ACL) discipline on every frontend slice.

## Three hard rules (BLOCKING)

1. **ACL — protect the frontend internals.** The frontend never consumes backend / API DTOs directly in components, pages, hooks, or stores. An anti-corruption layer translates every external shape into an internal one at the boundary.

2. **DTO ↔ ViewModel mapping — external fields → internal fields.** API / DTO field names and nesting are external concerns. Map them to internal ViewModel fields at the boundary. Backend field/schema drift must not leak past the mapper.

3. **Mapper aggregation — one file per domain.** All conversion logic for a domain lives in exactly one mapper file (e.g. `mappers/user.mapper.ts`), never scattered across pages / components. A page or component imports the mapper; it does not inline a mapping.

## Reference shape

```ts
// mappers/user.mapper.ts — the ONLY place user DTO ↔ ViewModel mapping lives
import type { UserDTO } from '@/api/types';        // external
import type { UserViewModel } from '@/models/user'; // internal

export function toUserViewModel(dto: UserDTO): UserViewModel {
  return { id: dto.user_id, name: dto.display_name, avatar: dto.avatar_url };
}
```

Components / hooks import `toUserViewModel`; they never destructure `dto.user_id` directly.

## Verification

QA / code-review must flag: (a) any component / hook / store consuming a `*DTO` or a raw API response field directly, (b) any `*.mapper.ts` duplication across pages. The mapper is the single translation seam between external DTOs and the internal ViewModel.

## Five ACL rules (shared contract) — BLOCKING

The three rules above govern the internal DTO → ViewModel seam. The five rules below govern the **external** boundary around it: where the contract lives, who may depend on it, and how mock and joint debugging stay honest. Both sets apply to the same slice; they are not alternatives.

1. **The shared contract package is the single source of truth.** A workspace package (conventionally named packages/contracts) owns the OpenAPI / JSON Schema definitions. Every consumer — frontend, backend, generated client, mock server — reads that one package. A contract copied into an app, duplicated as a second schema file, or re-declared as a hand-written type is a defect.

2. **The frontend depends only on the contract and the generated client.** Frontend code imports request/response shapes from the contract package or from the client generated from it. It MUST NOT import a backend-internal type, call an upstream provider directly, or hand-write a request/response type that the contract already defines.

3. **The backend reaches upstream only through an ACL adapter.** Every external provider/upstream call passes through one adapter that normalizes the upstream shape into the domain model. Raw upstream JSON MUST NOT be forwarded to the frontend, and upstream-specific fields (usage, cache metadata, provider error envelopes) MUST NOT appear in the API contract.

4. **Mock is generated from the contract.** The mock server / handlers are derived from the contract package (or generated from it). A hand-written mock that can drift from the contract is a defect: the mock and the contract are one artifact, not two.

5. **Joint debugging only switches the base URL.** Going from mock to a real backend changes the API base URL (or an environment variable) and nothing else. Frontend code MUST NOT carry a "mock branch", a per-environment response shape, or an adapter that fakes the contract. The same contract tests MUST run in both modes.

### Anti-patterns (appearance is a defect)

- Frontend bypasses the ACL and calls the upstream/provider directly.
- Backend returns raw upstream `usage` / provider error payloads to the frontend.
- Hand-written DTOs duplicated beside the contract, or types copied between apps.
- A mock file maintained separately from the contract, so the two can disagree.
- A "joint debugging" patch applied to the real endpoint instead of fixing the contract.
- Frontend-originated types that silently shadow the contract's field names.
