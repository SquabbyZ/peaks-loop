/**
 * Role routing for an issue draft.
 *
 * A developer gets one pick between the two code lanes; the LLM runs the
 * chosen handoff. Every other role registers the issue with its evidence and
 * changes no code. No route starts a fix automatically.
 */

import type { IssueRole, IssueRoute } from './quality-issue-types.js';

export const DEVELOPER_LANE_CHOICES: readonly string[] = ['peaks-code', 'peaks-race-code'];

export function routeIssue(role: IssueRole): IssueRoute {
  if (role === 'developer') {
    return {
      role,
      kind: 'developer',
      handoff: 'pick-lane',
      choices: [...DEVELOPER_LANE_CHOICES],
      autoFix: false,
      nextAction:
        'Ask the person to pick peaks-code or peaks-race-code; the LLM runs the chosen handoff with the draft and evidence. No fix starts automatically.'
    };
  }
  return {
    role,
    kind: 'non-developer',
    handoff: 'register',
    choices: [],
    autoFix: false,
    nextAction:
      'Register the issue with its evidence; no code change. The developer lane picks up the fix when the issue is triaged.'
  };
}
