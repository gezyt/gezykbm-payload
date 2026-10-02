import { existsSync, readFileSync } from 'fs'
import Module, { createRequire } from 'module'
import path from 'path'

const require = createRequire(import.meta.url)

type PushMySQLSchema = (
  imports: Record<string, unknown>,
  drizzle: unknown,
  databaseName: string,
) => Promise<{
  apply: () => Promise<void>
  hasDataLoss: boolean
  statementsToExecute: string[]
  warnings: string[]
}>

let cached: PushMySQLSchema | undefined

/**
 * Finds drizzle-kit's api.js on disk. The module id is built at runtime because bundlers
 * (Turbopack, webpack) rewrite a literal `require.resolve('drizzle-kit/api')` into a virtual id.
 */
const resolveDrizzleKitAPI = (): string => {
  const id = ['drizzle-kit', 'api'].join('/')
  const resolvers = [
    () => require.resolve(id),
    () => createRequire(path.join(process.cwd(), 'noop.js')).resolve(id),
  ]

  for (const resolve of resolvers) {
    try {
      const resolved = resolve()
      if (path.isAbsolute(resolved) && existsSync(resolved)) {
        return resolved
      }
    } catch {
      // try the next resolver
    }
  }

  throw unsupported('drizzle-kit/api could not be found on disk')
}

/**
 * drizzle-kit's `pushMySQLSchema` API computes the schema diff but only returns the TRUNCATE
 * statements from its data-loss checks, never the DDL itself (its CLI converts the diff
 * separately). So `apply()` does nothing for a new table or column.
 *
 * This loads a private copy of `drizzle-kit/api` with that function patched to also run the
 * diff's SQL. The patch is anchored on exact source text; if a drizzle-kit upgrade changes it,
 * we fail loudly instead of silently pushing nothing.
 */
export const loadMySQLPush = (): PushMySQLSchema => {
  if (cached) {
    return cached
  }

  const kitPath = resolveDrizzleKitAPI()
  const source = readFileSync(kitPath, 'utf8')

  const start = source.indexOf('var pushMySQLSchema = async')
  const end = source.indexOf('\nvar ', start + 1)

  if (start === -1 || end === -1) {
    throw unsupported('pushMySQLSchema not found')
  }

  let fn = source.slice(start, end)

  const signatureAnchor = /^var pushMySQLSchema = async \(imports, drizzleInstance, databaseName\) => \{/
  const introspectAnchor =
    /(const \{ schema: prev \} = await mysqlPushIntrospect2\(db2, databaseName, \[\]\);)/
  const queryAnchor =
    /const res = await drizzleInstance\.execute\(sql3\.raw\(query\)\);\s*return res\[0\];/
  const diffAnchor = /const \{ statements \} = await applyMysqlSnapshotsDiff2\(/
  const suggestionsAnchor =
    /(const \{ shouldAskForApprove, statementsToExecute, infoToPrint \} = await logSuggestionsAndReturn4\([^)]*\);)/

  if (
    !signatureAnchor.test(fn) ||
    !introspectAnchor.test(fn) ||
    !queryAnchor.test(fn) ||
    !diffAnchor.test(fn) ||
    !suggestionsAnchor.test(fn)
  ) {
    throw unsupported('unexpected pushMySQLSchema source')
  }

  fn = fn
    .replace(
      signatureAnchor,
      'var pushMySQLSchema = async (imports, drizzleInstance, databaseName, hooks) => {',
    )
    .replace(
      queryAnchor,
      'const res = await drizzleInstance.execute(sql3.raw(query));\n      return hooks.normalizeRows(res[0]);',
    )
    .replace(introspectAnchor, '$1\n  hooks.normalizeIntrospected(prev, cur);')
    .replace(diffAnchor, 'const { statements, sqlStatements } = await applyMysqlSnapshotsDiff2(')
    .replace(suggestionsAnchor, '$1\n  statementsToExecute.push(...sqlStatements);')

  const patched = `${source.slice(0, start)}${fn}${source.slice(end)}`

  const mod = new Module(kitPath) as Module & {
    _compile: (code: string, filename: string) => void
    paths: string[]
  }
  mod.filename = kitPath
  mod.paths = (Module as unknown as { _nodeModulePaths: (dir: string) => string[] })._nodeModulePaths(
    path.dirname(kitPath),
  )
  mod._compile(patched, kitPath)

  const pushMySQLSchema = (mod.exports as { pushMySQLSchema: PatchedPush }).pushMySQLSchema

  cached = (imports, drizzle, databaseName) =>
    pushMySQLSchema(imports, drizzle, databaseName, {
      normalizeIntrospected: normalizeIntrospectedSnapshot,
      normalizeRows,
    })

  return cached
}

type PatchedPush = (
  ...args: [
    ...Parameters<PushMySQLSchema>,
    {
      normalizeIntrospected: typeof normalizeIntrospectedSnapshot
      normalizeRows: typeof normalizeRows
    },
  ]
) => ReturnType<PushMySQLSchema>

/**
 * MySQL reports information_schema column names in upper case whatever the query says, MariaDB
 * keeps the case of the query. drizzle-kit reads them in upper case, so both spellings are set.
 */
export const normalizeRows = (rows: unknown): unknown => {
  if (!Array.isArray(rows)) {
    return rows
  }

  return rows.map((row) => {
    if (typeof row !== 'object' || row === null) {
      return row
    }

    const normalized: Record<string, unknown> = { ...row }
    for (const [key, value] of Object.entries(row)) {
      const upper = key.toUpperCase()
      if (!(upper in normalized)) {
        normalized[upper] = value
      }
    }
    return normalized
  })
}

type SnapshotColumn = { default?: unknown; type: string }
type Snapshot = {
  tables: Record<
    string,
    {
      checkConstraint?: Record<string, { name: string; value: string }>
      columns: Record<string, SnapshotColumn>
    }
  >
}

const canonicalType = (type: string) =>
  type
    .toLowerCase()
    .replace(/^tinyint\(1\)$/, 'boolean')
    // MariaDB keeps integer display widths (int(11)), MySQL 8 dropped them
    .replace(/^(tinyint|smallint|mediumint|int|bigint)\(\d+\)/, '$1')

const canonicalDefault = (value: unknown): string | undefined => {
  if (value === undefined || value === null) {
    return undefined
  }

  let text = String(value).trim()
  let previous: string

  // Strip any mix of wrapping parentheses and quotes: ('x'), '''x''', (now(3))
  do {
    previous = text
    if (text.startsWith('(') && text.endsWith(')')) {
      text = text.slice(1, -1).trim()
    }
    if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) {
      text = text.slice(1, -1).replace(/''/g, "'")
    }
    text = text.replace(/^_utf8mb4\\*'(.*)\\*'$/, '$1')
  } while (text !== previous)

  text = text.toLowerCase()

  if (text === 'null') {
    return undefined
  }

  return text
    .replace(/^now\(/, 'current_timestamp(')
    .replace(/^false$/, '0')
    .replace(/^true$/, '1')
}

/**
 * drizzle-kit's MySQL introspection reads some equivalent column definitions back differently
 * from how it serializes the schema: `boolean` comes back as `tinyint(1)`, CURRENT_TIMESTAMP(3)
 * as `now(3)`, and MariaDB reports JSON as LONGTEXT, quotes literal defaults and reports `NULL`
 * for columns without one. Without this, every dev push would ALTER those columns again.
 *
 * Only values that are equivalent are rewritten to the schema's form; real differences are kept.
 */
export const normalizeIntrospectedSnapshot = (introspected: Snapshot, schema: Snapshot): void => {
  for (const [tableName, table] of Object.entries(introspected.tables ?? {})) {
    const schemaTable = schema.tables?.[tableName]

    if (!schemaTable) {
      continue
    }

    // MariaDB backs every JSON column with a hidden CHECK (json_valid(col)) constraint. The
    // identifier is double quoted because the session runs with ANSI_QUOTES.
    for (const [name, check] of Object.entries(table.checkConstraint ?? {})) {
      if (
        /^json_valid\([`"]?\w+[`"]?\)$/i.test(String(check.value).trim()) &&
        !schemaTable.checkConstraint?.[name]
      ) {
        delete table.checkConstraint[name]
      }
    }

    for (const [columnName, column] of Object.entries(table.columns ?? {})) {
      const schemaColumn = schemaTable.columns?.[columnName]

      if (!schemaColumn) {
        continue
      }

      const introspectedType = canonicalType(column.type)
      const schemaType = canonicalType(schemaColumn.type)

      if (
        introspectedType === schemaType ||
        (introspectedType === 'longtext' && schemaType === 'json')
      ) {
        column.type = schemaColumn.type
      }

      if (canonicalDefault(column.default) === canonicalDefault(schemaColumn.default)) {
        if (schemaColumn.default === undefined) {
          delete column.default
        } else {
          column.default = schemaColumn.default
        }
      }
    }
  }
}

const unsupported = (reason: string) =>
  new Error(
    `[payload-db-mysql] Can't enable schema push with this drizzle-kit version (${reason}). ` +
      'Set `push: false` and use migrations, or install the drizzle-kit version this package pins.',
  )
