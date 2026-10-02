import type { DeleteWhere } from '../types.js'
import type { MySQLDB } from './types.js'

export const deleteWhere: DeleteWhere = async function ({ db, tableName, where }) {
  const table = this.tables[tableName]
  await (db as unknown as MySQLDB).delete(table).where(where)
}
