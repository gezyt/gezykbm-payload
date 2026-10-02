import type { Payload } from 'payload'

import fs from 'fs'
import path from 'path'
import { BasePayload } from 'payload'
import { fileURLToPath } from 'url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { makeConfig, type TestDB } from '../config.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const dbs: TestDB[] = process.env.TEST_DB ? [process.env.TEST_DB as TestDB] : ['mysql', 'mariadb']

const tableExists = async (payload: Payload, table: string) => {
  const { rows } = await (payload.db as any).execute({
    drizzle: payload.db.drizzle,
    raw: `SELECT COUNT(*) AS c FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = '${table}'`,
  })
  return Number(rows[0].c) > 0
}

describe.each(dbs)('migrations (%s)', (db) => {
  const migrationDir = path.resolve(dirname, `../scratch/migrations-${db}`)
  let payload: Payload

  beforeAll(async () => {
    fs.rmSync(migrationDir, { force: true, recursive: true })
    fs.mkdirSync(migrationDir, { recursive: true })

    process.env.PAYLOAD_MIGRATING = 'true'
    payload = await new BasePayload().init({
      config: makeConfig(db, { migrationDir, push: false }),
    })
    // Start from an empty database, PAYLOAD_DROP_DATABASE already dropped every table
  })

  afterAll(async () => {
    delete process.env.PAYLOAD_MIGRATING
    await payload?.destroy()
  })

  it('creates a migration with the full schema', async () => {
    await payload.db.createMigration({
      forceAcceptWarning: true,
      migrationName: 'initial',
      payload,
    })

    const files = fs.readdirSync(migrationDir)
    const migrationFile = files.find((file) => file.endsWith('_initial.ts'))
    expect(migrationFile).toBeTruthy()
    expect(files.some((file) => file.endsWith('_initial.json'))).toBe(true)

    const source = fs.readFileSync(path.join(migrationDir, migrationFile!), 'utf8')
    expect(source).toContain(`from 'payload-db-mysql'`)
    expect(source).toContain('await db.execute(sql`')
    expect(source).toContain('CREATE TABLE \\`posts\\`')
  })

  it('migrates up, down and fresh', async () => {
    await payload.db.migrate()
    expect(await tableExists(payload, 'posts')).toBe(true)

    const doc = await payload.create({ collection: 'posts', data: { title: 'Migrated' } })
    expect(doc.id).toBeTruthy()

    const status = await payload.db.migrateStatus?.()
    expect(status).toBeUndefined() // migrateStatus prints a table and returns nothing

    await payload.db.migrateDown()
    expect(await tableExists(payload, 'posts')).toBe(false)

    await payload.db.migrateFresh({ forceAcceptWarning: true })
    expect(await tableExists(payload, 'posts')).toBe(true)

    const { totalDocs } = await payload.count({ collection: 'posts' })
    expect(totalDocs).toBe(0)
  })

  it('detects no changes once migrated', async () => {
    const before = fs.readdirSync(migrationDir).length

    await payload.db.createMigration({
      forceAcceptWarning: true,
      migrationName: 'empty',
      payload,
      skipEmpty: false,
    } as any)

    const emptyFile = fs.readdirSync(migrationDir).find((file) => file.endsWith('_empty.ts'))
    expect(fs.readdirSync(migrationDir).length).toBeGreaterThan(before)
    const source = fs.readFileSync(path.join(migrationDir, emptyFile!), 'utf8')
    expect(source).not.toContain('CREATE TABLE')
  })

  it('generates a drizzle schema file', async () => {
    const outputFile = path.join(migrationDir, 'schema.generated.ts')
    await payload.db.generateSchema({ outputFile })

    const source = fs.readFileSync(outputFile, 'utf8')
    expect(source).toContain(`from 'payload-db-mysql/drizzle/mysql-core'`)
    expect(source).toContain('mysqlTable(')
    expect(source).toContain('mysqlEnum(')
  })
})
