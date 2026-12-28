/** Public surface of the role contracts and prompt builder. */
export { getRoleContract, type RoleContract, type RoleId } from './contracts.js';

export {
  buildRolePrompt,
  DEFAULT_ROLE_PROMPT_MAX_BYTES,
  type BuildRolePromptInput,
  type BuildRolePromptResult
} from './prompt-builder.js';
