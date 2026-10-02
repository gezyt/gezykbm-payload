import type { DatabaseAdapterObj, Payload } from 'payload'

import { like, notLike } from 'drizzle-orm'
import { createDatabaseAdapter, defaultBeginTransaction, findMigrationDir } from 'payload'
import { fileURLToPath } from 'url'

import type { Operators } from './drizzle/index.js'
import type { DrizzleAdapter } from './drizzle/types.js'
import type { Args, MySQLAdapter } from './types.js'

import { connect } from './connect.js'
import {
  beginTransaction,
  buildCreateMigration,
  commitTransaction,
  count,
  countGlobalVersions,
  countVersions,
  create,
  createBlocksToJsonMigrator,
  createGlobal,
  createGlobalVersion,
  createSchemaGenerator,
  createVersion,
  deleteMany,
  deleteOne,
  deleteVersions,
  destroy,
  find,
  findDistinct,
  findGlobal,
  findGlobalVersions,
  findOne,
  findVersions,
  migrate,
  migrateDown,
  migrateFresh,
  migrateRefresh,
  migrateReset,
  migrateStatus,
  operatorMap,
  queryDrafts,
  rollbackTransaction,
  updateGlobal,
  updateGlobalVersion,
  updateJobs,
  updateMany,
  updateOne,
  updateVersion,
  upsert,
} from './drizzle/index.js'
import {
  columnToCodeConverter,
  countDistinct,
  createJSONQuery,
  defaultDrizzleSnapshot,
  deleteWhere,
  dropDatabase,
  execute,
  init,
  insert,
  requireDrizzleKit,
  updateReturning,
} from './drizzle/exports/mysql.js'

const filename = fileURLToPath(import.meta.url)

export const PACKAGE_NAME = 'payload-db-mysql'

export function mysqlAdapter(args: Args): DatabaseAdapterObj<MySQLAdapter> {
  const idType = args.idType || 'serial'
  const payloadIDType = idType === 'uuid' || idType === 'uuidv7' ? 'text' : 'number'
  const allowIDOnCreate = args.allowIDOnCreate ?? false
  const indexedVarcharLength = args.indexedVarcharLength ?? 255

  if (indexedVarcharLength < 1 || indexedVarcharLength > 768) {
    throw new Error('[payload-db-mysql] indexedVarcharLength must be between 1 and 768')
  }

  function adapter({ payload }: { payload: Payload }) {
    const migrationDir = findMigrationDir(args.migrationDir)
    let resolveInitializing: () => void = () => {}
    let rejectInitializing: () => void = () => {}

    const initializing = new Promise<void>((res, rej) => {
      resolveInitializing = res
      rejectInitializing = rej
    })

    // LIKE is case-insensitive under the default *_ci collations, so ILIKE isn't needed
    const operators = {
      ...operatorMap,
      contains: like,
      like,
      not_like: notLike,
    } as unknown as Operators

    const executeMethod = 'execute'

    const sanitizeStatements = ({
      sqlExecute,
      statements,
    }: {
      sqlExecute: string
      statements: string[]
    }) => {
      const lines = statements.map(
        (statement) => `${sqlExecute}${statement?.replaceAll('`', '\\`')}\`)`,
      )

      // drizzle-kit drops tables without dropping their foreign keys first, which MySQL rejects.
      // The migration runs on one connection, so the session flag covers every statement.
      if (statements.some((statement) => /^\s*DROP TABLE/i.test(statement))) {
        lines.unshift(`${sqlExecute}SET FOREIGN_KEY_CHECKS = 0;\`)`)
        lines.push(`${sqlExecute}SET FOREIGN_KEY_CHECKS = 1;\`)`)
      }

      return lines.join('\n')
    }

    const destroyAdapter = async function (this: MySQLAdapter) {
      await destroy.call(this)

      if (this.pool) {
        await this.pool.end()
        this.pool = undefined
      }
    }

    const adapter = createDatabaseAdapter<MySQLAdapter>({
      name: 'mysql',
      afterSchemaInit: args.afterSchemaInit ?? [],
      allowIDOnCreate,
      beforeSchemaInit: args.beforeSchemaInit ?? [],
      blocksAsJSON: args.blocksAsJSON ?? false,
      drizzle: undefined,
      features: {
        json: true,
      },
      fieldConstraints: {},
      findDistinct,
      flavor: args.flavor,
      generateSchema: createSchemaGenerator({
        columnToCodeConverter,
        corePackageSuffix: 'mysql-core',
        defaultOutputFile: args.generateSchemaOutputFile,
        tableImport: 'mysqlTable',
      }),
      idType,
      indexedVarcharLength,
      initializing,
      localesSuffix: args.localesSuffix || '_locales',
      logger: args.logger,
      operators,
      pool: undefined,
      poolOptions: args.pool,
      prodMigrations: args.prodMigrations,
      push: args.push,
      rawRelations: {},
      rawTables: {},
      readReplicasAfterWriteInterval: 0,
      relations: {},
      relationshipsSuffix: args.relationshipsSuffix || '_rels',
      schema: {},
      sessions: {},
      tableNameMap: new Map<string, string>(),
      tables: {},
      transactionOptions: args.transactionOptions || undefined,
      updateJobs,
      updateMany,
      updateReturning,
      versionsSuffix: args.versionsSuffix || '_v',

      // DatabaseAdapter
      beginTransaction: args.transactionOptions === false ? defaultBeginTransaction() : beginTransaction,
      commitTransaction,
      connect,
      count,
      countDistinct,
      countGlobalVersions,
      countVersions,
      create,
      createGlobal,
      createGlobalVersion,
      createJSONQuery,
      createMigration: buildCreateMigration({
        executeMethod,
        filename,
        sanitizeStatements,
      }),
      createVersion,
      defaultDrizzleSnapshot,
      defaultIDType: payloadIDType,
      deleteMany,
      deleteOne,
      deleteVersions,
      deleteWhere,
      destroy: destroyAdapter,
      dropDatabase,
      execute,
      find,
      findGlobal,
      findGlobalVersions,
      findOne,
      findVersions,
      foreignKeys: new Set(),
      indexes: new Set(),
      init,
      insert,
      migrate,
      migrateDown,
      migrateFresh,
      migrateRefresh,
      migrateReset,
      migrateStatus,
      migrationDir,
      packageName: PACKAGE_NAME,
      payload,
      queryDrafts,
      rejectInitializing,
      requireDrizzleKit,
      resolveInitializing,
      rollbackTransaction,
      updateGlobal,
      updateGlobalVersion,
      updateOne,
      updateVersion,
      upsert,
    } as any)

    adapter.blocksToJsonMigrator = createBlocksToJsonMigrator({
      adapter: adapter as unknown as DrizzleAdapter,
      executeMethod,
      sanitizeStatements,
    })

    return adapter
  }

  return {
    name: 'mysql',
    allowIDOnCreate,
    defaultIDType: payloadIDType,
    init: adapter,
  }
}

export { datetime, json } from './drizzle/mysql/columns.js'
export type {
  Args,
  CountDistinct,
  DeleteWhere,
  DropDatabase,
  Execute,
  GeneratedDatabaseSchema,
  GenericColumns,
  GenericRelation,
  GenericTable,
  IDType,
  MigrateDownArgs,
  MigrateUpArgs,
  MySQLAdapter,
  MySQLFlavor,
  MySQLSchemaHook,
} from './types.js'
export { sql } from 'drizzle-orm'
