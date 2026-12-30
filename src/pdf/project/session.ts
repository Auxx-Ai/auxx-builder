/**
 * The active Set of the PDF app (PDF-5 plan; P5-l): one set at a time, shown in the Set panel of
 * the left panel and never as a canvas tab. The session reads the set from the library, finds its
 * members (`resolve.ts`), reads their sheets' labels from the saved PDF documents without opening
 * them, steps through the sheets in reading order (`order.ts`) and saves every edit of the set
 * through `LibraryStore.saveProject`.
 *
 * What later packages read (P5-m search and Markups List across the set, P5-o Export set):
 * - `state` (`getState`, `subscribe`, or `usePdfSetState` in React): the set, its members in
 *   reading order with the library document each one is found as (`documentId`, null when
 *   unresolved), and a conflict or error;
 * - `memberDocument(id)`: a member's `PdfDocument`, the open one or read from the library without
 *   a tab; `memberPages(id)`, `loadPages(id)`: its sheets;
 * - `sheets()`: every sheet known now in reading order; `adjacentSheet` for Next and Previous sheet;
 * - `memberBytes(id)`: a member's file (set-wide search reads the text of members not open).
 *
 * Saving: edits are applied at once and saved in order, each on the revision the one before
 * stored. Another tab's newer revision is a conflict: editing stops until **Reload saved
 * version** (`reload`), as for a PDF document. When another tab changes the stored set and this
 * one has nothing unsaved, the stored set is taken.
 *
 * Desktop: the set's `.auxx` file is written by `documentFiles` (interval, ⌘S, close, quit) like
 * any document; when the set's file moves (its first Save, Save As) the members' paths relative to
 * it are recorded again for the members that have files (`recordMemberPaths`).
 */
import type { PdfReader } from '../../integrations/pdf'
import type { LibraryEntry } from '../../persistence/library-entry'
import { PersistenceError } from '../../persistence/library-store'
import type { LibraryStore } from '../../platform/platform'
import { pdfDrawingAssetId } from '../import/drawing-copy'
import type { PdfDocument } from '../model/document'
import { projectMemberKind } from '../../persistence/project-document'
import { isSupersededInRegister } from '../../persistence/project-register'
import {
  addSetMembers,
  relocatedPages,
  replaceSetMember,
  type ProjectDocument,
  type ProjectMember,
  setMemberFor,
  setMemberPaths,
} from './model'
import {
  adjacentSetSheet,
  type SetSheet,
  type SetSheetMember,
  type SetSheetPage,
  setReadingOrder,
  setSheets,
} from './order'
import { relativePathBetween, setMemberLocations } from './resolve'
import { storedPdfDocument } from './stored-documents'
import { type LibraryEntriesStore, libraryEntriesStore } from '../../shell/library-store'
import { forgetSet, setCurrentSet } from '../../shell/document-set-rule'

/** Readers kept open for the thumbnails of members that are not open in a tab. */
const KEPT_MEMBER_READERS = 3

/** A member of the active set as the panel shows it, in reading order. */
export interface PdfSetMemberView {
  member: ProjectMember
  /** The library document the member is found as now; null when it must be opened or located. */
  documentId: string | null
  /** Desktop: the file the member is found in when it is not in the library yet. */
  path: string | null
  /** The library's name of the document, else the member's file name. */
  name: string
}

export interface PdfSetState {
  /** The active set, or null. */
  set: ProjectDocument | null
  /** The set is being read. */
  loading: boolean
  /** Its PDF members in reading order (everything set-wide reads them: sheets, search, scope). */
  members: readonly PdfSetMemberView[]
  /** Its design members (set schema 2), in the set's order; `documentId` a library design. */
  designs: readonly PdfSetMemberView[]
  /** Its estimate members (set schema 3), in the set's order; `documentId` a library estimate. */
  estimates: readonly PdfSetMemberView[]
  /** Its detail board members (set schema 8), in the set's order; opened as board tabs. */
  boards: readonly PdfSetMemberView[]
  /** Sheets read from saved documents (members not open in a tab), by document id. */
  pages: ReadonlyMap<string, readonly SetSheetPage[]>
  /** Another tab changed the set: editing waits for Reload saved version. */
  conflict: string | null
  /** The last save or read that failed, said in the panel. */
  error: string | null
  /**
   * The set is archived: still shown until another set is chosen, the panel saying so. Read from
   * its library entry with the members (`refresh`).
   */
  archived: boolean
}

const EMPTY_STATE: PdfSetState = {
  set: null,
  loading: false,
  members: [],
  designs: [],
  estimates: [],
  boards: [],
  pages: new Map(),
  conflict: null,
  error: null,
  archived: false,
}

/** A PDF reader the session opened for thumbnails; closed by the session. */
export type PdfSetReader = PdfReader & { close(): void }

/** A member's thumbnail reader as the set keeps it: let go with `release`. */
interface MemberReader {
  reader: Promise<PdfSetReader | null>
  release(): void
}

/** What the session reads and writes through: the platform and the app's open documents. */
export interface PdfSetHost {
  library: Pick<
    LibraryStore,
    'readProject' | 'saveProject' | 'createProject' | 'listLibrary' | 'readPdf' | 'subscribe'
  > &
    // IR13: this page's own writes made past the session (a project tab's setup save, intake's
    // after-work); absent in tests that have no write hub.
    Partial<Pick<LibraryStore, 'subscribeOwnWrites'>>
  /** A document open in the app (its live pages and markups), or null. */
  openDocument(documentId: string): PdfDocument | null
  /** A PDF file's bytes by asset id (`PdfSession.assetBytes`): thumbnails of members not open. */
  assetBytes?(assetId: string): Promise<Uint8Array | null>
  /**
   * The PDF session's reader of a member's pages (`PdfSession.sharedReader`), shared with its tab;
   * null where there is no session. Without it, the set opens its own readers (`openReader`).
   */
  sharedReader?(document: PdfDocument): { reader: Promise<PdfSetReader>; release(): void } | null
  /** Opens a reader on PDF bytes; default: pdf.js (`integrations/pdf`). */
  openReader?(bytes: Uint8Array): Promise<PdfSetReader>
  /** Desktop (`documentFiles`): documents as files. Absent on the web. */
  files?: {
    /** The `.auxx` file a document (a set or a PDF) is written to, or null. */
    filePathOf(documentId: string): string | null
    recentFiles(): Promise<readonly { path: string; name: string }[]>
    /** Writes the document's file now (asks where the first time). */
    save(documentId: string): Promise<void>
    /** Calls `listener` when a file status may have changed; returns the unsubscribe. */
    subscribe(listener: () => void): () => void
  }
}

const message = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback
const isConflict = (error: unknown) =>
  error instanceof PersistenceError && error.code === 'conflict'
const isMissing = (error: unknown) => error instanceof PersistenceError && error.code === 'missing'
const isRefused = (error: unknown) => error instanceof PersistenceError && error.code === 'invalid'

const defaultOpenReader = async (bytes: Uint8Array): Promise<PdfSetReader> => {
  const { openPdf } = await import('../../integrations/pdf')
  return openPdf(bytes.slice())
}

/** The active set of the PDF app. Create one per app (`usePdfSetSession`); `dispose` ends it. */
export class PdfSetSession {
  private state: PdfSetState = EMPTY_STATE
  private readonly listeners = new Set<() => void>()
  /** The revision the library holds of the active set, as this session last read or saved it. */
  private storedRevision: string | null = null
  /** Saves in order; `unsaved` counts the edits not saved yet. */
  private saving: Promise<unknown> = Promise.resolve()
  private unsaved = 0
  /** Bumped by every open and close: answers for an older set are dropped. */
  private generation = 0
  private readonly loadingPages = new Map<string, Promise<readonly SetSheetPage[] | null>>()
  private readonly readers = new Map<string, MemberReader>()
  /** Desktop: the set's file path the members' relative paths were last recorded for. */
  private recordedFor: string | null = null
  private readonly stops: (() => void)[] = []

  /**
   * The library's rows the members are found among: the page's shared listing, listed again only
   * when the library changed, not whenever tabs open or close. Its updates find the members again.
   */
  private readonly listing: LibraryEntriesStore<LibraryEntry>

  constructor(private readonly host: PdfSetHost) {
    this.listing = libraryEntriesStore(host.library)
    this.stops.push(host.library.subscribe(() => void this.storageChanged()))
    // IR13: a write of this page that did not go through the session (the Sheets tab's setup
    // save of the Links layer, a library Add to set) moves the stored revision on too. Without
    // this the session kept its old base, and the next edit through it (the next intake's
    // register) was refused as another tab's change.
    const own = host.library.subscribeOwnWrites?.(
      () => void this.catchUp().then((done) => (done === 'taken' ? this.refresh() : undefined)),
    )
    if (own) this.stops.push(own)
    this.stops.push(this.listing.subscribe(() => void this.refresh()))
    if (host.files) this.stops.push(host.files.subscribe(() => void this.filesChanged()))
  }

  getState = (): PdfSetState => this.state
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  private update(patch: Partial<PdfSetState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
  }

  /**
   * The tab's current set follows the set shown (document sets plan); a set no longer in the
   * library is forgotten everywhere (`forgetSet`).
   */
  private remember(id: string | null, gone?: string): void {
    if (gone) forgetSet(gone)
    else setCurrentSet(id)
  }

  // ── Opening and closing ──────────────────────────────────────────────────────────────────

  /** Makes the stored set `id` the active one; false (with the reason in `error`) when it is gone. */
  async open(id: string): Promise<boolean> {
    if (this.state.set?.documentId === id && !this.state.conflict) {
      this.remember(id)
      await this.refresh()
      return true
    }
    const generation = ++this.generation
    this.closeReaders()
    this.loadingPages.clear()
    this.update({ ...EMPTY_STATE, loading: true })
    let set: ProjectDocument
    try {
      set = await this.host.library.readProject(id)
    } catch (error) {
      if (generation !== this.generation) return false
      this.update({ loading: false, error: message(error, 'The project could not be read.') })
      if (isMissing(error)) this.remember(null, id)
      else this.remember(null)
      return false
    }
    if (generation !== this.generation) return false
    this.storedRevision = set.revisionId
    this.unsaved = 0
    this.recordedFor = this.host.files?.filePathOf(set.documentId) ?? null
    this.update({ set, loading: false })
    this.remember(set.documentId)
    await this.refresh()
    return true
  }

  /** A new set named `name` with the PDF documents `documents`, saved and made active. */
  async create(
    name: string,
    documents: readonly { documentId: string; name: string; source?: { fileName?: string } }[],
  ): Promise<ProjectDocument | null> {
    try {
      // PG8: the guide list starts from the default guides, as every new project's (`createProject`).
      const created = await this.host.library.createProject(name.trim() || 'Untitled project')
      const members = documents.map((document) =>
        setMemberFor(document, this.relativePathOf(created.documentId, document.documentId)),
      )
      const set = members.length
        ? await this.host.library.saveProject({ ...created, members }, created.revisionId)
        : created
      await this.open(set.documentId)
      return set
    } catch (error) {
      this.update({ error: message(error, 'The project could not be created.') })
      return null
    }
  }

  /** No active set; its unsaved edits are still saved. */
  close(): void {
    this.generation++
    this.closeReaders()
    this.loadingPages.clear()
    this.storedRevision = null
    this.recordedFor = null
    this.update(EMPTY_STATE)
    this.remember(null)
  }

  /** Reload saved version: the stored set replaces this one (after a conflict). */
  async reload(): Promise<boolean> {
    const id = this.state.set?.documentId
    if (!id) return false
    this.unsaved = 0
    this.update({ conflict: null, error: null })
    const generation = this.generation
    try {
      const set = await this.host.library.readProject(id)
      if (generation !== this.generation) return false
      this.storedRevision = set.revisionId
      this.update({ set })
      await this.refresh()
      return true
    } catch (error) {
      if (generation !== this.generation) return false
      // Trashed or deleted meanwhile: the set is no longer shown, nor remembered.
      if (isMissing(error)) {
        this.close()
        this.remember(null, id)
      }
      this.update({ error: message(error, 'The project could not be read.') })
      return false
    }
  }

  /** Waits for the edits made so far to be saved. */
  async flush(): Promise<void> {
    await this.saving
  }

  dispose(): void {
    for (const stop of this.stops.splice(0)) stop()
    this.generation++
    this.closeReaders()
    this.listeners.clear()
  }

  // ── Members ───────────────────────────────────────────────────────────────────────────────

  /**
   * Finds every member again (the library or the open documents changed): by relative path on
   * desktop, then by id, then among the recent files (`setMemberLocations`).
   */
  async refresh(): Promise<void> {
    const set = this.state.set
    if (!set) return
    const generation = this.generation
    let entries: LibraryEntry[] = []
    let recentFiles: readonly { path: string; name: string }[] = []
    try {
      const [listed, recent] = await Promise.all([
        this.listing.fresh(),
        this.host.files?.recentFiles().catch(() => []) ?? Promise.resolve([]),
      ])
      entries = [...listed.entries]
      recentFiles = recent
    } catch {
      /* unreadable storage: members by what is open */
    }
    if (generation !== this.generation || this.state.set?.documentId !== set.documentId) return
    const documents = new Map(entries.map((entry) => [entry.id, entry]))
    const files = this.host.files
    const context = {
      documents,
      setFilePath: files?.filePathOf(set.documentId) ?? null,
      filePathOf: files ? (id: string) => files.filePathOf(id) : undefined,
      recentFiles,
    }
    const current = this.state.set ?? set
    const views = setReadingOrder(current).map((member): PdfSetMemberView => {
      const open =
        projectMemberKind(member) === 'pdf' ? this.host.openDocument(member.documentId) : null
      const locations = open
        ? [{ kind: 'document' as const, documentId: member.documentId }]
        : setMemberLocations(member, context)
      const first = locations[0]
      const documentId = first?.kind === 'document' ? first.documentId : null
      const entry = documentId ? documents.get(documentId) : undefined
      return {
        member,
        documentId,
        path: first?.kind === 'path' ? first.path : null,
        name: open?.name || entry?.name || member.fileName,
      }
    })
    this.update({
      archived: !!documents.get(set.documentId)?.archived,
      members: views.filter((view) => projectMemberKind(view.member) === 'pdf'),
      designs: views.filter((view) => projectMemberKind(view.member) === 'design'),
      estimates: views.filter((view) => projectMemberKind(view.member) === 'estimate'),
      boards: views.filter((view) => projectMemberKind(view.member) === 'board'),
    })
  }

  /** The member view of a library document, or undefined when it is not in the set. */
  memberOf(documentId: string): PdfSetMemberView | undefined {
    return this.state.members.find((view) => view.documentId === documentId)
  }

  /**
   * A member's document: the one open in the app, else the saved one read from the library (no
   * tab, nothing marked open); null when it is not found or cannot be read.
   */
  async memberDocument(documentId: string): Promise<PdfDocument | null> {
    const open = this.host.openDocument(documentId)
    if (open) return open
    // Kept by revision: switching members reads only a member saved since.
    return storedPdfDocument(this.host.library, documentId)
  }

  /** A member's sheets now: the open document's pages, else those read; null when not read. */
  memberPages(documentId: string): readonly SetSheetPage[] | null {
    const open = this.host.openDocument(documentId)
    if (open) return open.pages.map((page) => ({ id: page.id, label: page.label }))
    return this.state.pages.get(documentId) ?? null
  }

  /** Reads a member's sheets from its saved document (once); null when it cannot be read. */
  loadPages(documentId: string): Promise<readonly SetSheetPage[] | null> {
    const known = this.memberPages(documentId)
    if (known) return Promise.resolve(known)
    let loading = this.loadingPages.get(documentId)
    if (!loading) {
      const generation = this.generation
      loading = this.memberDocument(documentId).then((document) => {
        this.loadingPages.delete(documentId)
        if (!document || generation !== this.generation) return null
        const pages = document.pages.map((page) => ({ id: page.id, label: page.label }))
        const next = new Map(this.state.pages)
        next.set(documentId, pages)
        this.update({ pages: next })
        return pages
      })
      this.loadingPages.set(documentId, loading)
    }
    return loading
  }

  /**
   * The members in reading order with their sheets as far as known (`SetSheetMember`). A page the
   * project's register holds as an earlier revision of a sheet (replaced by a page of another PDF)
   * is left out, so Next and Previous sheet go through current revisions only.
   */
  sheetMembers(): SetSheetMember[] {
    const sheets = this.state.set?.sheets
    return this.state.members.map((view) => {
      const pages = view.documentId ? this.memberPages(view.documentId) : null
      const documentId = view.documentId
      return {
        documentId,
        pages:
          pages && documentId && sheets
            ? pages.filter((page) => !isSupersededInRegister(sheets, documentId, page.id))
            : pages,
      }
    })
  }

  /** Every sheet known now, in reading order (members not read yet are left out). */
  sheets(): SetSheet[] {
    return setSheets(this.sheetMembers())
  }

  /**
   * The sheet after (`1`) or before (`-1`) a page of a member, across members in reading order,
   * reading the pages it needs; null at the end of the set or when `from` is not in it.
   */
  async adjacentSheet(
    from: { documentId: string; pageId: string },
    step: -1 | 1,
  ): Promise<{ documentId: string; pageId: string } | null> {
    // Each round reads one member's pages; a member that cannot be read counts as empty.
    const unreadable = new Set<string>()
    for (let round = 0; round <= this.state.members.length + 1; round++) {
      const members = this.sheetMembers().map((member) =>
        member.documentId && unreadable.has(member.documentId) ? { ...member, pages: [] } : member,
      )
      const next = adjacentSetSheet(members, from, step)
      if (!next) return null
      if (next.kind === 'sheet') return { documentId: next.documentId, pageId: next.pageId }
      if (!(await this.loadPages(next.documentId))) unreadable.add(next.documentId)
    }
    return null
  }

  /**
   * A reader for the thumbnails of a member that is not open in a tab (the few used last are kept
   * open); null when its file is missing.
   */
  memberReader(documentId: string): Promise<PdfSetReader | null> {
    let entry = this.readers.get(documentId)
    if (!entry) {
      const opened = this.openMemberReader(documentId)
      entry = opened
      opened.reader.then((reader) => {
        if (!reader && this.readers.get(documentId) === opened) this.readers.delete(documentId)
      })
    } else this.readers.delete(documentId)
    this.readers.set(documentId, entry)
    for (const [id, old] of this.readers) {
      if (this.readers.size <= KEPT_MEMBER_READERS) break
      this.readers.delete(id)
      old.release()
    }
    return entry.reader
  }
  /**
   * The PDF session's reader of the member when the host has one (the member's tab and its
   * thumbnails parse the file once), else one opened on its bytes. `release` lets go of it: the PDF
   * session keeps a shared one a while; an own one is closed.
   */
  private openMemberReader(documentId: string): MemberReader {
    let released = false
    let letGo = () => {}
    const reader = (async (): Promise<PdfSetReader | null> => {
      const shared = this.host.sharedReader
      if (shared) {
        const document = await this.memberDocument(documentId)
        if (!document || released) return null
        const held = shared(document)
        if (held) {
          letGo = held.release
          return held.reader.catch(() => null)
        }
      }
      const bytes = await this.memberBytes(documentId)
      if (!bytes || released) return null
      let own: PdfSetReader
      try {
        own = await (this.host.openReader ?? defaultOpenReader)(bytes)
      } catch {
        return null
      }
      if (released) own.close()
      else letGo = () => own.close()
      return released ? null : own
    })()
    return {
      reader,
      release: () => {
        released = true
        letGo()
        letGo = () => {}
      },
    }
  }

  /**
   * A member's file as its pages are drawn (the drawing copy when it has one, else its source;
   * P5-m reads the text of members not open from it); null when missing or unreadable.
   */
  async memberBytes(documentId: string): Promise<Uint8Array | null> {
    const { assetBytes } = this.host
    if (!assetBytes) return null
    const document = await this.memberDocument(documentId)
    if (!document) return null
    try {
      return (
        (await assetBytes(pdfDrawingAssetId(document.source))) ??
        (await assetBytes(document.source.assetId))
      )
    } catch {
      return null
    }
  }
  private closeReaders(): void {
    for (const entry of this.readers.values()) entry.release()
    this.readers.clear()
  }

  // ── Editing ───────────────────────────────────────────────────────────────────────────────

  /**
   * Applies `change` to the active set (a pure edit of `model.ts`) and saves it; resolves to the
   * refusal, or null. An edit that changes nothing saves nothing.
   */
  edit(change: (set: ProjectDocument) => ProjectDocument): Promise<string | null> {
    const set = this.state.set
    if (!set) return Promise.resolve('Open a project first.')
    if (this.state.conflict) return Promise.resolve(this.state.conflict)
    const next = change(set)
    if (next === set) return Promise.resolve(null)
    this.update({ set: next, error: null })
    void this.refresh()
    this.unsaved++
    const saved = this.saving.then(() => this.save(next))
    this.saving = saved
    return saved
  }

  private async save(next: ProjectDocument): Promise<string | null> {
    try {
      if (this.state.set?.documentId !== next.documentId || this.state.conflict)
        return this.state.conflict
      const stored = await this.host.library.saveProject(next, this.storedRevision)
      if (this.state.set?.documentId === next.documentId) this.storedRevision = stored.revisionId
      return null
    } catch (error) {
      const text = message(error, 'The project could not be saved.')
      if (this.state.set?.documentId === next.documentId)
        this.update(isConflict(error) ? { conflict: text } : { error: text })
      // A refused edit never saves: left in the session, every later save would be refused too.
      if (isRefused(error) && this.unsaved === 1) await this.takeStored(next.documentId)
      return text
    } finally {
      this.unsaved--
    }
  }

  /** The stored project over the session's, when `id` is still shown. */
  private async takeStored(id: string): Promise<void> {
    const set = await this.host.library.readProject(id).catch(() => null)
    if (set && this.state.set?.documentId === id && this.unsaved === 1) {
      this.storedRevision = set.revisionId
      this.update({ set })
    }
  }

  /** Adds PDF documents (the open ones, or picked in the library) at the end of the set. */
  addDocuments(
    documents: readonly { documentId: string; name: string; source?: { fileName?: string } }[],
  ): Promise<string | null> {
    const setId = this.state.set?.documentId
    return this.edit((set) =>
      addSetMembers(
        set,
        documents.map((document) =>
          setMemberFor(document, setId ? this.relativePathOf(setId, document.documentId) : null),
        ),
      ),
    )
  }

  /**
   * Adds designs (set schema 2), estimates (set schema 3) or detail boards (set schema 8) of the
   * library at the end of the set.
   */
  addDesigns(
    designs: readonly { documentId: string; name: string }[],
    kind: 'design' | 'estimate' | 'board' = 'design',
  ): Promise<string | null> {
    const setId = this.state.set?.documentId
    return this.edit((set) =>
      addSetMembers(
        set,
        designs.map((design) =>
          setMemberFor(design, setId ? this.relativePathOf(setId, design.documentId) : null, kind),
        ),
      ),
    )
  }

  /**
   * Locate file…: the member of `documentId` is the PDF document `found` from now on; its findings
   * and sheet links move with it, page by page of the file when both documents show the same file
   * (`relocatedPages`).
   */
  async relocate(
    documentId: string,
    found: { documentId: string; name: string; source?: { fileName?: string } },
  ): Promise<string | null> {
    const setId = this.state.set?.documentId
    const member = setMemberFor(found, setId ? this.relativePathOf(setId, found.documentId) : null)
    const named =
      (this.state.set?.findings?.length ?? 0) + (this.state.set?.sheetLinks?.length ?? 0)
    let pages: Map<string, string> = new Map()
    if (named && found.documentId !== documentId) {
      const [before, after] = await Promise.all([
        this.memberDocument(documentId),
        this.memberDocument(found.documentId),
      ])
      const set = this.state.set
      if (after && set)
        pages = relocatedPages(
          set,
          documentId,
          before && { assetId: before.source?.assetId, pages: before.pages },
          { assetId: after.source?.assetId, pages: after.pages },
        )
    }
    return this.edit((set) => replaceSetMember(set, documentId, member, pages))
  }

  /** Desktop: `documentId`'s file relative to the set's file, or null (the web, no files yet). */
  private relativePathOf(setId: string, documentId: string): string | null {
    const files = this.host.files
    const setFile = files?.filePathOf(setId)
    const memberFile = files?.filePathOf(documentId)
    return setFile && memberFile ? relativePathBetween(setFile, memberFile) : null
  }

  /**
   * Desktop: records each member's path relative to the set's file for the members that have a
   * file now, and writes the set's file when that changed something. Members without a file keep
   * their path.
   */
  async recordMemberPaths(): Promise<void> {
    const set = this.state.set
    const files = this.host.files
    if (!set || !files) return
    const setFile = files.filePathOf(set.documentId)
    if (!setFile) return
    this.recordedFor = setFile
    const paths = new Map<string, string | null>()
    for (const member of set.members) {
      const path = this.relativePathOf(set.documentId, member.documentId)
      if (path) paths.set(member.documentId, path)
    }
    const before = this.state.set
    const refused = await this.edit((current) => setMemberPaths(current, paths))
    if (!refused && this.state.set !== before) await files.save(set.documentId).catch(() => {})
  }

  // ── Changes from elsewhere ────────────────────────────────────────────────────────────────

  /** Another tab or window changed the library: take the stored set when nothing is unsaved. */
  private async storageChanged(): Promise<void> {
    if (!this.state.set) return
    if ((await this.catchUp()) === 'gone') return
    await this.refresh()
  }

  /**
   * Takes the stored set when its revision moved on and nothing is unsaved here (IR13): another
   * tab's write, or one of this page's writers that saves past the session. `SetEditor` calls it
   * before it reads the shown set, so every edit through the session starts from the current base;
   * an edit still unsaved here keeps its base, and the library refuses it as before.
   */
  async catchUp(): Promise<'taken' | 'kept' | 'gone'> {
    const set = this.state.set
    if (!set || this.unsaved || this.state.conflict) return 'kept'
    const generation = this.generation
    try {
      const stored = await this.host.library.readProject(set.documentId)
      if (generation !== this.generation || this.unsaved) return 'kept'
      if (stored.revisionId === this.storedRevision) return 'kept'
      this.storedRevision = stored.revisionId
      this.update({ set: stored })
      return 'taken'
    } catch (error) {
      if (generation !== this.generation || !isMissing(error)) return 'kept'
      // Trashed or deleted elsewhere: the set is no longer shown, nor remembered.
      this.close()
      this.remember(null, set.documentId)
      this.update({ error: 'This project is no longer in the library.' })
      return 'gone'
    }
  }

  /** Desktop: a file status changed (a Save, Save As, a file opened): paths and members again. */
  private async filesChanged(): Promise<void> {
    const set = this.state.set
    const files = this.host.files
    if (!set || !files) return
    const setFile = files.filePathOf(set.documentId)
    if (setFile && setFile !== this.recordedFor) await this.recordMemberPaths()
    // A file opened on desktop is written to the library by the document host's own repository,
    // which the shared listing does not hear: listed again here.
    await this.listing.refresh().catch(() => {})
    await this.refresh()
  }
}
