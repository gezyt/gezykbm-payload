import { createHash } from 'crypto'

/** MySQL and MariaDB reject identifiers longer than 64 characters (they don't truncate). */
export const MYSQL_MAX_IDENTIFIER_LENGTH = 64

/**
 * Returns `name` unchanged when it fits, otherwise a truncated version with a short stable hash
 * so that two long names sharing a prefix don't collide.
 */
export const shortenIdentifier = (name: string): string => {
  if (name.length <= MYSQL_MAX_IDENTIFIER_LENGTH) {
    return name
  }

  const hash = createHash('sha1').update(name).digest('hex').slice(0, 8)
  return `${name.slice(0, MYSQL_MAX_IDENTIFIER_LENGTH - hash.length - 1)}_${hash}`
}
