import type { Connect, Migration } from 'payload'
import type { PoolConnection } from 'mysql2'

import { drizzle } from 'drizzle-orm/mysql2'
import { createPool } from 'mysql2/promise'

import type { DrizzleAdapter } from './drizzle/types.js'
import type { MySQLAdapter } from './types.js'

import { patchMariaDBDialect } from './drizzle/mysql/patchMariaDBDialect.js'
import { pushDevSchema } from './drizzle/utilities/pushDevSchema.js'

/**
 * Session settings every pooled connection needs:
 * - ANSI_QUOTES: the shared drizzle code quotes identifiers with "double quotes" in raw SQL
 * - UTC time zone: DATETIME values are written and read as UTC
 */
const SESSION_SETUP = [
  `SET SESSION sql_mode = CONCAT_WS(',', NULLIF(@@SESSION.sql_mode, ''), 'ANSI_QUOTES')`,
  `SET SESSION time_zone = '+00:00'`,
]

export const connect: Connect = async function connect(
  this: MySQLAdapter,
  options = {
    hotReload: false,
  },
) {
  const { hotReload } = options

  try {
    if (!this.pool) {
      this.pool = createPool({
        charset: 'utf8mb4_unicode_ci',
        ...this.poolOptions,
        // The adapter depends on these, see columns.ts
        dateStrings: true,
        jsonStrings: true,
        supportBigNumbers: true,
        timezone: 'Z',
      })

      // The promise pool wraps a callback pool, which is where 'connection' fires
      ;(this.pool as unknown as { pool: { on: Function } }).pool.on(
        'connection',
        (connection: PoolConnection) => {
          for (const statement of SESSION_SETUP) {
            connection.query(statement)
          }
        },
      )

      if (!this.flavor) {
        const [rows] = await this.pool.query('SELECT VERSION() AS version')
        const version = String((rows as { version: string }[])[0]?.version ?? '')
        this.flavor = version.toLowerCase().includes('mariadb') ? 'mariadb' : 'mysql'
        this.payload.logger.debug(`[payload-db-mysql] Connected to ${this.flavor} ${version}`)
      }
    }

    const logger = this.logger || false

    // MariaDB has no LATERAL joins, drizzle's planetscale mode avoids them
    this.drizzle = drizzle(this.pool, {
      logger,
      mode: this.flavor === 'mariadb' ? 'planetscale' : 'default',
      schema: this.schema,
    }) as unknown as MySQLAdapter['drizzle']

    if (this.flavor === 'mariadb') {
      patchMariaDBDialect(this.drizzle)
    }

    if (!hotReload) {
      if (process.env.PAYLOAD_DROP_DATABASE === 'true') {
        this.payload.logger.info(`---- DROPPING TABLES ----`)
        await this.dropDatabase({ adapter: this })
        this.payload.logger.info('---- DROPPED TABLES ----')
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    this.payload.logger.error({ err, msg: `Error: cannot connect to MySQL: ${message}` })
    if (typeof this.rejectInitializing === 'function') {
      this.rejectInitializing()
    }
    throw new Error(`Error: cannot connect to MySQL: ${message}`)
  }

  // Only push schema if not in production
  if (
    process.env.NODE_ENV !== 'production' &&
    process.env.PAYLOAD_MIGRATING !== 'true' &&
    this.push !== false
  ) {
    await pushDevSchema(this as unknown as DrizzleAdapter)
  }

  if (typeof this.resolveInitializing === 'function') {
    this.resolveInitializing()
  }

  if (process.env.NODE_ENV === 'production' && this.prodMigrations) {
    await this.migrate({ migrations: this.prodMigrations as Migration[] })
  }
}
