import { customType } from 'drizzle-orm/mysql-core'

const pad = (n: number, length = 2) => String(n).padStart(length, '0')

/**
 * Converts anything Payload hands us (ISO string, Date, epoch) into a MySQL/MariaDB
 * `DATETIME(3)` literal in UTC. Neither server accepts the `Z` suffix, and MariaDB rejects
 * any offset at all, so the value is always normalised here.
 */
export const toMySQLDatetime = (value: unknown): unknown => {
  if (value === null || value === undefined) {
    return value
  }

  const date = value instanceof Date ? value : new Date(value as number | string)

  if (Number.isNaN(date.getTime())) {
    // Not a date we understand, let the database decide
    return value
  }

  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ` +
    `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}.` +
    pad(date.getUTCMilliseconds(), 3)
  )
}

/**
 * Converts a `DATETIME` value read from the driver (with `dateStrings: true`) or from inside a
 * JSON document (`2024-01-01 10:00:00.000000`) back to the ISO string Payload expects.
 */
export const fromMySQLDatetime = (value: unknown): unknown => {
  if (value === null || value === undefined) {
    return value
  }

  if (value instanceof Date) {
    return value.toISOString()
  }

  if (typeof value === 'string') {
    const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.exec(
      value,
    )

    if (match) {
      const [, day, time, fraction = '', zone] = match
      const ms = fraction ? fraction.slice(1, 4).padEnd(3, '0') : '000'

      if (!zone || zone === 'Z') {
        return `${day}T${time}.${ms}Z`
      }

      return new Date(`${day}T${time}.${ms}${zone}`).toISOString()
    }

    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? value : date.toISOString()
  }

  return value
}

export const datetime = customType<{
  config: { precision?: number }
  data: string
  driverData: string
}>({
  dataType(config) {
    return `datetime(${config?.precision ?? 3})`
  },
  fromDriver(value) {
    return fromMySQLDatetime(value) as string
  },
  toDriver(value) {
    return toMySQLDatetime(value) as string
  },
})

/**
 * JSON column that behaves the same on MySQL (native JSON) and MariaDB (JSON is an alias for
 * LONGTEXT with a JSON_VALID check).
 *
 * The pool's `typeCast` hands top level JSON columns over as strings on both servers, so a
 * string is normally an encoded document. Values nested in `JSON_ARRAYAGG`/`JSON_OBJECT`
 * results arrive already decoded on MySQL, so a string that isn't valid JSON is kept as is.
 */
export const json = customType<{ data: unknown; driverData: string }>({
  dataType() {
    return 'json'
  },
  fromDriver(value) {
    if (typeof value === 'string') {
      try {
        return JSON.parse(value)
      } catch {
        return value
      }
    }

    return value
  },
  toDriver(value) {
    return JSON.stringify(value)
  },
})
