import { buildApp } from './app';
import { ConfigError, loadConfig } from './config';
import { createAiDeps } from './composition';
import { migrate } from './db/migrate';
import { connectWithRetry, createPool } from './db/pool';
import { JobRunner, recoverStaleJobs } from './eval/jobs';
import { logger } from './logger';
import { seed } from './seed/seed';

async function main(): Promise<void> {
  const cfg = loadConfig();
  const pool = createPool(cfg.DATABASE_URL);
  await connectWithRetry(pool);
  if (cfg.AUTO_MIGRATE) await migrate(pool, cfg.MIGRATIONS_DIR);
  if (cfg.AUTO_SEED) await seed(pool, cfg.DATA_DIR);

  const recovered = await recoverStaleJobs(pool);
  if (recovered > 0) logger.warn('marked interrupted eval runs as failed', { count: recovered });

  const ai = createAiDeps(cfg, pool);
  const jobs = new JobRunner(ai, cfg.LLM_MAX_CALLS_PER_EVAL);
  const app = buildApp({ ai, jobs, tokens: { agent: cfg.AGENT_TOKEN, manager: cfg.MANAGER_TOKEN } });
  const server = app.listen(cfg.PORT, () => {
    logger.info('listening', { port: cfg.PORT, provider: ai.llm.providerName, model: ai.llm.model });
  });

  const stop = () => {
    server.close(() => void pool.end().then(() => process.exit(0)));
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((err) => {
  // Names only for configuration errors: values may be secrets.
  if (err instanceof ConfigError) logger.error('invalid configuration', { variables: err.variables });
  else logger.error('startup failed', { error: err instanceof Error ? err.name : 'unknown' });
  process.exit(1);
});
