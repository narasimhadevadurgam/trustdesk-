import { loadConfig } from '../config';
import { connectWithRetry, createPool } from '../db/pool';
import { migrate } from '../db/migrate';
import { seed } from '../seed/seed';

async function main(): Promise<void> {
  const cfg = loadConfig();
  const pool = createPool(cfg.DATABASE_URL);
  try {
    await connectWithRetry(pool);
    await migrate(pool, cfg.MIGRATIONS_DIR);
    const c = await seed(pool, cfg.DATA_DIR);
    console.log(
      `seeded: ${c.customers} customers, ${c.orders} orders, ${c.tickets} tickets, ${c.tools} tools, ` +
        `${c.eval_cases} eval cases, ${c.documents} documents (${c.quarantined_documents} quarantined)`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
