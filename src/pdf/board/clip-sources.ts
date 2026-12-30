/**
 * Where a board's clips read their PDFs: any PDF of the library, open in a tab or not, through the
 * background document reader of the link previews (`createPdfDocumentReader`). A PDF open in this
 * app is read live (`live`): its markups as they are now, without waiting for the autosave. A PDF
 * read from the library is read again when the library changes (`invalidate`).
 *
 * In a project it also reads the drawing register each clip's PDF belongs to (`registerOf`, through
 * `PdfSheetFileSource.registerOfDocument`), so Pin and Follow compare a sheet's clip with the
 * sheet's current revision; read once per PDF, again when the library changes. A clip's source
 * carries the content resolution of its pages (`contentOf`): the vector PDF export embeds a page
 * from the file that resolution names (a sheet file in project mode).
 */
import type { PdfDocumentReader, PdfReadTarget } from '../agent/document-reader'
import type { PdfDocument } from '../model/document'
import { type ClipSource, clipSourceOf } from './clip-pictures'
import type { ClipRegister, ClipRegisterRead } from './clip-versions'

type Resolved =
  | { state: 'pending'; stale?: Resolved }
  | { state: 'ready'; target: PdfReadTarget }
  | { state: 'refused'; reason: string }

/** What a missing source PDF shows on its clips. */
export const CLIP_SOURCE_MISSING = 'The PDF of this clip is not in the library.'

/**
 * What a clip shows on a board that is a cloud document when its PDF is not in this library: it was
 * left on the device of whoever moved the board, or it is in the organization but not opened on
 * this computer yet. The clip draws as soon as the PDF arrives. Short: it is drawn on one line
 * across the clip.
 */
export const CLIP_SOURCE_NOT_IN_CLOUD = 'Source PDF not in the cloud'

/**
 * Why the PDF `documentId` cannot be read when the library lacks it (`CLIP_SOURCE_MISSING`, or
 * `CLIP_SOURCE_NOT_IN_CLOUD` on a cloud board), or null when the library has it (the reader's
 * own reason stands: in Trash, not a PDF, unreadable).
 */
export type ClipSourceMissing = (documentId: string) => Promise<string | null>

/** `withFilePages` results by live document, with the file read they were made from. */
const filePaged = new WeakMap<PdfDocument, { file: PdfDocument; document: PdfDocument }>()

/**
 * `live` with each page's size and rotation as the file read gives them (`file`, the same file),
 * `live` itself when they agree. A project's sheet document shows a stand-in size until its store
 * reads the sheet file (`PROJECT_STORE.unknownPageSize`); a clip laid out on it asks the page's
 * tiles for the wrong part of the page.
 */
export function withFilePages(live: PdfDocument, file: PdfDocument): PdfDocument {
  const kept = filePaged.get(live)
  if (kept?.file === file) return kept.document
  const read = new Map(file.pages.map((page) => [page.id, page]))
  const differs = (page: PdfDocument['pages'][number]) => {
    const own = read.get(page.id)
    return (
      own !== undefined &&
      (own.widthMm !== page.widthMm ||
        own.heightMm !== page.heightMm ||
        own.rotation !== page.rotation)
    )
  }
  const document = live.pages.some(differs)
    ? {
        ...live,
        pages: live.pages.map((page) => {
          const own = read.get(page.id)
          return own && differs(page)
            ? { ...page, widthMm: own.widthMm, heightMm: own.heightMm, rotation: own.rotation }
            : page
        }),
      }
    : live
  filePaged.set(live, { file, document })
  return document
}

/** A clip PDF's register: undefined until first read, null outside a project. */
interface RegisterEntry {
  sheets: ClipRegister | null
  /** The read: the sheets once read. */
  read: Promise<ClipRegister | null>
}

export class ClipSourceResolver {
  private readonly resolved = new Map<string, Resolved>()
  /** Registers by clip PDF (see `RegisterEntry`). */
  private readonly registers = new Map<string, RegisterEntry>()
  constructor(
    private readonly reader: Pick<PdfDocumentReader, 'target'>,
    /** A PDF open in this app as it is now, or null. */
    private readonly live: (documentId: string) => PdfDocument | null,
    /** A source was read (draw again). */
    private readonly changed: () => void,
    /** Why a source the library lacks is missing; absent: the reader's reason. */
    private readonly missing?: ClipSourceMissing,
    /** The register a clip's PDF belongs to (project mode); absent: clips follow slip sheets only. */
    private readonly register?: ClipRegisterRead,
  ) {}

  /**
   * The register PDF `documentId` belongs to, as read now: undefined while it is first read,
   * outside a project or without a register reader (`changed` is called once it arrives).
   */
  registerOf(documentId: string): ClipRegister {
    if (!this.register) return undefined
    const entry = this.registers.get(documentId) ?? this.registerRead(documentId, undefined)
    return entry.sheets ?? undefined
  }

  /**
   * The register PDF `documentId` belongs to, once read (a clip made from its page takes the
   * sheet's id, `clipsOnSheets`); null outside a project or without a register reader.
   */
  readRegister = async (documentId: string): Promise<ClipRegister | null> => {
    if (!this.register) return null
    const entry = this.registers.get(documentId) ?? this.registerRead(documentId, undefined)
    return entry.read
  }

  /** Reads the register of `documentId`, `previous` standing meanwhile. */
  private registerRead(documentId: string, previous: ClipRegister | null): RegisterEntry {
    const entry: RegisterEntry = { sheets: previous, read: Promise.resolve(null) }
    this.registers.set(documentId, entry)
    entry.read = (this.register?.(documentId) ?? Promise.resolve(null))
      .catch(() => null)
      .then((sheets) => {
        const read = sheets?.length ? sheets : null
        // A later read (the library changed again) replaced this one.
        if (this.registers.get(documentId) !== entry) return read
        const before = entry.sheets
        entry.sheets = read
        if (entry.sheets || before) this.changed()
        return read
      })
    return entry
  }

  /** `documentId` read by the resolver's reader (a sheet file too), once (Sources). */
  readTarget(documentId: string) {
    return this.reader.target(null, documentId)
  }

  /** The source of `documentId`: ready, the reason it cannot be read, or null while it is read. */
  get(documentId: string): ClipSource | string | null {
    const entry = this.resolved.get(documentId) ?? this.read(documentId)
    const ready = entry.state === 'pending' ? entry.stale : entry
    if (!ready || ready.state === 'pending') return null
    if (ready.state === 'refused') return ready.reason
    const live = this.live(documentId)
    const target = ready.target
    // The open PDF is drawn live only while its file is the one read: after a slip sheet or an
    // insert (a new source asset) the reader still has the old file, whose page indexes the new
    // pages lack, so the stored PDF is drawn until the library has the new file (`invalidate`).
    const document =
      live && live.source?.assetId === target.document.source?.assetId
        ? withFilePages(live, target.document)
        : target.document
    return clipSourceOf(target, document)
  }

  /** The PDF of `documentId` as read now (live or as stored), or null. */
  document(documentId: string): PdfDocument | null {
    const source = this.get(documentId)
    return source && typeof source !== 'string' ? source.document : null
  }

  private read(documentId: string): Resolved {
    const before = this.resolved.get(documentId)
    const stale = before?.state === 'pending' ? before.stale : before
    const entry: Resolved = { state: 'pending', ...(stale ? { stale } : {}) }
    this.resolved.set(documentId, entry)
    void this.reader.target(null, documentId).then(
      async (target) => {
        // A later read (the library changed again) replaced this one.
        if (this.resolved.get(documentId) !== entry) return
        const missing =
          'refusal' in target && this.missing
            ? await this.missing(documentId).catch(() => null)
            : null
        if (this.resolved.get(documentId) !== entry) return
        this.resolved.set(
          documentId,
          'refusal' in target
            ? { state: 'refused', reason: missing || target.refusal || CLIP_SOURCE_MISSING }
            : { state: 'ready', target },
        )
        this.changed()
      },
      (error: unknown) => {
        if (this.resolved.get(documentId) !== entry) return
        this.resolved.set(documentId, {
          state: 'refused',
          reason: error instanceof Error && error.message ? error.message : CLIP_SOURCE_MISSING,
        })
        this.changed()
      },
    )
    return entry
  }

  /**
   * The library changed: every source is read again; clips keep drawing the old one meanwhile.
   * The registers are read again too (an issue adds revisions), keeping the old ones meanwhile.
   */
  invalidate() {
    for (const id of [...this.resolved.keys()]) this.read(id)
    for (const [id, entry] of [...this.registers]) this.registerRead(id, entry.sheets ?? null)
  }
}
