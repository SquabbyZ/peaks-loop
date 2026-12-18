/**
 * Input shapes for the canonical presence-lease service.
 *
 * Pure type definitions: the resolved callerId is passed in as a typed
 * argument, never looked up from vendor env vars.
 */
import type { TerminalReason } from '../workflow/workflow-graph-types.js';
import type { GcResult, PresenceIndex, SkillPresenceLease } from './presence-lease-types.js';

export interface SetPresenceLeaseInput {
  readonly projectRoot: string;
  readonly sessionId?: string | null;
  readonly callerId?: string | null;
  readonly adapterEnv?: Record<string, string | undefined>;
  readonly workflowId: string;
  readonly graphRef: string;
  readonly skill: string;
  readonly depth?: number;
  readonly parentWorkflowId?: string;
  readonly now?: string;
  readonly staleLeases?: ReadonlyArray<SkillPresenceLease>;
  readonly mode?: string;
  readonly gate?: string;
}

export interface SetPresenceLeaseResult {
  readonly lease: SkillPresenceLease;
  readonly index: PresenceIndex;
  readonly gc: GcResult;
}

export interface ReadPresenceLeaseInput {
  readonly projectRoot: string;
  readonly sessionId?: string | null;
  readonly callerId: string;
  readonly workflowId: string;
  readonly graphRef: string;
}

export interface MarkPresenceLostInput {
  readonly projectRoot: string;
  readonly sessionId?: string | null;
  readonly callerId: string;
  readonly workflowId: string;
  readonly graphRef: string;
  readonly status?: 'terminalized' | 'lost';
  readonly reason: TerminalReason;
  readonly now?: string;
  readonly expectedCallerId?: string;
}

export interface TouchPresenceLeaseHeartbeatInput {
  readonly projectRoot: string;
  readonly sessionId?: string | null;
  readonly callerId: string;
  readonly workflowId: string;
  readonly now?: string;
}

export interface GcPresenceLeasesInput {
  readonly projectRoot: string;
  readonly now?: string;
  readonly leases?: ReadonlyArray<SkillPresenceLease>;
  readonly trigger?: 'manual' | 'workspace-init' | 'presence-set';
}
