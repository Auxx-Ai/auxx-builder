/**
 * The streamed zip of a project's full archive: `.auxx` format 11, a project file with its sheet
 * files, written and read one entry at a time so a project of 10k sheets (about 4 GB) never sits in
 * memory and is not bound by the 128 MiB limit of the in-memory `.auxx` (`AUXX.maxFileBytes`). The
 * validated API on top of it is `auxx-archive.ts`; this file is only the zip and the archive's
 * layout:
 *
 *   manifest.json { format, formatVersion: 11, kind: 'project', appVersion, schemaVersion, assets,
 *                              sheets: { sha256, path, bytes }[], missing } project.json the
 *                              project, as `serializeProjectDocument` writes it records.jsonl its
 *                              sheet records, one `SheetRecords` per line (as format 10)
 *                              assets/<sha256>.<ext> the project's Home files (as format 8)
 *                              sheets/<sha256>.pdf every register revision's sheet file, named by
 *                              its SHA-256
 *
 * in that order. The JSON entries are deflated (method 8), the files stored (method 0). Sizes and
 * CRC-32 are in each local header (no data descriptor), so the reader parses local headers one
 * after another without the central directory. fflate 0.8.3 (the repository's zip) cannot write
 * zip64 and its streaming `Zip` writes 32-bit offsets, so the writer is this file's own: zip64
 * extra fields once a size or an offset reaches 0xFFFFFFFF (the threshold is injectable for
 * tests), and the zip64 end of central directory record and locator when an entry is zip64, there
 * are 65535 entries or more, or the directory starts or ends past it. fflate's `unzipSync` reads
 * what it writes (it reads zip64 directories), which is how a format 11 file of in-memory size is
 * read on the web (`readAuxxFile`, sheet files ignored).
 *
 * Node-safe: no relative imports (the desktop main process imports it, `desktop/main/
 * project-archive.ts`, run by Node's type stripping in `pnpm test:desktop`), fflate loaded on first
 * use, SHA-256 through Web Crypto (`crypto.subtle`, in browsers and Node).
 */

/** The `.auxx` format of a project file with its sheet files. */
export const AUXX_ARCHIVE_FORMAT_VERSION = 11
/**
 * The project formats the streamed reader takes: those this build writes for a project, 8 (no
 * records), 10 (records) and 11 (the current versions only).
 */
export const ARCHIVE_READABLE_FORMAT_VERSIONS: readonly number[] = [
  8,
  10,
  AUXX_ARCHIVE_FORMAT_VERSION,
]
/** What every reader says of a file of a newer format (`readAuxxFile` too). */
export const AUXX_NEWER_MESSAGE =
  'This .auxx file was written by a newer version. Update the builder to import it; keep the original file.'

export const ARCHIVE_ENTRY = Object.freeze({
  manifest: 'manifest.json',
  project: 'project.json',
  records: 'records.jsonl',
})
const ASSET_ID = /^[0-9a-f]{64}$/
const ASSET_ENTRY = /^assets\/([0-9a-f]{64})\.([a-z0-9]{1,8})$/
const SHEET_ENTRY = /^sheets\/([0-9a-f]{64})\.pdf$/
const MIME = /^[\w.+-]+\/[\w.+-]+$/
const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
}
/** `assets/<id>.<ext>`, as `auxx-format.ts` names an asset. */
export const archiveAssetPath = (id: string, mime: string): string =>
  `assets/${id}.${EXTENSIONS[mime] ?? 'bin'}`
/** `sheets/<sha256>.pdf`. */
export const archiveSheetPath = (sha256: string): string => `sheets/${sha256}.pdf`

/** A refusal of the archive; `code` as a `PersistenceError`'s, which `auxx-archive.ts` makes of it. */
export class ArchiveError extends Error {
  readonly code: 'invalid' | 'unsupported'
  constructor(code: 'invalid' | 'unsupported', message: string) {
    super(message)
    this.name = 'ArchiveError'
    this.code = code
  }
}
const damaged = (detail?: string) =>
  new ArchiveError('invalid', `The .auxx file is damaged${detail ? `: ${detail}` : ''}.`)

// ── CRC-32 ───────────────────────────────────────────────────────────────────────────────────

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

/** The CRC-32 (ISO-HDLC, zip's) of `bytes`, continuing `crc` (the CRC of the bytes before). */
export function crc32(bytes: Uint8Array, crc = 0): number {
  let c = (crc ^ 0xffffffff) >>> 0
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** The SHA-256 of `bytes` in lowercase hex. */
export async function sha256OfBytes(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as BufferSource)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

const fflate = () => import('fflate')

// ── The writer ───────────────────────────────────────────────────────────────────────────────

/** Where the archive's bytes go, in order; the next chunk waits for the promise. */
export type ArchiveSink = (chunk: Uint8Array) => Promise<void>

export interface ZipWriterOptions {
  /**
   * Sizes and offsets from this value on are written as zip64 (the format's own: 0xFFFFFFFF). A
   * test lowers it to see zip64 output without writing 4 GB.
   */
  zip64Threshold?: number
  /** The entries' modification time; now by default. */
  modified?: Date
}

const ZIP64 = 0xffffffff
const LOCAL = 0x04034b50
const CENTRAL = 0x02014b50
const END = 0x06054b50
const END64 = 0x06064b50
const LOCATOR64 = 0x07064b50
const encoder = new TextEncoder()

class Bytes {
  readonly bytes: Uint8Array
  private readonly view: DataView
  private at = 0
  constructor(length: number) {
    this.bytes = new Uint8Array(length)
    this.view = new DataView(this.bytes.buffer)
  }
  u16(value: number) {
    this.view.setUint16(this.at, value, true)
    this.at += 2
    return this
  }
  u32(value: number) {
    this.view.setUint32(this.at, value >>> 0, true)
    this.at += 4
    return this
  }
  u64(value: number) {
    this.view.setUint32(this.at, value % 0x100000000, true)
    this.view.setUint32(this.at + 4, Math.floor(value / 0x100000000), true)
    this.at += 8
    return this
  }
  raw(value: Uint8Array) {
    this.bytes.set(value, this.at)
    this.at += value.length
    return this
  }
}

interface CentralEntry {
  name: Uint8Array
  method: 0 | 8
  crc: number
  compressed: number
  size: number
  offset: number
}

/** DOS date and time (two-second resolution, local time as zip tools read it). */
function dosTime(date: Date): { time: number; date: number } {
  const year = Math.min(Math.max(date.getFullYear(), 1980), 2107)
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  }
}

/**
 * A zip written to a sink one whole entry at a time: the local header with sizes and CRC, the
 * data, and at `finish` the central directory (zip64 where needed). Only the directory's entries
 * (about 100 bytes each) stay in memory.
 */
export class ZipStreamWriter {
  private offset = 0
  private readonly entries: CentralEntry[] = []
  private readonly names = new Set<string>()
  private readonly threshold: number
  private readonly stamp: { time: number; date: number }
  private finished = false
  private readonly sink: ArchiveSink
  constructor(sink: ArchiveSink, options: ZipWriterOptions = {}) {
    this.sink = sink
    this.threshold = Math.min(options.zip64Threshold ?? ZIP64, ZIP64)
    this.stamp = dosTime(options.modified ?? new Date())
  }

  /** The bytes written so far. */
  get written(): number {
    return this.offset
  }

  private async emit(chunk: Uint8Array): Promise<void> {
    if (!chunk.length) return
    await this.sink(chunk)
    this.offset += chunk.length
  }

  /**
   * Writes one entry: `data` deflated (`deflate`, method 8) or stored (method 0). Names are ASCII
   * and unique.
   */
  async add(name: string, data: Uint8Array, deflate = false): Promise<void> {
    if (this.finished) throw new Error('The zip is finished.')
    if (this.names.has(name) || !/^[\x21-\x7e]+$/.test(name))
      throw new Error(`Not a zip entry name: ${name}`)
    this.names.add(name)
    const body = deflate ? (await fflate()).deflateSync(data, { level: 6 }) : data
    const crc = crc32(data)
    const nameBytes = encoder.encode(name)
    const zip64 = data.length >= this.threshold || body.length >= this.threshold
    const header = new Bytes(30 + nameBytes.length + (zip64 ? 20 : 0))
      .u32(LOCAL)
      .u16(zip64 ? 45 : 20)
      .u16(0)
      .u16(deflate ? 8 : 0)
      .u16(this.stamp.time)
      .u16(this.stamp.date)
      .u32(crc)
      .u32(zip64 ? ZIP64 : body.length)
      .u32(zip64 ? ZIP64 : data.length)
      .u16(nameBytes.length)
      .u16(zip64 ? 20 : 0)
      .raw(nameBytes)
    if (zip64) header.u16(1).u16(16).u64(data.length).u64(body.length)
    const offset = this.offset
    await this.emit(header.bytes)
    await this.emit(body)
    this.entries.push({
      name: nameBytes,
      method: deflate ? 8 : 0,
      crc,
      compressed: body.length,
      size: data.length,
      offset,
    })
  }

  /** Writes the central directory and its end; returns the archive's size. */
  async finish(): Promise<number> {
    if (this.finished) throw new Error('The zip is finished.')
    this.finished = true
    const start = this.offset
    let anyZip64 = false
    for (const entry of this.entries) {
      // fflate reads a zip64 extra field as all three values: they are written together.
      const zip64 =
        entry.size >= this.threshold ||
        entry.compressed >= this.threshold ||
        entry.offset >= this.threshold
      anyZip64 ||= zip64
      const central = new Bytes(46 + entry.name.length + (zip64 ? 28 : 0))
        .u32(CENTRAL)
        .u16(45)
        .u16(zip64 ? 45 : 20)
        .u16(0)
        .u16(entry.method)
        .u16(this.stamp.time)
        .u16(this.stamp.date)
        .u32(entry.crc)
        .u32(zip64 ? ZIP64 : entry.compressed)
        .u32(zip64 ? ZIP64 : entry.size)
        .u16(entry.name.length)
        .u16(zip64 ? 28 : 0)
        .u16(0)
        .u16(0)
        .u16(0)
        .u32(0)
        .u32(zip64 ? ZIP64 : entry.offset)
        .raw(entry.name)
      if (zip64) central.u16(1).u16(24).u64(entry.size).u64(entry.compressed).u64(entry.offset)
      await this.emit(central.bytes)
    }
    const size = this.offset - start
    const count = this.entries.length
    const zip64 =
      anyZip64 || count >= 0xffff || start >= this.threshold || this.offset >= this.threshold
    if (zip64) {
      const end64 = this.offset
      await this.emit(
        new Bytes(56)
          .u32(END64)
          .u64(44)
          .u16(45)
          .u16(45)
          .u32(0)
          .u32(0)
          .u64(count)
          .u64(count)
          .u64(size)
          .u64(start).bytes,
      )
      await this.emit(new Bytes(20).u32(LOCATOR64).u32(0).u64(end64).u32(1).bytes)
    }
    await this.emit(
      new Bytes(22)
        .u32(END)
        .u16(0)
        .u16(0)
        .u16(zip64 ? 0xffff : count)
        .u16(zip64 ? 0xffff : count)
        .u32(zip64 ? ZIP64 : size)
        .u32(zip64 ? ZIP64 : start)
        .u16(0).bytes,
    )
    return this.offset
  }
}

// ── The archive's layout ─────────────────────────────────────────────────────────────────────

/** A Home file travelling in the archive: `id` is the SHA-256 of `bytes`. */
export interface ArchiveAsset {
  id: string
  mime: string
  bytes: Uint8Array
}

/** A sheet file as a platform hands it: a `Blob` (web), bytes (desktop main), or null when absent. */
export type ArchiveSheetFile = Blob | Uint8Array | null

/** What the writer needs, already validated and serialized (`auxx-archive.ts` makes it). */
export interface ProjectArchiveParts {
  /** `project.json`, written as it is. */
  projectJson: string
  /** `records.jsonl`, or null for a project without sheet records. */
  recordsJsonl: string | null
  /** The project's Home files. */
  assets: readonly ArchiveAsset[]
  /** Every register revision's sheet file, in register order (repeats are written once). */
  sha256s: readonly string[]
}

export interface ProjectArchiveSource extends ProjectArchiveParts {
  /** The app writing the file (the manifest's `appVersion`). */
  appVersion: string
  /** One sheet file's bytes, read when its entry is written; null when the storage lacks it. */
  sheetFile(sha256: string): Promise<ArchiveSheetFile>
  /**
   * The size of a sheet file without reading it (the manifest lists sizes before the files),
   * null when absent. Without it a `Blob`'s `size` is taken (bytes are read twice).
   */
  sheetFileSize?(sha256: string): Promise<number | null>
}

/** What a write did. */
export interface ProjectArchiveWritten {
  /** The sheet files written, in order. */
  sheets: string[]
  /** Register sheet files the storage lacked or held with other content than their name. */
  missing: string[]
  /** The archive's size in bytes. */
  bytes: number
}

/** The manifest of a format 11 file. */
export interface ProjectArchiveManifest {
  format: 'auxx'
  formatVersion: typeof AUXX_ARCHIVE_FORMAT_VERSION
  kind: 'project'
  appVersion: string
  schemaVersion: number | null
  assets: { id: string; path: string; mime: string; bytes: number }[]
  sheets: { sha256: string; path: string; bytes: number }[]
  /** Register sheet files the writer did not have. */
  missing: string[]
}

const sizeOf = (file: ArchiveSheetFile) =>
  file === null ? null : file instanceof Uint8Array ? file.length : file.size
const bytesOf = async (file: Blob | Uint8Array) =>
  file instanceof Uint8Array ? file : new Uint8Array(await file.arrayBuffer())

/**
 * Writes a project's full archive (format 11) to `sink`, entry by entry: the manifest (with every
 * sheet file's size, taken first), `project.json`, `records.jsonl`, the Home files, then each sheet
 * file read one at a time. A sheet file the storage lacks, or whose bytes are not its SHA-256, is
 * not written and is in `missing` (the manifest's `missing` names those found absent before the
 * write; a reader reports a listed file with no entry as missing too). The parts are not
 * validated here (`auxx-archive.ts`, `writeProjectArchive`).
 */
export async function writeProjectArchiveParts(
  source: ProjectArchiveSource,
  sink: ArchiveSink,
  options: ZipWriterOptions = {},
): Promise<ProjectArchiveWritten> {
  const sha256s = [...new Set(source.sha256s)]
  for (const sha of sha256s)
    if (!ASSET_ID.test(sha)) throw new ArchiveError('invalid', `Not a sheet file id: ${sha}.`)
  const sizes = new Map<string, number>()
  const missing: string[] = []
  for (const sha of sha256s) {
    const size = source.sheetFileSize
      ? await source.sheetFileSize(sha)
      : sizeOf(await source.sheetFile(sha))
    if (size === null) missing.push(sha)
    else sizes.set(sha, size)
  }
  let schemaVersion: number | null = null
  try {
    const value = JSON.parse(source.projectJson) as { projectSchemaVersion?: unknown }
    if (typeof value?.projectSchemaVersion === 'number') schemaVersion = value.projectSchemaVersion
  } catch {
    /* written as it is */
  }
  const assets = [...new Map(source.assets.map((asset) => [asset.id, asset])).values()]
  const manifest: ProjectArchiveManifest = {
    format: 'auxx',
    formatVersion: AUXX_ARCHIVE_FORMAT_VERSION,
    kind: 'project',
    appVersion: source.appVersion,
    schemaVersion,
    assets: assets.map((asset) => ({
      id: asset.id,
      path: archiveAssetPath(asset.id, asset.mime),
      mime: asset.mime,
      bytes: asset.bytes.length,
    })),
    sheets: [...sizes].map(([sha256, bytes]) => ({
      sha256,
      path: archiveSheetPath(sha256),
      bytes,
    })),
    missing: [...missing],
  }
  const zip = new ZipStreamWriter(sink, options)
  await zip.add(ARCHIVE_ENTRY.manifest, encoder.encode(JSON.stringify(manifest, null, 2)), true)
  await zip.add(ARCHIVE_ENTRY.project, encoder.encode(source.projectJson), true)
  if (source.recordsJsonl !== null)
    await zip.add(ARCHIVE_ENTRY.records, encoder.encode(source.recordsJsonl), true)
  for (const asset of assets) await zip.add(archiveAssetPath(asset.id, asset.mime), asset.bytes)
  const sheets: string[] = []
  for (const [sha, size] of sizes) {
    const file = await source.sheetFile(sha)
    const bytes = file === null ? null : await bytesOf(file)
    if (!bytes || bytes.length !== size || (await sha256OfBytes(bytes)) !== sha) {
      missing.push(sha)
      continue
    }
    await zip.add(archiveSheetPath(sha), bytes)
    sheets.push(sha)
  }
  return { sheets, missing, bytes: await zip.finish() }
}

// ── The streamed reader ──────────────────────────────────────────────────────────────────────

/** Byte limits of the streamed reader; `auxx-archive.ts` passes the library's. */
export interface ArchiveReadLimits {
  /** `manifest.json`, `project.json`, `records.jsonl` each (inflated). */
  maxDocumentBytes: number
  /** A Home file. */
  maxAssetBytes: number
  /** One sheet file (one entry is held in memory at a time). */
  maxSheetBytes: number
}
export const ARCHIVE_READ_LIMITS: ArchiveReadLimits = Object.freeze({
  maxDocumentBytes: 64 * 1024 * 1024,
  maxAssetBytes: 16 * 1024 * 1024,
  maxSheetBytes: 1024 * 1024 * 1024,
})

/** Where the reader puts what it reads, as it arrives. */
export interface ArchiveReadTarget {
  /**
   * Called with `project.json` as soon as it is read, before any file: a throw refuses the archive
   * before a sheet file is handed out.
   */
  project?(projectJson: string, recordsJsonl: string | null): void | Promise<void>
  /** Each sheet file, its SHA-256 checked against its name. */
  putSheetFile(sha256: string, file: Blob): Promise<void>
}

export interface ArchiveReadOptions {
  limits?: Partial<ArchiveReadLimits>
  /** Stop once `project.json` is read (and `records.jsonl` when it follows): no file is read. */
  projectOnly?: boolean
}

/** What the streamed reader read. */
export interface ProjectArchiveRead {
  formatVersion: number
  projectJson: string
  recordsJsonl: string | null
  /** The Home files the manifest lists that the archive holds with the right content. */
  assets: ArchiveAsset[]
  /** The sheet files handed to `putSheetFile`, in the archive's order. */
  sheets: string[]
  /** Sheet files the manifest lists (or names missing) that the archive does not hold. */
  missing: string[]
}

/** Reads exactly the bytes asked for from an async sequence of chunks of any size. */
class ChunkReader {
  private readonly iterator: AsyncIterator<Uint8Array>
  private parts: Uint8Array[] = []
  private held = 0
  private ended = false
  constructor(chunks: AsyncIterable<Uint8Array>) {
    this.iterator = chunks[Symbol.asyncIterator]()
  }
  private async fill(length: number): Promise<boolean> {
    while (this.held < length && !this.ended) {
      const next = await this.iterator.next()
      if (next.done) this.ended = true
      else if (next.value.length) {
        this.parts.push(next.value)
        this.held += next.value.length
      }
    }
    return this.held >= length
  }
  /** `length` bytes, copied (a Node `Buffer` chunk may share its memory). */
  async take(length: number): Promise<Uint8Array> {
    if (!(await this.fill(length))) throw damaged('it ends early')
    const out = new Uint8Array(length)
    let at = 0
    while (at < length) {
      const part = this.parts[0]
      const n = Math.min(part.length, length - at)
      out.set(part.subarray(0, n), at)
      at += n
      if (n === part.length) this.parts.shift()
      else this.parts[0] = part.subarray(n)
    }
    this.held -= length
    return out
  }
  async close(): Promise<void> {
    await this.iterator.return?.()
  }
}

const u16 = (bytes: Uint8Array, at: number) => bytes[at] | (bytes[at + 1] << 8)
const u32 = (bytes: Uint8Array, at: number) =>
  (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0
const u64 = (bytes: Uint8Array, at: number) => u32(bytes, at) + u32(bytes, at + 4) * 0x100000000
const decoder = new TextDecoder('utf-8', { fatal: true })
const text = (bytes: Uint8Array) => {
  try {
    return decoder.decode(bytes)
  } catch {
    throw damaged('a document is not text')
  }
}
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Reads a project archive (format 11, or a project file of formats 8 to 10, which fflate writes
 * the same way) from `chunks`, local header after local header, holding one entry at a time: the
 * manifest first (a newer format refused with `AUXX_NEWER_MESSAGE`), then `project.json` and
 * `records.jsonl` (handed to `target.project`, which validates), the Home files, and each sheet
 * file handed to `target.putSheetFile` as it arrives. Refused: an entry with a data descriptor
 * (bit 3), encryption or another method than 0 and 8, a bad CRC or size, a name the layout does
 * not have or seen twice, a sheet file whose SHA-256 is not its name. The central directory ends
 * the reading.
 *
 * Sheet files handed out before a later refusal stay where the target put them: unnamed by any
 * register, they fall to the release scan (`releaseUnusedProjectSheets`, `releaseSheetFiles`).
 */
export async function readProjectArchiveParts(
  chunks: AsyncIterable<Uint8Array>,
  target: ArchiveReadTarget,
  options: ArchiveReadOptions = {},
): Promise<ProjectArchiveRead> {
  const limits = { ...ARCHIVE_READ_LIMITS, ...options.limits }
  const reader = new ChunkReader(chunks)
  const seen = new Set<string>()
  let manifest: Record<string, unknown> | null = null
  let formatVersion = 0
  let projectJson: string | null = null
  let recordsJsonl: string | null = null
  let projectHanded = false
  const listedAssets = new Map<string, string>()
  const listedSheets = new Set<string>()
  const assets: ArchiveAsset[] = []
  const sheets: string[] = []
  const handProject = async () => {
    if (projectHanded) return
    if (projectJson === null) throw damaged('it holds no project')
    projectHanded = true
    await target.project?.(projectJson, recordsJsonl)
  }
  try {
    for (;;) {
      const signature = u32(await reader.take(4), 0)
      if (signature === CENTRAL || signature === END || signature === END64) break
      if (signature !== LOCAL) throw damaged()
      const header = await reader.take(26)
      const flags = u16(header, 2)
      const method = u16(header, 4)
      const crc = u32(header, 10)
      let compressed = u32(header, 14)
      let size = u32(header, 18)
      const name = text(await reader.take(u16(header, 22)))
      const extra = await reader.take(u16(header, 24))
      if (flags & 0x0009)
        throw new ArchiveError(
          'invalid',
          'This .auxx file was not written by Auxx Builder (encrypted or streamed entries).',
        )
      if (method !== 0 && method !== 8) throw damaged('an entry uses an unknown compression')
      if (compressed === ZIP64 || size === ZIP64) {
        let at = 0
        let found = false
        while (at + 4 <= extra.length) {
          const id = u16(extra, at)
          const length = u16(extra, at + 2)
          if (id === 1 && length >= 16) {
            size = u64(extra, at + 4)
            compressed = u64(extra, at + 12)
            found = true
            break
          }
          at += 4 + length
        }
        if (!found) throw damaged('an entry has no sizes')
      }
      if (seen.has(name)) throw damaged(`${name} is in it twice`)
      seen.add(name)

      // What the entry may be, and its limit, from its name.
      const asset = ASSET_ENTRY.exec(name)
      const sheet = SHEET_ENTRY.exec(name)
      let limit: number
      if (name === ARCHIVE_ENTRY.manifest) {
        if (seen.size !== 1) throw damaged('the manifest is not its first entry')
        limit = limits.maxDocumentBytes
      } else {
        if (!manifest) throw damaged('the manifest is not its first entry')
        if (name === ARCHIVE_ENTRY.project || name === ARCHIVE_ENTRY.records) {
          if (name === ARCHIVE_ENTRY.records && formatVersion < 10)
            throw damaged('records.jsonl is not part of this format')
          limit = limits.maxDocumentBytes
        } else if (asset) {
          limit = limits.maxAssetBytes
        } else if (sheet && formatVersion >= AUXX_ARCHIVE_FORMAT_VERSION) {
          limit = limits.maxSheetBytes
        } else throw damaged(`${name} is not part of a project file`)
        // Files follow the documents: the project is validated before any file is handed out.
        if ((asset || sheet) && !projectHanded) {
          await handProject()
          if (options.projectOnly) break
        }
      }
      if (size > limit || compressed > (method === 0 ? limit : limit * 2 + 1024))
        throw new ArchiveError(
          'invalid',
          `An entry of this .auxx file exceeds the ${Math.floor(limit / 1024 / 1024)} MiB limit.`,
        )
      if (method === 0 && compressed !== size) throw damaged(`${name} has two sizes`)
      const body = await reader.take(compressed)
      let data = body
      if (method === 8) {
        try {
          data = (await fflate()).inflateSync(body, { out: new Uint8Array(size) })
        } catch {
          throw damaged(`${name} cannot be inflated`)
        }
      }
      if (data.length !== size || crc32(data) !== crc) throw damaged(`${name} fails its checksum`)

      if (name === ARCHIVE_ENTRY.manifest) {
        let value: unknown
        try {
          value = JSON.parse(text(data))
        } catch {
          throw new ArchiveError('invalid', 'This is not an .auxx file.')
        }
        if (!isObject(value) || value.format !== 'auxx')
          throw new ArchiveError('invalid', 'This is not an .auxx file.')
        const version = value.formatVersion
        if (typeof version === 'number' && version > AUXX_ARCHIVE_FORMAT_VERSION)
          throw new ArchiveError('unsupported', AUXX_NEWER_MESSAGE)
        if (
          typeof version !== 'number' ||
          !ARCHIVE_READABLE_FORMAT_VERSIONS.includes(version) ||
          value.kind !== 'project'
        )
          throw new ArchiveError(
            'invalid',
            'This .auxx file does not hold a project of this version; open it with Open.',
          )
        manifest = value
        formatVersion = version
        for (const item of Array.isArray(value.assets) ? value.assets : [])
          if (isObject(item) && typeof item.id === 'string' && typeof item.mime === 'string')
            listedAssets.set(item.id, MIME.test(item.mime) ? item.mime : 'application/octet-stream')
        for (const item of Array.isArray(value.sheets) ? value.sheets : [])
          if (isObject(item) && typeof item.sha256 === 'string' && ASSET_ID.test(item.sha256))
            listedSheets.add(item.sha256)
        for (const sha of Array.isArray(value.missing) ? value.missing : [])
          if (typeof sha === 'string' && ASSET_ID.test(sha)) listedSheets.add(sha)
      } else if (name === ARCHIVE_ENTRY.project) {
        projectJson = text(data)
      } else if (name === ARCHIVE_ENTRY.records) {
        if (projectJson === null) throw damaged('its records come before its project')
        recordsJsonl = text(data)
      } else if (asset) {
        const [, id] = asset
        const mime = listedAssets.get(id)
        // A file the manifest does not list, or with other content, is left out (as format 8).
        if (mime && name === archiveAssetPath(id, mime) && (await sha256OfBytes(data)) === id)
          assets.push({ id, mime, bytes: data })
      } else if (sheet) {
        const [, sha] = sheet
        if ((await sha256OfBytes(data)) !== sha)
          throw new ArchiveError(
            'invalid',
            'A sheet file in this .auxx file does not have the content its name says. Keep the original file.',
          )
        await target.putSheetFile(sha, new Blob([data as Uint8Array<ArrayBuffer>]))
        sheets.push(sha)
      }
    }
    await handProject()
  } finally {
    await reader.close()
  }
  if (projectJson === null) throw damaged('it holds no project')
  const held = new Set(sheets)
  return {
    formatVersion,
    projectJson,
    recordsJsonl,
    assets,
    sheets,
    missing: options.projectOnly ? [] : [...listedSheets].filter((sha) => !held.has(sha)),
  }
}

/** Chunks of `bytes` (a test's, or a file read whole), `size` bytes each. */
export async function* chunksOf(bytes: Uint8Array, size = 64 * 1024): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < bytes.length; at += size) yield bytes.subarray(at, at + size)
}
