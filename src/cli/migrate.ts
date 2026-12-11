import { loadConfig } from '../config';
import { createPool, connectWithRetry } from '../db/pool';
import { migrate } from '../db/migrate';

async function main(): Promise<void> {
  const cfg = loadConfig();
  const pool = createPool(cfg.DATABASE_URL);
  try {
    await connectWithRetry(pool);
    const r = await migrate(pool, cfg.MIGRATIONS_DIR);
    console.log(`migrations applied: ${r.applied.length}, already applied: ${r.skipped.length}`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
