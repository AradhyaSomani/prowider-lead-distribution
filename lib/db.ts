import { Pool, type PoolClient, type QueryResultRow } from 'pg';

// Next.js reloads modules in development, so keep one pool on globalThis.
const globalForDb = globalThis as unknown as { prowiderPool?: Pool };

function getPool(): Pool {
  if (!globalForDb.prowiderPool) {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 10,
      connectionTimeoutMillis: 30_000,
      idleTimeoutMillis: 10_000,
    });
    pool.on('error', (error) => console.error('Idle database connection failed', error));
    globalForDb.prowiderPool = pool;
  }
  return globalForDb.prowiderPool;
}

export async function query<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await getPool().query<T>(sql, params)).rows;
}

const DEADLOCK = '40P01';
const SERIALIZATION_FAILURE = '40001';

/** Runs `work` in one transaction: everything commits, or nothing does. */
export async function transaction<T>(work: (tx: PoolClient) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const tx = await getPool().connect();
    let broken: Error | undefined;
    try {
      await tx.query('BEGIN');
      const result = await work(tx);
      await tx.query('COMMIT');
      return result;
    } catch (error) {
      await tx.query('ROLLBACK').catch((rollbackError: Error) => { broken = rollbackError; });
      const code = (error as { code?: string }).code;
      if ((code !== DEADLOCK && code !== SERIALIZATION_FAILURE) || attempt === 3) throw error;
    } finally {
      tx.release(broken);
    }
  }
}

export async function closePool() {
  await globalForDb.prowiderPool?.end();
  globalForDb.prowiderPool = undefined;
}
