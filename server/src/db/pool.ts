import pg from 'pg';
import { env } from '../config/env.js';

// bigint (int8) columns hold cents; values stay far below 2^53, so parse them as numbers
pg.types.setTypeParser(20, (v) => Number(v));
// DATE columns are Nairobi calendar days: keep them as 'YYYY-MM-DD' strings. The default parser turns
// them into a Date at the server's local midnight, which shifts the day once serialised to UTC JSON.
pg.types.setTypeParser(1082, (v) => v);

export const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 10 });

/** Parameterised query helper. Never build SQL by string concatenation with user input. */
export async function query<T extends pg.QueryResultRow>(text: string, params: unknown[] = []) {
  return pool.query<T>(text, params);
}
