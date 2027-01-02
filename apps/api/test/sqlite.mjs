import { memorySqlite } from '../dist/memorySqlite.js';

// Match the subset of the D1 binding used by the private adapters.
export function sqlite(t) {
  const db=memorySqlite();
  t.after(()=>db.connection.close());
  return db;
}
