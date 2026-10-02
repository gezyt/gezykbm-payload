import { APIError } from 'payload'

import type { CreateJSONQueryArgs } from '../types.js'

import { SAFE_STRING_REGEX } from '../utilities/escapeSQLValue.js'
import { getNameFromDrizzleTable } from '../utilities/getNameFromDrizzleTable.js'
import { parseJSONPathSegment } from '../utilities/parseJSONPathSegment.js'

/**
 * Builds a MySQL/MariaDB JSON path from Payload path segments (the first one is the column).
 *
 * Keys after the first are joined with `**` so arrays in between are walked as well. This is the
 * same lax matching Postgres gets from `jsonb_path_exists` with `[*]` on every segment.
 */
export const buildJSONPath = (pathSegments: string[]): string => {
  const segments = pathSegments.slice(1)
  let path = '$'

  segments.forEach((segment, i) => {
    const parsed = parseJSONPathSegment(segment)

    if (parsed.type === 'arrayIndex') {
      path = `${path}[${parsed.value}]`
    } else {
      path = `${path}${i === 0 ? '' : '**'}."${parsed.value}"`
    }
  })

  return path
}

const toStringLiteral = (value: string) => {
  if (!SAFE_STRING_REGEX.test(value)) {
    throw new APIError(`${value} is not allowed as a JSON query value`, 400)
  }

  return `'${value.replace(/\\/g, '\\\\')}'`
}

/** JSON document literal for JSON_CONTAINS, e.g. `'5'`, `'true'`, `JSON_QUOTE('text')` */
const toJSONCandidate = (value: unknown): string => {
  if (value === null) {
    return `'null'`
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return `'${value}'`
  }

  if (typeof value !== 'string') {
    throw new Error('Invalid value type')
  }

  return `JSON_QUOTE(${toStringLiteral(value)})`
}

const escapeLike = (value: string) => value.replace(/[%_]/g, (char) => `\\${char}`)

export const createJSONQuery = ({
  column,
  operator,
  pathSegments,
  value,
}: CreateJSONQueryArgs): string => {
  // Qualify the column: drizzle's lateral joins alias their JSON results as `data` too
  const columnName =
    typeof column === 'object' && column !== null
      ? column.table
        ? `"${getNameFromDrizzleTable(column.table)}"."${column.name}"`
        : `"${column.name}"`
      : column

  if (['in', 'not_in'].includes(operator) && Array.isArray(value)) {
    if (value.length === 0) {
      return operator === 'in' ? 'false' : 'true'
    }

    const joined = value
      .map((item) =>
        createJSONQuery({
          column,
          operator: operator === 'in' ? 'equals' : 'not_equals',
          pathSegments,
          value: item,
        }),
      )
      .join(operator === 'in' ? ' OR ' : ' AND ')

    return `(${joined})`
  }

  const path = buildJSONPath(pathSegments)

  switch (operator) {
    case 'contains':
    case 'like':
    case 'not_like': {
      if (typeof value !== 'string') {
        return createJSONQuery({
          column,
          operator: operator === 'not_like' ? 'not_equals' : 'equals',
          pathSegments,
          value,
        })
      }

      // Validate the user value, then add the LIKE wildcards
      const pattern = `'%${escapeLike(toStringLiteral(value).slice(1, -1))}%'`
      const search = `JSON_SEARCH(${columnName}, 'one', ${pattern}, NULL, '${path}')`

      return operator === 'not_like' ? `${search} IS NULL` : `${search} IS NOT NULL`
    }

    case 'equals':
    case 'not_equals': {
      const contains = `COALESCE(JSON_CONTAINS(JSON_EXTRACT(${columnName}, '${path}'), ${toJSONCandidate(value)}), 0)`
      return operator === 'equals' ? `${contains} = 1` : `${contains} = 0`
    }

    case 'exists': {
      const exists = `COALESCE(JSON_CONTAINS_PATH(${columnName}, 'one', '${path}'), 0)`
      return value === false ? `${exists} = 0` : `${exists} = 1`
    }

    default:
      throw new APIError(`The ${operator} operator is not supported for JSON queries on MySQL`, 400)
  }
}
