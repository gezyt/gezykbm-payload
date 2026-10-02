# payload-db-mysql

[![npm](https://img.shields.io/npm/v/payload-db-mysql)](https://www.npmjs.com/package/payload-db-mysql)
[![CI](https://github.com/Mrseams/payload-db-mysql/actions/workflows/ci.yml/badge.svg)](https://github.com/Mrseams/payload-db-mysql/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/payload-db-mysql)](./LICENSE.md)

MySQL and MariaDB database adapter for [Payload CMS](https://payloadcms.com) 3.x, built on
Drizzle ORM like Payload's official Postgres and SQLite adapters.

Community package, not affiliated with or supported by Payload CMS, Inc.

## Requirements

| | Version |
|---|---|
| Payload | 3.90.x (the shared drizzle code is vendored from 3.90.2, see `VENDORED.md`) |
| MySQL | 8.0.19+ (tested on 8.4) |
| MariaDB | 10.6+ (tested on 11.4) |
| Node.js | 18.20.2+ or 20.9.0+ |

The database should use `utf8mb4` with a case-insensitive collation such as
`utf8mb4_unicode_ci` or MySQL's default `utf8mb4_0900_ai_ci`. Payload's `like` and `contains`
operators rely on it.

## Install

```bash
pnpm add payload-db-mysql
```

```ts
// payload.config.ts
import { buildConfig } from 'payload'
import { mysqlAdapter } from 'payload-db-mysql'

export default buildConfig({
  db: mysqlAdapter({
    pool: { uri: process.env.DATABASE_URL }, // mysql://user:pass@host:3306/dbname
  }),
  // ...
})
```

The type declarations share types with Payload's Postgres and SQLite drizzle code, which refers
to the `pg` and `@libsql/client` packages. Keep `skipLibCheck: true` in your `tsconfig.json`
(the default in Payload and Next.js projects).

`pool` takes any [mysql2 pool option](https://sidorares.github.io/node-mysql2/docs#using-connection-pools)
(`host`, `user`, `password`, `database`, `connectionLimit`, `ssl`, ...).

## Options

| Option | Default | Description |
|---|---|---|
| `pool` | required | mysql2 pool options |
| `idType` | `'serial'` | `'serial'` (INT AUTO_INCREMENT), `'uuid'` or `'uuidv7'` |
| `push` | `true` | Push schema changes in development. Never runs in production or while migrating. |
| `migrationDir` | `src/migrations` | Where `payload migrate:create` writes migrations |
| `prodMigrations` | | Migrations to run on startup in production |
| `flavor` | detected | `'mysql'` or `'mariadb'`. Read from `SELECT VERSION()` unless set. |
| `indexedVarcharLength` | `255` | Length of VARCHAR columns that are indexed, unique, a primary or a foreign key (max 768) |
| `transactionOptions` | | drizzle MySQL transaction config, or `false` to disable transactions |
| `blocksAsJSON` | `false` | Store blocks as JSON on the parent row |
| `allowIDOnCreate` | `false` | Accept an `id` in `create` data |
| `beforeSchemaInit` / `afterSchemaInit` | `[]` | Hooks to change the drizzle schema |
| `localesSuffix`, `relationshipsSuffix`, `versionsSuffix` | `_locales`, `_rels`, `_v` | Table name suffixes |
| `generateSchemaOutputFile` | | Output for `payload generate:db-schema` |
| `logger` | | drizzle logger |

## Migrations

The usual Payload commands work:

```bash
pnpm payload migrate:create
pnpm payload migrate
pnpm payload migrate:down
pnpm payload migrate:fresh
```

Migration files import from this package:

```ts
import { type MigrateUpArgs, sql } from 'payload-db-mysql'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`UPDATE posts SET views = 0 WHERE views IS NULL`)
}
```

MySQL commits DDL statements implicitly, so a failing schema migration can't be fully rolled
back. Keep schema changes and data changes in separate migrations.

## How it maps Payload fields

| Payload | Column |
|---|---|
| text, textarea, email, code | `LONGTEXT`, or `VARCHAR(indexedVarcharLength)` when indexed/unique |
| number | `DOUBLE` |
| checkbox | `BOOLEAN` (`TINYINT(1)`) |
| date, createdAt, updatedAt | `DATETIME(3)`, stored in UTC |
| select, radio | `ENUM(...)` |
| json, richText, point | `JSON` (MariaDB: `LONGTEXT` with a `json_valid` check) |
| relationship, upload | `INT` or `VARCHAR` foreign key |
| IDs | `INT AUTO_INCREMENT`, or `VARCHAR(36)` for UUIDs |

Index and foreign key names longer than MySQL's 64 character limit are shortened with a hash.

## Differences from the Postgres adapter

- **Raw SQL quoting**: every connection runs with `ANSI_QUOTES` and the UTC time zone. In your
  own raw SQL, `"name"` is an identifier, so use single quotes for strings.
- **No `RETURNING`**: inserts and updates read rows back with a second query in the same
  transaction. Rows inserted into AUTO_INCREMENT tables whose IDs Payload needs (arrays and
  blocks in version tables) are inserted one at a time.
- **Points**: stored as GeoJSON in a JSON column, like the SQLite adapter. The `near`,
  `within` and `intersects` operators aren't supported.
- **JSON queries**: `equals`, `not_equals`, `in`, `not_in`, `like`, `contains`, `not_like` and
  `exists` work on JSON and rich text paths. `like` and `contains` on JSON values are
  case-sensitive (JSON strings use a binary collation). Comparison operators aren't supported
  inside JSON.
- **MariaDB** has no LATERAL joins, so nested data is loaded with correlated subqueries
  (drizzle's `planetscale` mode) and join fields use `JSON_ARRAYAGG(... ORDER BY ... LIMIT ...)`.
- **Schema push** uses drizzle-kit. drizzle-kit 0.31's MySQL push API doesn't return its DDL,
  so this package loads a patched copy of it (see `src/drizzle/mysql/loadMySQLPush.ts`). If a
  different drizzle-kit version is installed and the patch doesn't apply, the adapter throws
  and tells you to use `push: false` with migrations.

## Development

```bash
pnpm install
pnpm db:up          # MySQL 8.4 on :3307 and MariaDB 11.4 on :3308 (Docker)
pnpm test           # runs every test against both servers
pnpm test:mysql
pnpm test:mariadb
pnpm build
pnpm db:down
```

Set `MYSQL_URL` / `MARIADB_URL` to test against other servers.

## Releasing

1. Update `version` in `package.json` and add an entry to `CHANGELOG.md`.
2. Commit, then tag and push: `git tag v0.1.0 && git push origin main v0.1.0`.
3. The `Release` workflow tests against both servers and publishes to npm with provenance.
   It needs an npm automation token in the repository secret `NPM_TOKEN`.

## License

MIT. Part of the code is derived from Payload's `@payloadcms/drizzle` package (also MIT),
see [VENDORED.md](./VENDORED.md).
