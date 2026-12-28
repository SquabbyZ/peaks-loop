/**
 * Prompt builder for role sub-agents: contract title, only the handoff sections
 * the role reads (via `sliceHandoff`), previous verify errors (strong
 * feedback), steps, completion criteria and one output-contract line.
 *
 * Default budget is 6000 bytes, so a cold-start prompt stays far below the
 * 47 KB role SKILL.md it replaces.
 */
import { sliceHandoff, truncateUtf8, type HandoffDocument } from '../../handoff/index.js';
import { getRoleContract, type RoleContract, type RoleId } from './contracts.js';

/** Default byte cap for a built role prompt. */
export const DEFAULT_ROLE_PROMPT_MAX_BYTES = 6000;

const BLOCK_SEPARATOR = '\n\n';
const HANDOFF_HEADER = '## Handoff\n';
const PROMPT_TRUNCATION_MARKER = '\n[truncated]';

/** Input for `buildRolePrompt`. */
export interface BuildRolePromptInput {
  readonly role: RoleId;
  readonly handoff: HandoffDocument;
  readonly errorFeedback?: readonly string[];
  readonly extraContext?: string;
  readonly maxBytes?: number;
}

/** Result of `buildRolePrompt`: the prompt plus what went into it. */
export interface BuildRolePromptResult {
  readonly prompt: string;
  readonly bytes: number;
  readonly sections: string[];
}

function listBlock(title: string, entries: readonly string[], numbered: boolean): string {
  const lines = entries.map((entry, index) => (numbered ? `${index + 1}. ${entry}` : `- ${entry}`));
  return `## ${title}\n${lines.join('\n')}`;
}

function outputContractLine(contract: RoleContract, rid: string, sessionId: string): string {
  const command = `peaks handoff write --rid ${rid} --session-id ${sessionId} --section <id> --owner ${contract.id} --status verified --body @<file>`;
  return `## Output contract\nPersist your result with \`${command}\` (sections: ${contract.writes.join(', ')}).`;
}

function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

function optionalContextBlocks(input: BuildRolePromptInput): string[] {
  const blocks: string[] = [];
  if (input.errorFeedback !== undefined && input.errorFeedback.length > 0) {
    blocks.push(listBlock('Previous verify errors', input.errorFeedback, false));
  }
  if (input.extraContext !== undefined && input.extraContext.trim().length > 0) {
    blocks.push(`## Extra context\n${input.extraContext.trim()}`);
  }
  return blocks;
}

/** Compose a role prompt from one contract and one handoff document. */
export function buildRolePrompt(input: BuildRolePromptInput): BuildRolePromptResult {
  const contract = getRoleContract(input.role);
  const limit = input.maxBytes ?? DEFAULT_ROLE_PROMPT_MAX_BYTES;
  const present = new Set(input.handoff.sections.map((section) => section.id));
  const readIds = contract.reads.filter((id) => present.has(id));

  const fixedBlocks = [
    `# ${contract.title}\nRole: ${contract.id}`,
    listBlock('Steps', contract.steps, true),
    listBlock('Completion criteria', contract.completion, false),
    ...optionalContextBlocks(input),
    outputContractLine(contract, input.handoff.rid, input.handoff.sessionId)
  ];

  const fixed = fixedBlocks.join(BLOCK_SEPARATOR);
  const handoffOverhead = byteLength(`${BLOCK_SEPARATOR}${HANDOFF_HEADER}${BLOCK_SEPARATOR}`);
  const handoffBudget = limit - byteLength(fixed) - handoffOverhead;
  const slice =
    readIds.length > 0 && handoffBudget > 0
      ? sliceHandoff(input.handoff, contract.reads, handoffBudget)
      : '';

  const blocks = [fixedBlocks[0] ?? ''];
  if (slice.length > 0) blocks.push(`${HANDOFF_HEADER}${slice}`);
  blocks.push(...fixedBlocks.slice(1));
  const prompt = truncateUtf8(blocks.join(BLOCK_SEPARATOR), limit, PROMPT_TRUNCATION_MARKER);
  return {
    prompt,
    bytes: byteLength(prompt),
    sections: slice.length > 0 ? readIds : []
  };
}
