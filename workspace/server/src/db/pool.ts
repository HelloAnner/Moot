import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";
import { config } from "../config.js";

let poolInstance: Pool | null = null;
let currentUrl = config.databaseUrl;

export function getDatabaseUrl(): string {
  return process.env.DATABASE_URL || process.env.MOOT_DATABASE_URL || currentUrl;
}

export function getPool(): Pool {
  const url = getDatabaseUrl();
  if (!poolInstance || currentUrl !== url) {
    if (poolInstance) {
      void poolInstance.end().catch(() => {});
    }
    currentUrl = url;
    poolInstance = new Pool({
      connectionString: url,
      max: 32,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 8_000,
    });
  }
  return poolInstance;
}

export async function closePool(): Promise<void> {
  if (poolInstance) {
    const p = poolInstance;
    poolInstance = null;
    await p.end();
  }
}

export async function dbQuery<T extends QueryResultRow = any>(
  sql: string,
  params?: any[]
): Promise<QueryResult<T>> {
  return getPool().query<T>(sql, params);
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function checkDatabaseHealth(): Promise<{
  ok: boolean;
  version?: string;
  latencyMs?: number;
  error?: string;
}> {
  const started = Date.now();
  try {
    const res = await dbQuery<{ version: string }>("SELECT version()");
    return {
      ok: true,
      version: res.rows[0]?.version?.split(" ").slice(0, 2).join(" ") || "PostgreSQL",
      latencyMs: Date.now() - started,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || String(err),
    };
  }
}
