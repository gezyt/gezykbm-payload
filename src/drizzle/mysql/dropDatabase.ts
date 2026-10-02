import type { DropDatabase } from '../types.js'
import type { MySQLDrizzleAdapter } from './types.js'

/**
 * Drops every table in the current database. FOREIGN_KEY_CHECKS is a session variable, so all
 * statements run on one pooled connection.
 */
export const dropDatabase: DropDatabase = async function ({ adapter }) {
  const { pool } = adapter as unknown as MySQLDrizzleAdapter
  const connection = await pool.getConnection()

  try {
    const [rows] = await connection.query(
      `SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'`,
    )

    await connection.query('SET FOREIGN_KEY_CHECKS = 0')

    try {
      for (const { name } of rows as { name: string }[]) {
        await connection.query(`DROP TABLE IF EXISTS \`${name.replace(/`/g, '``')}\``)
      }
    } finally {
      await connection.query('SET FOREIGN_KEY_CHECKS = 1')
    }
  } finally {
    connection.release()
  }
}
