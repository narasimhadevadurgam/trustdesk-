import { Pool, types, type PoolClient } from 'pg';
import { logger } from '../logger';

// Keep DATE columns as 'YYYY-MM-DD' strings. The default JS Date parse would shift
// calendar days by the server's time zone and break window arithmetic.
types.setTypeParser(1082, (v: string) => v);

export function createPool(connectionString: string): Pool {
  return new Pool({ connectionString, max: 10 });
}

export async function withTx<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

// Containers can start before Postgres accepts connections; wait instead of crashing.
export async function connectWithRetry(pool: Pool, attempts = 30, delayMs = 1000): Promise<void> {
  for (let i = 1; ; i++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      if (i >= attempts) throw err;
      logger.warn('database not ready', { attempt: i });
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}
