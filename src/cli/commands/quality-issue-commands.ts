/**
 * `peaks quality issue draft|authorize|publish|handoff` registration.
 *
 * The handlers live in `quality-issue-actions.ts`; this file only declares the
 * internal options. The user never types these verbs — the skills call them.
 */

import type { Command } from 'commander';

import { addJsonOption, type ProgramIO } from '../cli-helpers.js';
import {
  ROLES,
  runAuthorize,
  runDraft,
  runHandoff,
  runPublish,
  type AuthorizeOptions,
  type DraftOptions,
  type HandoffOptions,
  type PublishOptions
} from './quality-issue-actions.js';

export function registerIssueCommands(quality: Command, io: ProgramIO): void {
  const issue = quality
    .command('issue')
    .description('Internal issue export primitives (draft, authorize, publish, handoff)');

  addJsonOption(
    issue
      .command('draft')
      .description('Turn one finding into a six-question defect draft (skills call this)')
      .requiredOption('--finding <path>', 'finding JSON inside the project')
      .requiredOption('--role <role>', `reporter role: ${ROLES.join(', ')}`)
      .option('--release <id>', 'release identifier', 'local')
      .option('--build <id>', 'build identifier')
      .option('--environment <name>', 'environment label', 'local')
      .option('--evidence <paths...>', 'evidence paths to attach')
      .option('--screenshot <paths...>', 'screenshot paths to attach (no image bytes)')
      .option('--project <path>', 'target project root (default: cwd)')
  ).action((options: DraftOptions) => runDraft(io, options));

  addJsonOption(
    issue
      .command('authorize')
      .description('Record the first-write authorization after the person agrees')
      .requiredOption('--board <id>', 'designated Feishu board')
      .requiredOption('--scope <classes>', 'comma-separated issue classes')
      .requiredOption('--expires <iso>', 'authorization expiry')
      .requiredOption('--approved-by <name>', 'person who approved this write')
      .option('--project <path>', 'target project root (default: cwd)')
  ).action((options: AuthorizeOptions) => runAuthorize(io, options));

  addJsonOption(
    issue
      .command('publish')
      .description('Publish a draft to the designated board only when authorized and consented')
      .requiredOption('--draft <path>', 'draft evidence JSON inside the project')
      .option('--consent', 'explicit consent to this external write')
      .option('--project <path>', 'target project root (default: cwd)')
  ).action((options: PublishOptions) => runPublish(io, options));

  addJsonOption(
    issue
      .command('handoff')
      .description('Return the role route: one lane pick for a developer, register otherwise')
      .option('--draft <path>', 'draft evidence JSON inside the project')
      .option('--role <role>', `reporter role: ${ROLES.join(', ')}`)
      .option('--project <path>', 'target project root (default: cwd)')
  ).action((options: HandoffOptions) => runHandoff(io, options));
}
