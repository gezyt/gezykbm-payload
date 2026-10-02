import { sql } from 'drizzle-orm'

import type { Execute } from '../types.js'
import type { MySQLDB } from './types.js'

/**
 * mysql2 returns `[rows, fields]` for SELECTs and `[ResultSetHeader]` for writes. The shared code
 * expects `{ rows }` (pg/libsql style), so both shapes are normalised here.
 */
export const execute: Execute<any> = async function execute({
  db,
  drizzle,
  raw,
  sql: statement,
}) {
  const executeFrom = (db ?? drizzle) as unknown as MySQLDB
  const [result, fields] = (await executeFrom.execute(raw ? sql.raw(raw) : statement)) as unknown as [
    unknown,
    unknown,
  ]

  if (Array.isArray(result)) {
    return { fields, rows: result }
  }

  return { ...(result as Record<string, unknown>), rows: [] }
} as unknown as Execute<any>
