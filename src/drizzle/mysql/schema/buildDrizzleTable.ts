import type { ForeignKeyBuilder, IndexBuilder } from 'drizzle-orm/mysql-core'

import { sql } from 'drizzle-orm'
import {
  boolean,
  double,
  foreignKey,
  index,
  int,
  longtext,
  mysqlEnum,
  mysqlTable,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/mysql-core'
import { v4 as uuidv4, v7 as uuidv7 } from 'uuid'

import type { BuildDrizzleTable, RawColumn, RawForeignKey, RawTable } from '../../types.js'
import type { MySQLAdapterInternals } from '../types.js'

import { datetime, json } from '../columns.js'
import { shortenIdentifier } from './identifiers.js'

/** Escapes a value for use inside a single quoted SQL string literal. */
export const quoteSQLString = (value: string): string =>
  `'${value.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`

/**
 * InnoDB can't put a plain index, primary key or foreign key on TEXT columns, so every string
 * column that takes part in one becomes VARCHAR.
 */
export const getKeyedColumns = (rawTable: RawTable): Set<string> => {
  const keyed = new Set<string>()

  for (const [key, column] of Object.entries(rawTable.columns)) {
    if (column.primaryKey || column.reference) {
      keyed.add(key)
    }
  }

  for (const rawIndex of Object.values(rawTable.indexes ?? {})) {
    for (const on of Array.isArray(rawIndex.on) ? rawIndex.on : [rawIndex.on]) {
      keyed.add(on)
    }
  }

  for (const rawForeignKey of Object.values(rawTable.foreignKeys ?? {})) {
    rawForeignKey.columns.forEach((col) => keyed.add(col))
  }

  return keyed
}

/** Column references become explicit, named foreign keys so their names stay under 64 chars. */
export const getForeignKeys = (rawTable: RawTable): Record<string, RawForeignKey> => {
  const foreignKeys: Record<string, RawForeignKey> = { ...(rawTable.foreignKeys ?? {}) }

  for (const [key, column] of Object.entries(rawTable.columns)) {
    if (column.reference) {
      foreignKeys[`${key}_ref_fk`] = {
        name: `${rawTable.name}_${column.name}_${column.reference.table}_${column.reference.name}_fk`,
        columns: [key],
        foreignColumns: [{ name: column.reference.name, table: column.reference.table }],
        onDelete: column.reference.onDelete,
      }
    }
  }

  return foreignKeys
}

const unsupported = (column: RawColumn): never => {
  throw new Error(
    `[payload-db-mysql] Column type "${column.type}" (column "${column.name}") is not supported by MySQL/MariaDB.`,
  )
}

export const buildDrizzleTable: BuildDrizzleTable = ({ adapter, locales, rawTable }) => {
  const { indexedVarcharLength } = adapter as unknown as MySQLAdapterInternals
  const keyedColumns = getKeyedColumns(rawTable)
  const columns: Record<string, any> = {}

  for (const [key, column] of Object.entries(rawTable.columns)) {
    const isKeyed = keyedColumns.has(key)
    let onlyExpressionDefaults = false

    switch (column.type) {
      case 'boolean': {
        columns[key] = boolean(column.name)
        break
      }

      case 'enum': {
        const options = 'locale' in column ? locales : column.options
        columns[key] = mysqlEnum(column.name, options as [string, ...string[]])
        break
      }

      case 'geometry':
      case 'jsonb': {
        // Points are stored as GeoJSON, the same way db-sqlite does it
        columns[key] = json(column.name)
        onlyExpressionDefaults = true
        break
      }

      case 'integer': {
        columns[key] = int(column.name)
        break
      }

      case 'numeric': {
        columns[key] = double(column.name)
        break
      }

      case 'serial': {
        columns[key] = int(column.name).autoincrement()
        break
      }

      case 'text':
      case 'varchar': {
        if (isKeyed) {
          columns[key] = varchar(column.name, { length: indexedVarcharLength })
        } else {
          columns[key] = longtext(column.name)
          onlyExpressionDefaults = true
        }
        break
      }

      case 'timestamp': {
        const precision = column.precision ?? 3
        let builder = datetime(column.name, { precision })

        if (column.defaultNow) {
          builder = builder.default(sql.raw(`(CURRENT_TIMESTAMP(${precision}))`))
        }

        columns[key] = builder
        break
      }

      case 'uuid': {
        let builder = varchar(column.name, { length: 36 })

        if (column.defaultRandom) {
          builder = builder.$defaultFn(() => uuidv4())
        }

        if (column.defaultV7) {
          builder = builder.$defaultFn(() => uuidv7())
        }

        columns[key] = builder
        break
      }

      default:
        unsupported(column)
    }

    if (column.primaryKey) {
      columns[key].primaryKey()
    }

    if (column.notNull) {
      columns[key].notNull()
    }

    if (typeof column.default !== 'undefined') {
      let sanitizedDefault = column.default

      if (column.type === 'geometry' && Array.isArray(column.default)) {
        sanitizedDefault = {
          type: 'Point',
          coordinates: [column.default[0], column.default[1]],
        }
      }

      if (onlyExpressionDefaults) {
        // TEXT and JSON columns only accept expression defaults: DEFAULT ('...')
        const literal =
          column.type === 'jsonb' || column.type === 'geometry'
            ? JSON.stringify(sanitizedDefault)
            : String(sanitizedDefault)

        columns[key].default(sql.raw(`(${quoteSQLString(literal)})`))
      } else {
        columns[key].default(sanitizedDefault)
      }
    }
  }

  const foreignKeys = getForeignKeys(rawTable)

  const extraConfig = (cols: any) => {
    const config: Record<string, ForeignKeyBuilder | IndexBuilder> = {}

    if (rawTable.indexes) {
      for (const [key, rawIndex] of Object.entries(rawTable.indexes)) {
        const fn: any = rawIndex.unique ? uniqueIndex : index
        const name = shortenIdentifier(rawIndex.name)

        if (Array.isArray(rawIndex.on)) {
          if (rawIndex.on.length) {
            config[key] = fn(name).on(...rawIndex.on.map((colName) => cols[colName]))
          }
        } else {
          config[key] = fn(name).on(cols[rawIndex.on])
        }
      }
    }

    for (const [key, rawForeignKey] of Object.entries(foreignKeys)) {
      let builder = foreignKey({
        name: shortenIdentifier(rawForeignKey.name),
        columns: rawForeignKey.columns.map((colName) => cols[colName]) as any,
        foreignColumns: rawForeignKey.foreignColumns.map(
          (column) => adapter.tables[column.table][column.name],
        ),
      })

      if (rawForeignKey.onDelete) {
        builder = builder.onDelete(rawForeignKey.onDelete)
      }

      if (rawForeignKey.onUpdate) {
        builder = builder.onUpdate(rawForeignKey.onUpdate)
      }

      config[key] = builder
    }

    return config
  }

  adapter.tables[rawTable.name] = mysqlTable(rawTable.name, columns as any, extraConfig as any)
}
