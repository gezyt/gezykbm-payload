import type { SQL } from 'drizzle-orm'
import type { MySql2Database } from 'drizzle-orm/mysql2'
import type { Pool } from 'mysql2/promise'

import type { DrizzleAdapter } from '../types.js'

export type MySQLFlavor = 'mariadb' | 'mysql'

export type MySQLDB = MySql2Database<Record<string, unknown>>

/**
 * Fields the MySQL dialect adds on top of the shared DrizzleAdapter. The vendored generic code
 * only touches them through `adapter.name === 'mysql'` branches.
 */
export type MySQLAdapterInternals = {
  /** Detected at connect time from `SELECT VERSION()` */
  flavor: MySQLFlavor
  /** Length used for VARCHAR columns that take part in an index, primary key or foreign key */
  indexedVarcharLength: number
  pool: Pool
  /**
   * `UPDATE ... RETURNING` emulation: MySQL has no RETURNING clause (MariaDB only for INSERT and
   * DELETE), so the matching rows are locked, updated and selected again.
   */
  updateReturning: UpdateReturning
}

export type UpdateReturning = (args: {
  db: unknown
  /** Columns to return, keyed like `.returning()` would take them. Defaults to every column. */
  fields?: Record<string, unknown>
  set: Record<string, unknown>
  tableName: string
  where: SQL | undefined
}) => Promise<Record<string, unknown>[]>

export type MySQLDrizzleAdapter = DrizzleAdapter & MySQLAdapterInternals
