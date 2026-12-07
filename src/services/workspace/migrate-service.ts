/**
 * `peaks workspace migrate` — downstream-project content migration.
 *
 * The implementation is split by role beside this file: change-id extraction
 * (`migrate-change-id.ts`), the per-session plan (`migrate-plan.ts`), the
 * top-level → `_runtime/` consolidation (`migrate-runtime.ts`), shared
 * constants (`migrate-shared.ts`), and the entry point
 * (`migrate-workspace.ts`). The re-export below keeps every existing import
 * path working.
 */

export { migrateWorkspace } from './migrate-workspace.js';
