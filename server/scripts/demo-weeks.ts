/**
 * Demonstration data for weeks 1 to 4 of the student dashboard (see src/db/demoWeeks.ts).
 * Usage (server folder):   npm run demo:weeks
 * On a production database it runs only with ALLOW_DEMO_DATA=yes, like the demo seed. With that variable set,
 * the normal start command (seed.js) also runs it on every start, so a demo server stays up to date by itself.
 */
import { env } from '../src/config/env.js';
import { pool } from '../src/db/pool.js';
import { demoWeeks } from '../src/db/demoWeeks.js';

if (env.isProd && process.env.ALLOW_DEMO_DATA !== 'yes') {
  console.error('This adds demonstration data. On a production database set ALLOW_DEMO_DATA=yes to run it.');
  process.exit(1);
}
console.log(await demoWeeks());
await pool.end();
