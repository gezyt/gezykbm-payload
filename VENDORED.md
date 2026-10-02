# Vendored code

`src/drizzle/` is a copy of `packages/drizzle/src` from the Payload monorepo (MIT licensed, see
`LICENSE.md`):

- Upstream: https://github.com/payloadcms/payload/tree/v3.90.2/packages/drizzle
- Tag `v3.90.2`, commit `6254c3bf561a205223849a6497d7dae824d4e81b`

`@payloadcms/drizzle` only knows the `postgres` and `sqlite` dialects, and several of its
"generic" operations call Postgres/SQLite-only SQL directly (`UPDATE ... RETURNING`,
`ON CONFLICT`, `json_agg`, dialect-specific table aliases). It can't be used as a dependency for
MySQL, so it is vendored with a third dialect added.

## What changed

Removed: the `postgres/` and `sqlite/` runtime code and their `exports/*` entry points (only their
`types.ts` files stay, because shared types import them), Postgres predefined migrations,
`*.spec.ts` files.

Added:

- `mysql/`: the MySQL/MariaDB dialect (schema builder, insert/update emulation without
  RETURNING, JSON queries, execute, drop database, drizzle-kit integration, MariaDB query patch)
- `exports/mysql.ts`
- `utilities/sortNestedRows.ts`

Patched shared files. Every change is marked with a `// mysql:` comment:

| File | Change |
|---|---|
| `updateOne.ts`, `upsertRow/index.ts` | `adapter.updateReturning()` instead of `.update().returning()` |
| `upsertRow/index.ts`, `upsertRow/insertArrays.ts` | `ignoreResult: true` on inserts whose rows are never read |
| `upsertRow/handleUpsertError.ts` | `ER_DUP_ENTRY` becomes a `ValidationError` |
| `utilities/json.ts` | `json_arrayagg` / `json_object` |
| `utilities/migrationTableExists.ts` | `information_schema` lookup |
| `queries/getTableAlias.ts` | `drizzle-orm/mysql-core` alias |
| `queries/parseParams.ts` | JSON path queries go through `createJSONQuery` (like Postgres) |
| `find/traverseFields.ts`, `find/buildPolymorphicJoinQuery.ts` | MariaDB: join fields aggregate with `JSON_ARRAYAGG(... ORDER BY ... LIMIT ...)` because MariaDB can't reference the outer row inside a derived table. Points are skipped like SQLite. |
| `find/buildPolymorphicJoinWhere.ts` | `json_arrayagg` for hasMany selects |
| `transform/read/index.ts` | nested rows are re-sorted by `_order`/`order` |
| `transform/write/traverseFields.ts` | points are stored as GeoJSON like SQLite |
| `createVersion.ts` | `updatedAt` is bound through its column encoder |
| `types.ts` | `Insert` takes `ignoreResult` |

Unmarked, type-only or cosmetic: `as unknown as DrizzleAdapter` casts in `migrate.ts` and
`utilities/blocksToJsonMigrator.ts`, the optional `prettier` import typed as `any`, and the
migration template importing `MigrateUpArgs`/`MigrateDownArgs` with `type`.

## Updating to a newer Payload version

1. Copy the new `packages/drizzle/src` over `src/drizzle/` without deleting `mysql/`,
   `exports/mysql.ts` and `utilities/sortNestedRows.ts`.
2. Re-apply the changes above. `grep -rn "// mysql" src/drizzle` in the old copy lists them.
3. Check upstream for new `adapter.name === 'postgres' | 'sqlite'` branches and new
   `.returning()` / `onConflictDoUpdate` calls; each needs a MySQL path.
4. `pnpm typecheck`, `pnpm db:up`, `pnpm test`.

`src/drizzle/mysql/loadMySQLPush.ts` patches drizzle-kit's `pushMySQLSchema` at load time and
throws if its source no longer matches. Check it when upgrading drizzle-kit.
