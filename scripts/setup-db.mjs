// Creates the tables and starting data. Safe to run on every deploy.
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('DATABASE_URL is not set. Copy .env.example to .env.local and fill it in.');
  process.exit(1);
}

const client = new pg.Client({ connectionString });
await client.connect();
try {
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(20261222)'); // two deploys at once take turns
  for (const file of ['schema.sql', 'seed.sql']) {
    await client.query(await readFile(new URL(`../db/${file}`, import.meta.url), 'utf8'));
  }
  await client.query('COMMIT');
  console.log('Database is ready: 3 services, 8 providers.');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  await client.end();
}
