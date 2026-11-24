import { pool } from "./src/db/pool.js";

async function check() {
  const result = await pool.query(`
    SELECT
      current_database() AS database_name,
      current_schema() AS schema_name,
      to_regclass('public.alert_deliveries') AS alert_table,
      (SELECT name FROM schema_migrations
       WHERE name = '005_groups_payments.sql') AS migration_005
  `);

  console.log(result.rows);
  await pool.end();
}

check().catch(console.error);
