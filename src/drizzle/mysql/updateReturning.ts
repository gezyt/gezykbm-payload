import { inArray } from 'drizzle-orm'

import type { MySQLDB, MySQLDrizzleAdapter, UpdateReturning } from './types.js'

export const updateReturning: UpdateReturning = async function updateReturning(
  this: MySQLDrizzleAdapter,
  { db: dbArg, fields, set, tableName, where },
) {
  const db = dbArg as MySQLDB
  const table = this.tables[tableName]

  // A nested transaction becomes a SAVEPOINT when we're already inside one
  return db.transaction(async (tx) => {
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
  })
}
