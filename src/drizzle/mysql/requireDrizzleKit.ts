import { sql } from 'drizzle-orm'
import { createRequire } from 'module'

import type { RequireDrizzleKit } from '../types.js'
import type { MySQLDB } from './types.js'

import { loadMySQLPush } from './loadMySQLPush.js'

const require = createRequire(import.meta.url)

export const requireDrizzleKit: RequireDrizzleKit = () => {
  const { generateMySQLDrizzleJson, generateMySQLMigration } = require('drizzle-kit/api')

  return {
    generateDrizzleJson: generateMySQLDrizzleJson,
    generateMigration: generateMySQLMigration,
    // drizzle-kit wants the database name for MySQL, the other arguments are Postgres only
    pushSchema: async (schema, drizzle) => {
      const [rows] = (await (drizzle as unknown as MySQLDB).execute(
        sql`SELECT DATABASE() AS name`,
      )) as unknown as [{ name: string }[]]

      return loadMySQLPush()(schema, drizzle, rows[0].name)
    },
  }
}
