import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../../src/db/migrate';
import { MigrationChecksumError } from '../../src/errors';
import { migrationsDir, resetDb, testPool } from '../helpers/db';

describe('migrations', () => {
  let pool: Pool;
  beforeAll(() => {
    pool = testPool();
  });
  afterAll(async () => {
    await pool.end();
  });

  it('builds the schema from an empty database and a rerun is a no-op', async () => {
    await resetDb(pool);
    const first = await migrate(pool, migrationsDir);
    expect(first.applied).toHaveLength(5);
    const tables = await pool.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
    );
    const names = tables.rows.map((r) => r.table_name);
    for (const t of ['tickets', 'ticket_labels', 'knowledge_chunks', 'agent_runs', 'tool_action_requests', 'eval_runs']) {
      expect(names).toContain(t);
    }
    const second = await migrate(pool, migrationsDir);
    expect(second.applied).toHaveLength(0);
    expect(second.skipped).toHaveLength(5);
  });

  it('fails when an applied migration file was edited', async () => {
    await resetDb(pool);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
    fs.writeFileSync(path.join(dir, '001_a.sql'), 'CREATE TABLE a (id int);');
    await migrate(pool, dir);
    fs.writeFileSync(path.join(dir, '001_a.sql'), 'CREATE TABLE a (id int, x int);');
    await expect(migrate(pool, dir)).rejects.toBeInstanceOf(MigrationChecksumError);
  });

  it('fails on a missing or empty directory', async () => {
    await expect(migrate(pool, path.join(os.tmpdir(), 'does-not-exist-xyz'))).rejects.toThrow(/not found/);
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-empty-'));
    await expect(migrate(pool, empty)).rejects.toThrow(/No migration files/);
  });

  it('rolls back a failing migration and leaves it unrecorded', async () => {
    await resetDb(pool);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-bad-'));
    fs.writeFileSync(path.join(dir, '001_bad.sql'), 'CREATE TABLE ok_t (id int); SELECT * FROM nope;');
    await expect(migrate(pool, dir)).rejects.toThrow();
    const r = await pool.query("SELECT to_regclass('public.ok_t') AS t");
    expect(r.rows[0].t).toBeNull();
  });
});
