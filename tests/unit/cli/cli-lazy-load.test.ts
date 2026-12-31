// tests/unit/cli/cli-lazy-load.test.ts
//
// Proves the fast path loads only the routed command's module graph. Module
// loads are observed through vi.mock factories (a load probe), not timing, so
// the assertion is robust on any machine.
//
// Dimensions covered: behavior, integration.
// Omitted:
//   - render: the routed program's output is covered by cli-lazy-router.test.ts
//   - a11y: no human-visible text is produced by the loader itself

import { describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/cli/cli-lazy-load.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'output equivalence is covered by cli-lazy-router.test.ts' },
    { dim: 'a11y', reason: 'the loader produces no human-visible text of its own' }
  ]
);

const loads = vi.hoisted(() => ({ exec: 0, design: 0, skill: 0, program: 0 }));

vi.mock('../../../src/cli/commands/exec-commands.js', async (importOriginal) => {
  loads.exec += 1;
  return importOriginal();
});
vi.mock('../../../src/cli/commands/design-commands.js', async (importOriginal) => {
  loads.design += 1;
  return importOriginal();
});
vi.mock('../../../src/cli/commands/core/skill-command.js', async (importOriginal) => {
  loads.skill += 1;
  return importOriginal();
});
vi.mock('../../../src/cli/program.js', () => {
  loads.program += 1;
  return { createProgram: () => undefined };
});

import { loadCommandRegistrars } from '../../../src/cli/lazy-routes.js';
import { createProgramShell } from '../../../src/cli/program-shell.js';

describe('(behavior) fast path module loads', () => {
  it('when the exec route is loaded, should load the exec module and not unrelated command modules', async () => {
    // given: a fresh module graph with load probes on exec, design, skill and program
    // when: the exec route is rendered through the program shell
    // then: only the exec graph loads; the full program and other commands stay unloaded
    const registrars = await loadCommandRegistrars('exec');
    const program = createProgramShell(undefined, (shell, io) => {
      for (const register of registrars) register(shell, io);
    });
    expect(registrars).toHaveLength(1);
    expect(program.commands.map((command) => command.name())).toContain('exec');
    expect(loads.exec).toBeGreaterThan(0);
    expect(loads.design).toBe(0);
    expect(loads.skill).toBe(0);
    expect(loads.program).toBe(0);
  });
});

describe('(integration) load probe control arm', () => {
  it('when an unrelated module is imported directly, should make the probe observe the load', async () => {
    // given: the probe reported design-commands unloaded
    // when: design-commands is imported explicitly
    // then: the probe counts it, proving the probe can fail
    await import('../../../src/cli/commands/design-commands.js');
    expect(loads.design).toBeGreaterThan(0);
  });
});
