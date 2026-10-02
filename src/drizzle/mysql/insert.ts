import type { SQL } from 'drizzle-orm'

import { and, eq, getTableColumns, inArray } from 'drizzle-orm'

import type { Insert } from '../types.js'
import type { MySQLDB, MySQLDrizzleAdapter } from './types.js'

type ConflictConfig = {
  set: Record<string, unknown>
  target: unknown
  where?: SQL
}

const getColumnKey = (table: any, column: unknown): string | undefined => {
  for (const [key, value] of Object.entries(getTableColumns(table))) {
    if (value === column) {
      return key
    }
  }
}

/** Selects rows back by primary key, in the order of `ids`. */
const selectByIDs = async (db: MySQLDB, table: any, ids: unknown[]) => {
  if (!ids.length) {
    return []
  }

  const rows = await db.select().from(table).where(inArray(table.id, ids))
  const byID = new Map(rows.map((row: Record<string, unknown>) => [String(row.id), row]))

  return ids.map((id) => byID.get(String(id))).filter(Boolean) as Record<string, unknown>[]
}

/**
 * INSERT ... ON CONFLICT DO UPDATE ... RETURNING emulation.
 * Without `where` this is a plain `ON DUPLICATE KEY UPDATE`. With `where` (Postgres only updates
 * a conflicting row when it matches) the existing row is checked first.
 *
 * Returns `null` when the row has no value for the conflict target, so it's a plain insert.
 */
const upsert = async (
  db: MySQLDB,
  table: any,
  row: Record<string, unknown>,
  { set, target, where }: ConflictConfig,
): Promise<null | Record<string, unknown>[]> => {
  const targets = Array.isArray(target) ? target : [target]
  const keyConditions: SQL[] = []

  for (const column of targets) {
    const key = getColumnKey(table, column)
    if (!key || row[key] === undefined || row[key] === null) {
      return null
    }
    keyConditions.push(eq(column as any, row[key]))
  }

  const keyWhere = and(...keyConditions)

  if (!where) {
    await db.insert(table).values(row).onDuplicateKeyUpdate({ set })
    return db.select().from(table).where(keyWhere).limit(1)
  }

  const [existing] = await db.select({ id: table.id }).from(table).where(keyWhere).limit(1).for('update')

  if (!existing) {
    await db.insert(table).values(row)
    return db.select().from(table).where(keyWhere).limit(1)
  }

  const [matching] = await db
    .select({ id: table.id })
    .from(table)
    .where(and(keyWhere, where))
    .limit(1)

  if (!matching) {
    return []
  }

  await db.update(table).set(set).where(keyWhere)
  return db.select().from(table).where(keyWhere).limit(1)
}

export const insert: Insert = async function insert(
  this: MySQLDrizzleAdapter,
  { db: dbArg, ignoreResult, onConflictDoUpdate, tableName, values },
) {
  const db = dbArg as unknown as MySQLDB
  const table = this.tables[tableName]
  const rows = Array.isArray(values) ? values : [values]

  if (rows.length === 0) {
    return []
  }

  if (onConflictDoUpdate && rows.length === 1) {
    const upserted = await upsert(db, table, rows[0], onConflictDoUpdate as ConflictConfig)

    if (upserted) {
      return upserted
    }
  }

  if (ignoreResult) {
    await db.insert(table).values(rows)
    return []
  }

  if (rows.every((row) => row.id !== undefined && row.id !== null)) {
    await db.insert(table).values(rows)
    return selectByIDs(db, table, rows.map((row) => row.id))
  }

  const idColumn = table.id

  if (idColumn?.autoIncrement) {
    // Multi row inserts don't guarantee consecutive AUTO_INCREMENT values (interleaved lock
    // mode, auto_increment_increment on clusters), so rows whose IDs are needed go one by one.
    const ids: unknown[] = []

    for (const row of rows) {
      const [header] = (await db.insert(table).values(row)) as unknown as [{ insertId: number }]
      ids.push(row.id ?? header.insertId)
    }

    return selectByIDs(db, table, ids)
  }

  // IDs generated in JS ($defaultFn, e.g. UUIDs)
  const returned = (await db.insert(table).values(rows).$returningId()) as { id: unknown }[]
  return selectByIDs(
    db,
    table,
    returned.map(({ id }) => id),
  )
}
