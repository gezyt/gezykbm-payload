import type { DrizzleAdapter } from '../types.js'

const isRow = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const getOrder = (row: Record<string, unknown>): number | undefined => {
  if (typeof row._order === 'number') {
    return row._order
  }

  if (typeof row.order === 'number') {
    return row.order
  }
}

/**
 * mysql: nested relational rows are aggregated with JSON_ARRAYAGG, which has no ORDER BY on
 * MySQL and is loaded without one on MariaDB, so array, `_rels`, `_texts` and `_numbers` rows
 * are sorted by their `_order`/`order` column before the read transform runs.
 *
 * Only keys that are drizzle relations of `tableName` are touched, never JSON column values.
 * The sort is stable, so rows of different paths or locales keep their relative order.
 */
export const sortNestedRows = ({
  adapter,
  data,
  tableName,
}: {
  adapter: DrizzleAdapter
  data: Record<string, unknown>
  tableName: string
}): void => {
  const relations = adapter.rawRelations?.[tableName]

  if (!relations) {
    return
  }

  for (const [key, relation] of Object.entries(relations)) {
    const value = data[key]

    if (relation.type !== 'many' || !Array.isArray(value) || value.length === 0) {
      continue
    }

    if (value.length > 1 && isRow(value[0]) && getOrder(value[0]) !== undefined) {
      value.sort((a, b) => (getOrder(a) ?? 0) - (getOrder(b) ?? 0))
    }

    for (const row of value) {
      if (isRow(row)) {
        sortNestedRows({ adapter, data: row, tableName: relation.to })
      }
    }
  }
}
