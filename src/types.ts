import type { DrizzleConfig, Relation, Relations, SQL } from 'drizzle-orm'
import type {
  AnyMySqlColumn,
  MySqlTableWithColumns,
  MySqlTransactionConfig,
} from 'drizzle-orm/mysql-core'
import type { MySql2Database } from 'drizzle-orm/mysql2'
import type { Pool, PoolOptions } from 'mysql2/promise'
import type { Payload, PayloadRequest } from 'payload'

import type { extendDrizzleTable, Operators } from './drizzle/index.js'
import type { MySQLAdapterInternals, MySQLFlavor } from './drizzle/mysql/types.js'
import type { BuildQueryJoinAliases, DrizzleAdapter } from './drizzle/types.js'

export type { MySQLFlavor }

type MySQLSchema = {
  relations: Record<string, GenericRelation>
  tables: Record<string, MySqlTableWithColumns<any>>
}

type MySQLSchemaHookArgs = {
  extendTable: typeof extendDrizzleTable
  schema: MySQLSchema
}

export type MySQLSchemaHook = (args: MySQLSchemaHookArgs) => MySQLSchema | Promise<MySQLSchema>

export type Args = {
  /**
   * Transform the schema after it's built.
   * You can use it to customize the schema with features that aren't supported by Payload.
   */
  afterSchemaInit?: MySQLSchemaHook[]
  /**
   * Enable this flag if you want to thread your own ID to create operation data, for example:
   * ```ts
   * const doc = await payload.create({ collection: 'posts', data: { id: 1, title: 'my title' } })
   * ```
   */
  allowIDOnCreate?: boolean
  /**
   * Transform the schema before it's built.
   */
  beforeSchemaInit?: MySQLSchemaHook[]
  /**
   * Store blocks as JSON on the parent row instead of in separate tables.
   */
  blocksAsJSON?: boolean
  /**
   * Skip server detection and force the SQL flavour.
   * By default it's read from `SELECT VERSION()` when the adapter connects.
   */
  flavor?: MySQLFlavor
  /**
   * Path of the file `payload generate:db-schema` writes to.
   */
  generateSchemaOutputFile?: string
  /**
   * Primary key type for collections without a custom `id` field.
   * @default 'serial'
   */
  idType?: 'serial' | 'uuid' | 'uuidv7'
  /**
   * Length of VARCHAR columns that take part in an index, primary key or foreign key.
   * InnoDB can't index TEXT columns, so these can't use LONGTEXT. With utf8mb4 the maximum is 768.
   * @default 255
   */
  indexedVarcharLength?: number
  localesSuffix?: string
  logger?: DrizzleConfig['logger']
  migrationDir?: string
  /**
   * mysql2 pool options, e.g. `{ uri: process.env.DATABASE_URL }`.
   * `dateStrings`, `jsonStrings`, `timezone` and `supportBigNumbers` are set by the adapter.
   */
  pool: PoolOptions
  prodMigrations?: {
    down: (args: MigrateDownArgs) => Promise<void>
    name: string
    up: (args: MigrateUpArgs) => Promise<void>
  }[]
  /**
   * Push the schema to the database in development (not in production or while migrating).
   * @default true
   */
  push?: boolean
  relationshipsSuffix?: string
  /**
   * Options for drizzle transactions. Pass `false` to disable transactions.
   */
  transactionOptions?: false | MySqlTransactionConfig
  versionsSuffix?: string
}

export type GenericColumns = {
  [x: string]: AnyMySqlColumn
}

export type GenericTable = MySqlTableWithColumns<{
  columns: GenericColumns
  dialect: string
  name: string
  schema: string
}>

export type GenericRelation = Relations<string, Record<string, Relation<string>>>

export type CountDistinct = (args: {
  column?: AnyMySqlColumn
  db: MySql2Database
  joins: BuildQueryJoinAliases
  tableName: string
  where: SQL
}) => Promise<number>

export type DeleteWhere = (args: {
  db: MySql2Database
  tableName: string
  where: SQL
}) => Promise<void>

export type DropDatabase = (args: { adapter: MySQLAdapter }) => Promise<void>

export type Execute<T> = (args: {
  db?: MySql2Database
  drizzle?: MySql2Database
  raw?: string
  sql?: SQL<unknown>
}) => Promise<{ rows: T[] }>

export interface GeneratedDatabaseSchema {
  schemaUntyped: Record<string, unknown>
}

type ResolveSchemaType<T> = 'schema' extends keyof T
  ? T['schema']
  : GeneratedDatabaseSchema['schemaUntyped']

export type Drizzle = { $client: Pool } & MySql2Database<
  ResolveSchemaType<GeneratedDatabaseSchema>
>

// Explicitly omit drizzle property for complete override in MySQLAdapter, required in ts 5.5
type MySQLDrizzleAdapter = Omit<
  DrizzleAdapter,
  | 'countDistinct'
  | 'deleteWhere'
  | 'drizzle'
  | 'dropDatabase'
  | 'execute'
  | 'idType'
  | 'insert'
  | 'operators'
  | 'relations'
>

export type MySQLAdapter = {
  afterSchemaInit: MySQLSchemaHook[]
  beforeSchemaInit: MySQLSchemaHook[]
  countDistinct: CountDistinct
  deleteWhere: DeleteWhere
  drizzle: Drizzle
  dropDatabase: DropDatabase
  execute: Execute<any>
  operators: Operators
  poolOptions: PoolOptions
  prodMigrations?: Args['prodMigrations']
  transactionOptions: false | MySqlTransactionConfig
} & MySQLAdapterInternals &
  MySQLDrizzleAdapter

export type IDType = 'integer' | 'numeric' | 'uuid' | 'varchar'

export type MigrateUpArgs = {
  /**
   * The MySQL Drizzle instance that you can use to execute SQL directly within the current transaction.
   * @example
   * ```ts
   * import { type MigrateUpArgs, sql } from 'payload-db-mysql'
   *
   * export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
   *   const [posts] = await db.execute(sql`SELECT * FROM posts`)
   * }
   * ```
   */
  db: Drizzle
  /**
   * The Payload instance that you can use to execute Local API methods.
   * To use the current transaction you must pass `req` to arguments.
   */
  payload: Payload
  /**
   * The `PayloadRequest` object that contains the current transaction
   */
  req: PayloadRequest
}

export type MigrateDownArgs = MigrateUpArgs

declare module 'payload' {
  export interface DatabaseAdapter
    extends Omit<Args, 'idType' | 'logger' | 'migrationDir' | 'pool'>,
      DrizzleAdapter {
    beginTransaction: (options?: MySqlTransactionConfig) => Promise<null | number | string>
    drizzle: Drizzle
    /**
     * An object keyed on each table, with a key value pair where the constraint name is the key, followed by the dot-notation field name
     * Used for returning properly formed errors from unique fields
     */
    fieldConstraints: Record<string, Record<string, string>>
    idType: Args['idType']
    initializing: Promise<void>
    localesSuffix?: string
    logger: DrizzleConfig['logger']
    push: boolean
    rejectInitializing: () => void
    relationshipsSuffix?: string
    resolveInitializing: () => void
    schema: Record<string, GenericRelation | GenericTable>
    tableNameMap: Map<string, string>
    versionsSuffix?: string
  }
}
