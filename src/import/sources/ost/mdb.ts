/**
 * The OST tables of an Access database (`.mdb`, Jet 3/4 or ACE), read with `mdb-reader` (OI12).
 * Loaded only with the OST reader; `buffer-global.ts` must be imported before `mdb-reader`.
 */
import './buffer-global'
import MDBReader from 'mdb-reader'
import type { OstTables } from './tables'

export function mdbTables(bytes: Uint8Array): OstTables {
  const reader = new MDBReader(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
  const names = reader.getTableNames()
  const tables = new Map<string, ReturnType<MDBReader['getTable']>>()
  const table = (name: string) => {
    let found = tables.get(name)
    if (!found) {
      found = reader.getTable(name)
      tables.set(name, found)
    }
    return found
  }
  return {
    names: () => names,
    columns: (name) => table(name).getColumnNames(),
    rowCount: (name) => table(name).rowCount,
    rows: (name, columns) => table(name).getData({ columns }),
  }
}
