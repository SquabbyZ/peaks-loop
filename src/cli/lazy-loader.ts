// src/cli/lazy-loader.ts
//
// Small loader helpers shared by the lazy route table in `lazy-routes.ts`.
// `one()` wraps a single register export; `loadSequence()` runs several module
// loaders concurrently and flattens their registrars in declaration order so a
// command tree registers its subcommands in the same order as the full program.

import type { Command } from 'commander';

import type { ProgramIO } from './cli-helpers.js';

export type CommandRegistrar = (program: Command, io: ProgramIO) => void;
export type LazyRouteLoader = () => Promise<readonly CommandRegistrar[]>;

type LazyModule = Readonly<Record<string, unknown>>;

/** Load a module and normalize its named register export(s) to `CommandRegistrar`. */
export function loadRegistrar(
  load: () => Promise<LazyModule>,
  ...names: string[]
): LazyRouteLoader {
  return async () => {
    const mod = await load();
    return names.map((name) => {
      const registrar = mod[name];
      if (typeof registrar !== 'function') {
        throw new Error(`lazy route: module has no register export '${name}'`);
      }
      return registrar as CommandRegistrar;
    });
  };
}

/** Several modules register different parts of one command tree, in order. */
export function loadSequence(...loaders: readonly LazyRouteLoader[]): LazyRouteLoader {
  return async () => {
    const groups = await Promise.all(loaders.map((loader) => loader()));
    return groups.flat();
  };
}

export const one = (load: () => Promise<LazyModule>, name: string): LazyRouteLoader =>
  loadRegistrar(load, name);

// Group modules shared by several top-level command names.

export const coreSkill = one(
  () => import('./commands/core/skill-command.js'),
  'registerSkillCommand'
);
export const coreSession = one(
  () => import('./commands/core/session-command.js'),
  'registerSessionCommand'
);
export const workflowGroup = one(
  () => import('./commands/workflow-commands.js'),
  'registerWorkflowCommands'
);
export const loopEval = one(
  () => import('./commands/loop-eval-commands.js'),
  'registerWorkflowEvalCommands'
);
export const superCommands = one(() => import('./commands/_super.js'), 'registerSuperCommands');
export const capabilityGroup = one(
  () => import('./commands/capability-worker-config-sc-commands.js'),
  'registerCapabilityWorkerConfigAndSCCommands'
);
export const userTouchpoints = one(
  () => import('./commands/user-touchpoint-commands.js'),
  'registerUserTouchpointCommands'
);
export const playwrightGroup = one(
  () => import('./commands/playwright-commands.js'),
  'registerPlaywrightCommands'
);
export const stratTactGroup = one(
  () => import('./commands/strat-tact-commands.js'),
  'registerStratTactCommands'
);
