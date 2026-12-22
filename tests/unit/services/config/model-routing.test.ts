// tests/unit/services/config/model-routing.test.ts
//
// Coverage for model-routing: sync/async strongest-model precedence, env
// override vs runtime IDE probe (mocked), probe failure and disable paths,
// provider execution-model selection and error, and economy-mode routing.
//
// Dimensions covered: behavior, integration, a11y.
// Omitted: render (returns plain model strings and errors; no formatted output).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const detectorMocks = vi.hoisted(() => ({
  detectCurrentIdeModel: vi.fn<() => Promise<string | undefined>>()
}));

vi.mock('../../../../src/services/ide/current-model-detector.js', () => ({
  detectCurrentIdeModel: detectorMocks.detectCurrentIdeModel
}));

import {
  getConfiguredExecutionModelId,
  getEconomyAwareExecutionModelId,
  getStrongestModelId,
  getStrongestModelIdAsync,
  ProviderNotConfiguredError
} from '../../../../src/services/config/model-routing.js';
import type { ModelProviderConfig } from '../../../../src/services/config/config-types.js';

declareDimensions(
  'tests/unit/services/config/model-routing.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'returns plain model strings and errors; no formatted output' }]
);

const ENV_KEY = 'PEAKS_STRONGEST_MODEL_DEFAULT';
const originalEnv = process.env[ENV_KEY];

beforeEach(() => {
  delete process.env[ENV_KEY];
  detectorMocks.detectCurrentIdeModel.mockReset();
});

afterEach(() => {
  if (originalEnv === undefined) {
    delete process.env[ENV_KEY];
  } else {
    process.env[ENV_KEY] = originalEnv;
  }
  detectorMocks.detectCurrentIdeModel.mockReset();
});

describe('behavior — synchronous strongest model resolution', () => {
  it('when config sets a non-empty model, should trim and return it', () => {
    // given: a config model with surrounding whitespace
    // when: getStrongestModelId runs
    // then: the trimmed config value wins over the env fallback
    process.env[ENV_KEY] = 'env-model';

    expect(getStrongestModelId({ model: '  config-model  ' })).toBe('config-model');
  });

  it('when config model is blank or non-string, should fall back to the env override', () => {
    // given: an env override and configs with empty, whitespace, null and numeric models
    // when: getStrongestModelId runs for each
    // then: every invalid model falls back to the env value
    process.env[ENV_KEY] = 'env-model';
    const configs: Array<{ model?: unknown } | undefined> = [
      undefined,
      {},
      { model: '' },
      { model: '   ' },
      { model: null },
      { model: 42 },
      { model: { id: 'nested' } }
    ];

    for (const config of configs) {
      expect(getStrongestModelId(config)).toBe('env-model');
    }
  });

  it('when no config model or env override exists, should return the hardcoded default', () => {
    // given: no env override and a config without a usable model
    // when: getStrongestModelId runs
    // then: the legacy default model id is returned
    expect(getStrongestModelId()).toBe('claude-opus-4-7');
    expect(getStrongestModelId({ model: '   ' })).toBe('claude-opus-4-7');
  });
});

describe('integration — async runtime probe resolution', () => {
  it('when async config sets a model, should return it without probing the IDE', async () => {
    // given: a config model and a detector mock that would return another model
    // when: getStrongestModelIdAsync runs
    // then: config wins and the detector is never called
    detectorMocks.detectCurrentIdeModel.mockResolvedValue('probed-model');

    await expect(getStrongestModelIdAsync({ model: '  cfg-model  ' })).resolves.toBe('cfg-model');
    expect(detectorMocks.detectCurrentIdeModel).not.toHaveBeenCalled();
  });

  it('when the async env override is non-empty, should prefer it over the runtime probe', async () => {
    // given: an env override and a detector mock
    // when: getStrongestModelIdAsync runs
    // then: the env value wins and the detector is not consulted
    process.env[ENV_KEY] = 'env-model';
    detectorMocks.detectCurrentIdeModel.mockResolvedValue('probed-model');

    await expect(getStrongestModelIdAsync()).resolves.toBe('env-model');
    expect(detectorMocks.detectCurrentIdeModel).not.toHaveBeenCalled();
  });

  it('when the runtime probe returns a model, should use it when env is empty', async () => {
    // given: an empty env override and a detector returning a model
    // when: getStrongestModelIdAsync runs
    // then: the probed model is returned
    process.env[ENV_KEY] = '';
    detectorMocks.detectCurrentIdeModel.mockResolvedValue('probed-model');

    await expect(getStrongestModelIdAsync()).resolves.toBe('probed-model');
    expect(detectorMocks.detectCurrentIdeModel).toHaveBeenCalledTimes(1);
  });

  it('when async config model is invalid, should continue to the runtime probe', async () => {
    // given: blank or non-string config models with a detector returning a model
    // when: getStrongestModelIdAsync runs
    // then: the invalid config is skipped and the probe supplies the model
    detectorMocks.detectCurrentIdeModel.mockResolvedValue('probed-model');

    await expect(getStrongestModelIdAsync({ model: '   ' })).resolves.toBe('probed-model');
    await expect(getStrongestModelIdAsync({ model: 7 })).resolves.toBe('probed-model');
  });

  it('when the runtime probe yields no model, should fall back to the hardcoded default', async () => {
    // given: a detector returning undefined then an empty string
    // when: getStrongestModelIdAsync runs twice
    // then: both calls return the hardcoded default
    detectorMocks.detectCurrentIdeModel.mockResolvedValueOnce(undefined).mockResolvedValueOnce('');

    await expect(getStrongestModelIdAsync()).resolves.toBe('claude-opus-4-7');
    await expect(getStrongestModelIdAsync()).resolves.toBe('claude-opus-4-7');
    expect(detectorMocks.detectCurrentIdeModel).toHaveBeenCalledTimes(2);
  });

  it('when the runtime probe throws, should swallow the error and return the default', async () => {
    // given: a detector that rejects
    // when: getStrongestModelIdAsync runs
    // then: the failure is isolated and the hardcoded default is returned
    detectorMocks.detectCurrentIdeModel.mockRejectedValue(new Error('probe failed'));

    await expect(getStrongestModelIdAsync()).resolves.toBe('claude-opus-4-7');
    expect(detectorMocks.detectCurrentIdeModel).toHaveBeenCalledTimes(1);
  });

  it('when the runtime probe is disabled, should skip probing and return the default', async () => {
    // given: runtimeProbeDisabled=true with no config or env override
    // when: getStrongestModelIdAsync runs
    // then: the detector is never called and the default is returned
    detectorMocks.detectCurrentIdeModel.mockResolvedValue('probed-model');

    await expect(getStrongestModelIdAsync(undefined, true)).resolves.toBe('claude-opus-4-7');
    await expect(getStrongestModelIdAsync({ model: '  ' }, true)).resolves.toBe('claude-opus-4-7');
    expect(detectorMocks.detectCurrentIdeModel).not.toHaveBeenCalled();
  });
});

describe('behavior — configured execution model selection', () => {
  it('when providers hold a non-empty model, should return the first trimmed model', () => {
    // given: providers with undefined entries, blank models and two valid models
    // when: getConfiguredExecutionModelId runs
    // then: the first non-empty trimmed model is returned
    const providers: ModelProviderConfig = {
      blank: { model: '   ' },
      missing: undefined,
      noModel: {},
      first: { model: '  exec-model  ' },
      later: { model: 'second-model' }
    };

    expect(getConfiguredExecutionModelId(providers)).toBe('exec-model');
  });

  it('when providers are absent or hold no usable model, should throw ProviderNotConfiguredError', () => {
    // given: undefined providers and provider maps without any usable model
    // when: getConfiguredExecutionModelId runs
    // then: each throws a named ProviderNotConfiguredError with the default message
    const cases: Array<ModelProviderConfig | undefined> = [
      undefined,
      {},
      { a: undefined },
      { a: {} },
      { a: { model: '' } },
      { a: { model: '   ' } }
    ];

    for (const providers of cases) {
      expect(() => getConfiguredExecutionModelId(providers)).toThrow(ProviderNotConfiguredError);
      expect(() => getConfiguredExecutionModelId(providers)).toThrow(
        'Execution model must be configured in providers'
      );
    }
    try {
      getConfiguredExecutionModelId(undefined);
      expect.unreachable('expected ProviderNotConfiguredError');
    } catch (error) {
      expect(error).toBeInstanceOf(ProviderNotConfiguredError);
      expect((error as ProviderNotConfiguredError).name).toBe('ProviderNotConfiguredError');
    }
  });

  it('when a custom message is passed, should preserve it on the error instance', () => {
    // given: a ProviderNotConfiguredError constructed with a custom message
    // when: its message and name are read
    // then: both reflect the custom text and the canonical name
    const error = new ProviderNotConfiguredError('custom message');

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('ProviderNotConfiguredError');
    expect(error.message).toBe('custom message');
  });
});

describe('behavior — economy-aware execution model routing', () => {
  it('when economyMode is undefined or true, should use the configured provider model', () => {
    // given: providers with an executable model and economyMode unset or true
    // when: getEconomyAwareExecutionModelId runs
    // then: the configured execution model is returned in both cases
    const providers: ModelProviderConfig = { p: { model: 'exec-model' } };

    expect(getEconomyAwareExecutionModelId({ providers, model: 'strong-config' })).toBe(
      'exec-model'
    );
    expect(
      getEconomyAwareExecutionModelId({ economyMode: true, providers, model: 'strong-config' })
    ).toBe('exec-model');
  });

  it('when economyMode is false, should use the strongest model resolver', () => {
    // given: economyMode false with a config model and an env-only config
    // when: getEconomyAwareExecutionModelId runs
    // then: the strongest model resolution decides instead of providers
    const providers: ModelProviderConfig = { p: { model: 'exec-model' } };

    expect(
      getEconomyAwareExecutionModelId({ economyMode: false, providers, model: 'strong-config' })
    ).toBe('strong-config');

    process.env[ENV_KEY] = 'env-strong';
    expect(getEconomyAwareExecutionModelId({ economyMode: false, providers })).toBe('env-strong');
  });
});

describe('a11y — configuration error message', () => {
  it('when the provider error is thrown, should explain that the execution model is missing', () => {
    // given: an unconfigured provider map
    // when: getConfiguredExecutionModelId throws
    // then: the error message is the human-readable default guidance
    let caught: unknown;
    try {
      getConfiguredExecutionModelId({});
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ProviderNotConfiguredError);
    expect((caught as ProviderNotConfiguredError).message).toBe(
      'Execution model must be configured in providers'
    );
  });
});
