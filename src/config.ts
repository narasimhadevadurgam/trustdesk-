import path from 'node:path';
import { z } from 'zod';

// src/ and dist/ both sit one level under the repo root (/app in the image),
// so migrations/, data/ and public/ resolve the same under tsx, node and vitest.
export const projectRoot = path.resolve(__dirname, '..');

const bool = z
  .enum(['true', 'false'])
  .default('true')
  .transform((v) => v === 'true');

const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().min(1),
  AGENT_TOKEN: z.string().min(8),
  MANAGER_TOKEN: z.string().min(8),
  LLM_PROVIDER: z.enum(['auto', 'mock', 'mock-naive', 'openrouter']).default('auto'),
  OPENROUTER_API_KEY: z.string().default(''),
  OPENROUTER_MODEL: z.string().default('openai/gpt-4o-mini'),
  OPENROUTER_BASE_URL: z.string().default('https://openrouter.ai/api/v1'),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(20000),
  LLM_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
  LLM_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(700),
  LLM_MAX_CALLS_PER_RUN: z.coerce.number().int().positive().default(6),
  LLM_MAX_CALLS_PER_EVAL: z.coerce.number().int().positive().default(60),
  AUTO_MIGRATE: bool,
  AUTO_SEED: bool,
  DATA_DIR: z.string().default(path.join(projectRoot, 'data')),
  MIGRATIONS_DIR: z.string().default(path.join(projectRoot, 'migrations')),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});

export type Config = z.infer<typeof schema>;

export class ConfigError extends Error {
  constructor(public readonly variables: string[]) {
    super(`Invalid configuration: ${variables.join(', ')}`);
    this.name = 'ConfigError';
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    // Names only: values may be secrets.
    const names = [...new Set(parsed.error.issues.map((i) => String(i.path[0])))];
    throw new ConfigError(names);
  }
  const cfg = parsed.data;
  if (cfg.AGENT_TOKEN === cfg.MANAGER_TOKEN) throw new ConfigError(['AGENT_TOKEN', 'MANAGER_TOKEN']);
  return cfg;
}
