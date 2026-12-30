/**
 * Detection of On-Screen Takeoff databases: an Access database (`Standard Jet DB` or `Standard ACE
 * DB` at offset 4) whose catalog names OST's `Bids` and `BidConditions` tables is claimed by
 * content; another `.mdb` by its extension. The table names are found in the first pages' bytes
 * (UTF-16 in Jet 4 and ACE, single bytes in Jet 3), so detection never loads the database reader.
 * Access lock files are refused; OST's automatic backups (`<database>1.mdb`, `<database>2.mdb`) and
 * "Backup of …" copies are claimed with a warning in the summary.
 */
import { type Detection, type ImportFile, extensionOf } from '../../contract'

const MAGIC_OFFSET = 4
const MAGICS = ['Standard Jet DB', 'Standard ACE DB'] as const
/** Where the catalog's table names are looked for (the sample's are in the first 75 KB). */
const CATALOG_SCAN_BYTES = 4 * 1024 * 1024
/** OST's tables that make an Access database an OST one. */
const OST_TABLES = ['Bids', 'BidConditions'] as const

const latin1 = new TextDecoder('latin1')

export const isAccessDatabase = (bytes: Uint8Array): boolean => {
  const magic = latin1.decode(bytes.subarray(MAGIC_OFFSET, MAGIC_OFFSET + 15))
  return MAGICS.some((candidate) => candidate === magic)
}

const encode = (name: string, wide: boolean): Uint8Array => {
  const out = new Uint8Array(wide ? name.length * 2 : name.length)
  for (let i = 0; i < name.length; i++) out[wide ? i * 2 : i] = name.charCodeAt(i)
  return out
}

function indexOf(haystack: Uint8Array, needle: Uint8Array): number {
  const first = needle[0]
  outer: for (
    let i = haystack.indexOf(first as number);
    i !== -1;
    i = haystack.indexOf(first as number, i + 1)
  ) {
    if (i + needle.length > haystack.length) return -1
    for (let j = 1; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer
    return i
  }
  return -1
}

/** Whether the database's first pages name OST's tables. */
export function hasOstTables(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, CATALOG_SCAN_BYTES)
  return OST_TABLES.every(
    (name) => indexOf(head, encode(name, true)) !== -1 || indexOf(head, encode(name, false)) !== -1,
  )
}

/** OST's automatic backups and Access's "Backup of" copies, by name. */
export const isBackupName = (name: string): boolean =>
  /^backup of /i.test(name) || /[12]\.mdb$/i.test(name)

const LOCK_EXTENSIONS = new Set(['.ldb', '.laccdb'])

export function detect(files: readonly ImportFile[]): Detection {
  const claims: Detection['claims'] = []
  const refusals: NonNullable<Detection['refusals']> = []
  const backups: string[] = []
  for (const file of files) {
    const extension = extensionOf(file.name)
    if (LOCK_EXTENSIONS.has(extension)) {
      refusals.push({
        file: file.name,
        reason:
          'This is the lock file Access keeps beside an open database, not a takeoff. Import the .mdb file of the same name.',
      })
      continue
    }
    const access = isAccessDatabase(file.bytes)
    if (access && hasOstTables(file.bytes)) claims.push({ file: file.name, confidence: 'content' })
    else if (extension === '.mdb') claims.push({ file: file.name, confidence: 'extension' })
    else continue
    if (isBackupName(file.name)) backups.push(file.name)
  }
  if (!claims.length) return refusals.length ? { claims, refusals } : { claims }
  const count = `${claims.length} On-Screen Takeoff ${claims.length === 1 ? 'database' : 'databases'}`
  const warning = backups.length
    ? `; ${backups.join(', ')} may be ${backups.length === 1 ? 'an automatic backup' : 'automatic backups'}, not the working database`
    : ''
  return { claims, ...(refusals.length ? { refusals } : {}), summary: `${count}${warning}` }
}
