import { schema } from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;
export type Q = <T = Row>(text: string, params?: unknown[]) => Promise<T[]>;
type Db = { q: Q; tx: <T>(fn: (q: Q) => Promise<T>) => Promise<T>; close: () => Promise<void> };

export const demoMode = () =>
  process.env.DEMO_MODE ? process.env.DEMO_MODE === "1" : !process.env.DATABASE_URL;

/** A mistake the person can fix. Its message is shown on screen. */
export class UserError extends Error {}

async function open(): Promise<Db> {
  const db = process.env.DATABASE_URL ? await openPostgres(process.env.DATABASE_URL) : await openLocal();
  if (demoMode()) await (await import("./seed")).seedIfEmpty(db);
  return db;
}

async function openPostgres(connectionString: string): Promise<Db> {
  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString, max: 5 });
  const tx: Db["tx"] = async (fn) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      const out = await fn(async (t, p) => (await c.query(t, p)).rows as never);
      await c.query("commit");
      return out;
    } catch (e) {
      await c.query("rollback").catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  };
  await tx(async (q) => {
    await q("select pg_advisory_xact_lock(77001)");
    await q(schema);
  });
  return { q: async (t, p) => (await pool.query(t, p)).rows as never, tx, close: () => pool.end() };
}

async function openLocal(): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const dir = process.env.LOCAL_DB ?? ".data";
  const pg = await PGlite.create(dir);
  await pg.exec(schema);
  return {
    q: async (t, p) => (await pg.query(t, p)).rows as never,
    tx: (fn) => pg.transaction((c) => fn(async (t, p) => (await c.query(t, p)).rows as never)) as never,
    close: () => pg.close(),
  };
}

const g = globalThis as unknown as { lotbuddyDb?: Promise<Db> };
const db = () =>
  (g.lotbuddyDb ??= open().catch((e) => {
    g.lotbuddyDb = undefined;
    throw e;
  }));

export const q: Q = async (t, p) => (await db()).q(t, p);
export const tx = async <T>(fn: (q: Q) => Promise<T>) => (await db()).tx(fn);
export const close = async () => (await db()).close();
