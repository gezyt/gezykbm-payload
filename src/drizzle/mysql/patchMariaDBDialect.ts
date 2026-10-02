import { is, Many, One } from 'drizzle-orm'

/**
 * MariaDB has no LATERAL joins, so drizzle has to run in `planetscale` mode, which loads nested
 * relations with correlated subqueries. When a nested relation has `orderBy`/`limit`, drizzle
 * wraps it in a derived table that references the outer row, and MariaDB can't resolve outer
 * references inside derived tables ("Unknown column ... in 'where clause'").
 *
 * Payload only orders nested rows by `_order`/`order` and the read transform re-sorts them
 * (see `utilities/sortNestedRows.ts`), so dropping `orderBy` here is safe. `limit: 1` on
 * one-to-one relations is dropped too: they point at a primary key.
 */
export const patchMariaDBDialect = (db: unknown): void => {
  const dialect = (db as { dialect?: Record<string, any> }).dialect

  if (!dialect || typeof dialect.buildRelationalQueryWithoutLateralSubqueries !== 'function') {
    throw new Error('[payload-db-mysql] Unexpected drizzle-orm internals, cannot enable MariaDB mode')
  }

  if (dialect.__payloadMariaDBPatched) {
    return
  }

  const original = dialect.buildRelationalQueryWithoutLateralSubqueries.bind(dialect)

  dialect.buildRelationalQueryWithoutLateralSubqueries = (args: Record<string, any>) => {
    const { nestedQueryRelation, queryConfig } = args

    if (nestedQueryRelation && queryConfig && typeof queryConfig === 'object') {
      if (is(nestedQueryRelation, Many) && queryConfig.limit === undefined && !queryConfig.offset) {
        const { orderBy: _orderBy, ...rest } = queryConfig
        return original({ ...args, queryConfig: rest })
      }

      if (is(nestedQueryRelation, One) && !queryConfig.orderBy && !queryConfig.offset) {
        const { limit: _limit, ...rest } = queryConfig
        return original({ ...args, queryConfig: rest })
      }
    }

    return original(args)
  }

  dialect.__payloadMariaDBPatched = true
}
