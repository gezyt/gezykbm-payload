# Changelog

## 0.1.0

First release.

- `mysqlAdapter()` for Payload 3.90.x on MySQL 8.0.19+ and MariaDB 10.6+, with the server
  flavour detected on connect.
- Collections, globals, versions and drafts, localization, uploads, the jobs queue, join fields
  (including polymorphic joins), relationships, arrays, blocks, hasMany fields and JSON queries.
- Development schema push and the `migrate:*` commands, plus `generate:db-schema`.
- Unique constraint violations become Payload `ValidationError`s.
- Shared drizzle code vendored from `@payloadcms/drizzle` 3.90.2 (see `VENDORED.md`).
