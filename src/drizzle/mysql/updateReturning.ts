import { inArray } from 'drizzle-orm'

import type { MySQLDB, MySQLDrizzleAdapter, UpdateReturning } from './types.js'

// Parallel updates sharing one transaction each open a nested transaction,
// which Drizzle turns into `savepoint sp1` on the same connection. The
// savepoints collide (same name, out-of-order release) and MariaDB answers
// "SAVEPOINT sp1 does not exist". Serialize updateReturning per transaction
// object so savepoints never overlap. Top-level (non-transaction) calls keep
// running in parallel on separate pooled connections.
const txQueues = new WeakMap<object, Promise<unknown>>()

const runSerialized = <T>(db: MySQLDB, fn: () => Promise<T>): Promise<T> => {
  if ((db as { nestedIndex?: number }).nestedIndex === undefined) {
    return fn()
  }
  const previous = txQueues.get(db) ?? Promise.resolve()
  const run = previous.then(fn, fn)
  txQueues.set(
    db,
    run.catch(() => {}),
  )
  return run
}

export const updateReturning: UpdateReturning = async function updateReturning(
  this: MySQLDrizzleAdapter,
  { db: dbArg, fields, set, tableName, where },
) {
  const db = dbArg as MySQLDB
  const table = this.tables[tableName]

  // A nested transaction becomes a SAVEPOINT when we're already inside one
  return runSerialized(db, () =>
    db.transaction(async (tx) => {
    let idQuery = tx.select({ id: table.id }).from(table).$dynamic()

    if (where) {
      idQuery = idQuery.where(where)
    }

    const ids = (await idQuery.for('update')).map(({ id }) => id)

    if (!ids.length) {
      return []
    }

    await tx.update(table).set(set).where(inArray(table.id, ids))

    const rows = await (fields && Object.keys(fields).length
      ? tx.select(fields as any).from(table)
      : tx.select().from(table)
    ).where(inArray(table.id, ids))

      return rows as Record<string, unknown>[]
    }),
  )
}
