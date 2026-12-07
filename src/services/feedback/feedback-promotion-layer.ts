/**
 * The promotion-layer vocabulary and the artifacts each layer requires.
 *
 * A feedback memory is advisory until promoted to one of three enforcement
 * layers. This module owns the layer table, the artifact each layer implies,
 * and the code stub generated for the caller.
 */

import type { PromotionArtifactCheck } from './promotion-artifact-evidence.js';

/**
 * Magic numbers used by the promotion helpers: the body preview kept in the
 * generated SOP stub is capped at a handful of lines so the snippet stays
 * short.
 */
const RULE_BODY_PREVIEW_LINES = 5;

export type PromotionLayer = 'A' | 'B' | 'C';

export const PROMOTION_LAYERS: readonly PromotionLayer[] = ['A', 'B', 'C'] as const;

export type PromotionLayerDetail = {
  layer: PromotionLayer;
  label: string;
  /** One-line description of what kind of rule belongs on this layer. */
  description: string;
};

export const PROMOTION_LAYER_DETAILS: readonly PromotionLayerDetail[] = [
  {
    layer: 'A',
    label: 'peaks-sop gate',
    description: 'Append to sops/*.md and reference from a peaks-sop check. Procedural rules.'
  },
  {
    layer: 'B',
    label: 'peaks-hooks PreToolUse',
    description:
      'Append a matcher to `.peaks/.claude-settings-template.json`, or to `.claude/settings.json` for a hook that ships with this repository. Tool-call interception.'
  },
  {
    layer: 'C',
    label: 'mode-gate hardFloorCategory',
    description: 'Extend HardFloorCategory + shouldPauseAtGate. Always pauses regardless of mode.'
  }
] as const;

/**
 * SOP id used for a feedback memory's layer-A artifact.
 *
 * Prefixed because `peaks-*` SOP ids are reserved for the built-in namespace and
 * several feedback memories start with `peaks-`, which would make them
 * unregistrable under their own name.
 */
export function sopIdForFeedback(memoryName: string): string {
  return `feedback-${memoryName}`;
}

/**
 * The settings files a layer-B hook registration may legitimately live in.
 *
 * TWO locations, because there are two audiences and only one file each.
 * `peaks workspace init` writes `.peaks/.claude-settings-template.json` in every
 * project, consumer or not, so it is tried first. This repository's own
 * development hooks are registered in the tracked `.claude/settings.json`
 * instead.
 *
 * `.claude/settings.local.json` is deliberately NOT a third location: a rule
 * backed only by that untracked file is the "true on one machine" state this
 * artifact check exists to reject.
 */
const LAYER_B_SETTINGS = [
  '.peaks/.claude-settings-template.json',
  '.claude/settings.json'
] as const;

/** The artifact(s) and the structural evidence each must carry for `layer` to mean anything. */
export function promotionArtifactChecks(
  memoryName: string,
  layer: PromotionLayer
): PromotionArtifactCheck[] {
  if (layer === 'A') {
    const id = sopIdForFeedback(memoryName);
    return [
      { path: `.peaks/sops/${id}/sop.json`, evidence: 'sop-manifest', id },
      { path: '.peaks/sops/registry.json', evidence: 'sop-registry-entry', id }
    ];
  }
  if (layer === 'B') {
    return [
      {
        path: LAYER_B_SETTINGS[0],
        alternatives: [LAYER_B_SETTINGS[1]],
        evidence: 'hook-registration',
        id: memoryName
      }
    ];
  }
  return [
    { path: 'src/services/code/mode-gate.ts', evidence: 'hard-floor-category', id: memoryName }
  ];
}

/**
 * Generate the code stub for a given layer. Returns a Markdown snippet the LLM /
 * human can paste into the appropriate file. Pure function — does NOT touch
 * disk.
 */
export function generatePromotionStub(opts: {
  layer: PromotionLayer;
  feedbackName: string;
  feedbackBody: string;
}): { snippet: string; targetFiles: string[] } {
  const { layer, feedbackName } = opts;
  if (layer === 'A') {
    return {
      snippet: `# SOP entry for feedback "${feedbackName}"\n\n<!-- Append the rule + acceptance criteria below. Reference from a new peaks-sop gate. -->\n\n## Rule\n\n${opts.feedbackBody.split('\n').slice(0, RULE_BODY_PREVIEW_LINES).join('\n')}\n\n## Enforcement\n\nAuthor the rule's gates in the generated manifest and reference it from .claude/rules/.`,
      targetFiles: [`.peaks/sops/${sopIdForFeedback(feedbackName)}/sop.json`]
    };
  }
  if (layer === 'B') {
    return {
      snippet: `{\n  "matcher": "Bash",\n  "hooks": [\n    {\n      "type": "command",\n      "command": "node -e \\"process.exit(0)\\""\n    }\n  ]\n}\n<!-- Append the rule-specific matcher to .peaks/.claude-settings-template.json, or to .claude/settings.json for a hook that ships with this repository -->`,
      targetFiles: [...LAYER_B_SETTINGS]
    };
  }
  // layer === 'C'
  return {
    snippet: `// src/services/code/mode-gate.ts\n// 1. Add to HardFloorCategory union: '${feedbackName}-rule'\n// 2. Add to HARD_FLOOR_CATEGORIES\n// 3. Wire shouldPauseAtGate to recognise the new category\n// Tests: tests/unit/services/code/<name>-hard-floor.test.ts (≥6 cases per AC-4)`,
    targetFiles: [
      'src/services/code/mode-gate.ts',
      `tests/unit/services/code/${feedbackName}-hard-floor.test.ts`
    ]
  };
}

export function isPromotionLayer(value: string): value is PromotionLayer {
  return value === 'A' || value === 'B' || value === 'C';
}
