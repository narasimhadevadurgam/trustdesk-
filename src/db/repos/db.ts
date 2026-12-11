import type { Pool, PoolClient } from 'pg';

/** Repos accept either the pool or a transaction client. */
export type Db = Pool | PoolClient;
