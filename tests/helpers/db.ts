import { Pool } from 'pg';
import { TEST_DB_URL } from './globalSetup';
import { migrate } from '../../src/db/migrate';
import { projectRoot } from '../../src/config';
import path from 'node:path';

export const migrationsDir = path.join(projectRoot, 'migrations');

export function testPool(): Pool {
  return new Pool({ connectionString: TEST_DB_URL, max: 5 });
}

// Each suite starts from an empty schema so suites cannot influence each other.
export async function resetDb(pool: Pool): Promise<void> {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
}

export async function freshMigratedDb(pool: Pool): Promise<void> {
  await resetDb(pool);
  await migrate(pool, migrationsDir);
}
