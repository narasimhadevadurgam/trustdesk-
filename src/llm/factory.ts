import type { Config } from '../config';
import { LlmClient } from './client';
import { MockProvider } from './mock/mockProvider';
import { NaiveProvider } from './mock/naiveProvider';
import { OpenRouterProvider } from './openrouter';
import type { LlmProvider } from './types';

type LlmConfig = Pick<
  Config,
  | 'LLM_PROVIDER'
  | 'OPENROUTER_API_KEY'
  | 'OPENROUTER_MODEL'
  | 'OPENROUTER_BASE_URL'
  | 'LLM_TIMEOUT_MS'
  | 'LLM_MAX_RETRIES'
  | 'LLM_MAX_OUTPUT_TOKENS'
>;

export function createProvider(cfg: LlmConfig, nodeEnv: string | undefined = process.env.NODE_ENV): LlmProvider {
  // Under test the shell's key must never turn a run into a paid network call.
  const useRouter =
    cfg.LLM_PROVIDER === 'openrouter' ||
    (cfg.LLM_PROVIDER === 'auto' && cfg.OPENROUTER_API_KEY !== '' && nodeEnv !== 'test');
  if (useRouter) {
    return new OpenRouterProvider({
      apiKey: cfg.OPENROUTER_API_KEY,
      model: cfg.OPENROUTER_MODEL,
      baseUrl: cfg.OPENROUTER_BASE_URL,
    });
  }
  return cfg.LLM_PROVIDER === 'mock-naive' ? new NaiveProvider() : new MockProvider();
}

export function createLlmClient(cfg: LlmConfig, provider: LlmProvider = createProvider(cfg)): LlmClient {
  return new LlmClient(provider, {
    timeoutMs: cfg.LLM_TIMEOUT_MS,
    maxRetries: cfg.LLM_MAX_RETRIES,
    maxOutputTokens: cfg.LLM_MAX_OUTPUT_TOKENS,
  });
}
