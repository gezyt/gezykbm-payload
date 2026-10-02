import type { ColumnToCodeConverter } from '../types.js'
import type { MySQLAdapterInternals } from './types.js'

import { quoteSQLString } from './schema/buildDrizzleTable.js'

/**
 * Generates drizzle code for `payload generate:db-schema`. Mirrors `schema/buildDrizzleTable.ts`.
 *
 * Indexed string columns can't be detected per column here, so string columns that are primary
 * or reference other tables become VARCHAR and the rest LONGTEXT. Foreign keys and indexes are
 * emitted by the schema generator separately.
 */
export const columnToCodeConverter: ColumnToCodeConverter = ({
  adapter,
  addImport,
  circularEdges,
  column,
  locales,
  tableKey,
}) => {
  const { indexedVarcharLength = 255 } = adapter as unknown as MySQLAdapterInternals
  const corePackage = `${adapter.packageName}/drizzle/mysql-core`

  let columnBuilderFn: string = column.type
  let columnBuilderImport: null | string = corePackage
  const columnBuilderArgsArray: string[] = []
  let defaultStatement: null | string = null
  let enumOptions: null | string = null
  let onlyExpressionDefaults = false

  switch (column.type) {
    case 'boolean':
    case 'integer': {
      columnBuilderFn = column.type === 'integer' ? 'int' : 'boolean'
      break
    }

    case 'enum': {
      let options: string[]
      if ('locale' in column) {
        if (!locales?.length) {
          throw new Error('Locales must be defined for locale columns')
        }
        options = locales
      } else {
        options = column.options
      }

      columnBuilderFn = 'mysqlEnum'
      // mysqlEnum takes the options as its second positional argument
      enumOptions = `[${options.map((o) => `'${o}'`).join(', ')}]`
      break
    }

    case 'geometry':
    case 'jsonb': {
      columnBuilderFn = 'json'
      columnBuilderImport = adapter.packageName
      onlyExpressionDefaults = true
      break
    }

    case 'numeric': {
      columnBuilderFn = 'double'
      break
    }

    case 'serial': {
      columnBuilderFn = 'int'
      defaultStatement = 'autoincrement()'
      break
    }

    case 'text':
    case 'varchar': {
      if (column.primaryKey || column.reference) {
        columnBuilderFn = 'varchar'
        columnBuilderArgsArray.push(`length: ${indexedVarcharLength}`)
      } else {
        columnBuilderFn = 'longtext'
        onlyExpressionDefaults = true
      }
      break
    }

    case 'timestamp': {
      columnBuilderFn = 'datetime'
      columnBuilderImport = adapter.packageName
      columnBuilderArgsArray.push(`precision: ${column.precision ?? 3}`)

      if (column.defaultNow) {
        addImport(`${adapter.packageName}/drizzle`, 'sql')
        defaultStatement = `default(sql\`(CURRENT_TIMESTAMP(${column.precision ?? 3}))\`)`
      }
      break
    }

    case 'uuid': {
      columnBuilderFn = 'varchar'
      columnBuilderArgsArray.push('length: 36')

      if (column.defaultRandom) {
        addImport('crypto', 'randomUUID')
        defaultStatement = `$defaultFn(() => randomUUID())`
      }

      if (column.defaultV7) {
        addImport('uuid', 'v7 as uuidv7')
        defaultStatement = `$defaultFn(() => uuidv7())`
      }

      break
    }

    default: {
      throw new Error(`[payload-db-mysql] Column type "${column.type}" is not supported`)
    }
  }

  addImport(columnBuilderImport, columnBuilderFn)

  let columnBuilderArgs = ''

  if (enumOptions) {
    columnBuilderArgs = `, ${enumOptions}`
  } else if (columnBuilderArgsArray.length) {
    columnBuilderArgs = `, {${columnBuilderArgsArray.join(',')}}`
  }

  let code = `${columnBuilderFn}('${column.name}'${columnBuilderArgs})`

  if (column.notNull) {
    code = `${code}.notNull()`
  }

  if (column.primaryKey) {
    code = `${code}.primaryKey()`
  }

  if (defaultStatement) {
    code = `${code}.${defaultStatement}`
  } else if (typeof column.default !== 'undefined') {
    if (onlyExpressionDefaults) {
      addImport(`${adapter.packageName}/drizzle`, 'sql')
      const literal =
        column.type === 'jsonb' || column.type === 'geometry'
          ? JSON.stringify(column.default)
          : String(column.default)
      code = `${code}.default(sql.raw(${JSON.stringify(`(${quoteSQLString(literal)})`)}))`
    } else {
      const sanitizedDefault =
        typeof column.default === 'string' ? JSON.stringify(column.default) : `${column.default}`
      code = `${code}.default(${sanitizedDefault})`
    }
  }

  if (column.reference) {
    let callback = `()`

    if (
      column.reference.table === tableKey ||
      circularEdges?.has(`${tableKey}:${column.reference.table}`)
    ) {
      addImport(corePackage, 'type AnyMySqlColumn')
      callback = `${callback}: AnyMySqlColumn`
    }

    callback = `${callback} => ${column.reference.table}.${column.reference.name}`

    code = `${code}.references(${callback}, {
      ${column.reference.onDelete ? `onDelete: '${column.reference.onDelete}'` : ''}
  })`
  }

  return code
}
