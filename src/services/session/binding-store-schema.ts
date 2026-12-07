/**
 * Binding store — zod schemas and their inferred types.
 *
 * The persisted multi-instance binding registry shape. Extracted verbatim from
 * `binding-store.ts` so that module stays under the raw-line cap; the schemas
 * and types are re-exported from the parent module.
 */

import { z } from 'zod';

export const InstanceRecordSchema = z.object({
  startedAt: z.string().datetime(),
  roles: z.array(z.string()).default([]),
  callerId: z.string().min(1),
  lastHeartbeat: z.string().datetime()
});

export const BindingSchema = z.object({
  ownerHint: z.string().min(1),
  pid: z.number().int().gt(0),
  lastHeartbeat: z.string().datetime(),
  scope: z.string().min(1),
  instances: z.record(z.string(), InstanceRecordSchema)
});

export type InstanceRecord = z.infer<typeof InstanceRecordSchema>;
export type Binding = z.infer<typeof BindingSchema>;
