import pg from 'pg';
import { env } from '../config/env.js';

// bigint (int8) columns hold cents; values stay far below 2^53, so parse them as numbers
pg.types.setTypeParser(20, (v) => Number(v));
// DATE columns are Nairobi calendar days: keep them as 'YYYY-MM-DD' strings. The default parser turns
// them into a Date at the server's local midnight, which shifts the day once serialised to UTC JSON.
pg.types.setTypeParser(1082, (v) => v);

export const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 10 });

/**
 * Runs fn inside one database transaction and always returns the connection to the pool before the caller
 * continues. Work that needs other queries (loading the result, audit, notifications) must happen after this
 * returns: a request that keeps its own connection while waiting for a second one can, under load, hold every
 * connection in the pool and wait forever (found by the k6 test with 15 simultaneous students).
 */
export async function inTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Parameterised query helper. Never build SQL by string concatenation with user input. */
export async function query<T extends pg.QueryResultRow>(text: string, params: unknown[] = []) {
  return pool.query<T>(text, params);
}
