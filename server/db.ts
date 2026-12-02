export type Query = (sql: string, params?: any[]) => Promise<any[]>;
let pool: any, sqlite: any;
if (process.env.DATABASE_URL) {
  const { Pool } = await import("pg");
  pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 8 });
} else {
  if (process.env.NODE_ENV === "production")
    throw new Error("Set DATABASE_URL for production.");
  const { DatabaseSync } = await import("node:sqlite");
  sqlite = new DatabaseSync(process.env.SQLITE_PATH || "roister.sqlite");
  sqlite.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;");
}
let queue = Promise.resolve();
export async function transaction<T>(fn: (q: Query) => Promise<T>): Promise<T> {
  if (pool) {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      const val = await fn(async (sql, params = []) => {
        let index = 0;
        const statement = sql.replace(/\?/g, () => "$" + ++index);
        return (await c.query(statement, params)).rows;
      });
      await c.query("COMMIT");
      return val;
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  }
  const run = queue.then(async () => {
    sqlite.exec("BEGIN IMMEDIATE");
    try {
      const val = await fn(async (s, p = []) => sqlite.prepare(s).all(...p));
      sqlite.exec("COMMIT");
      return val;
    } catch (e) {
      sqlite.exec("ROLLBACK");
      throw e;
    }
  });
  queue = run.then(
    () => {},
    () => {},
  );
  return run;
}
export const query: Query = (s, p = []) => transaction((q) => q(s, p));
export async function init() {
  const statements = [
    "CREATE TABLE IF NOT EXISTS campaigns (id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, created BIGINT NOT NULL, status TEXT NOT NULL, csv TEXT NOT NULL, pdf TEXT NOT NULL, headers TEXT NOT NULL, profile TEXT NOT NULL, company_prompt TEXT NOT NULL, title_prompt TEXT NOT NULL, error TEXT NOT NULL DEFAULT '', lease TEXT, expires BIGINT NOT NULL DEFAULT 0)",
    "CREATE TABLE IF NOT EXISTS leads (campaign TEXT NOT NULL REFERENCES campaigns(id), num INTEGER NOT NULL, data TEXT NOT NULL, state TEXT NOT NULL, reason TEXT NOT NULL, company_key TEXT NOT NULL, PRIMARY KEY(campaign,num))",
    "CREATE INDEX IF NOT EXISTS lead_stage ON leads(campaign,state,num)",
    "CREATE INDEX IF NOT EXISTS lead_company ON leads(campaign,company_key,state)",
    "CREATE INDEX IF NOT EXISTS campaign_owner ON campaigns(owner,created)",
  ];
  for (const s of statements) await query(s);
}
