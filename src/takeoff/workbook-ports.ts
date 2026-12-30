/**
 * The workbook's ports as the router lends them (`lendTakeoffPorts`), loaded on first use: the
 * reader over the quantity port and the library, the write port over the project record, the bids
 * through the estimate link and the markups the PDF app lends (`markup-writes-slot.ts`). Beside the
 * contract's two ports it adds what the contract leaves out: making and removing hand rows
 * (`WB-1`'s, one step each) and the early word on whether this person edits at all.
 */
import { agentQuantitySource } from '../agent/core/quantities'
import {
  createProjectTakeoffWrites,
  type ProjectTakeoffWrites,
} from '../persistence/project-takeoff-writes'
import { sharedSetEditor } from '../persistence/set-editor'
import type { LibraryStore } from '../platform/platform'
import { projectMode, type TakeoffBookFollow } from '../platform/project-mode'
import {
  type EstimateAutoBindOutcome,
  type EstimateBookEditing,
  type EstimateFamilyChanged,
  type EstimateTemplateEdited,
  estimateLinkSource,
  type EstimateLinkSource,
} from '../shell/estimate-link'
import type { TakeoffPorts } from './contract/ports'
import type { TakeoffBookTemplate, TakeoffTemplatePort } from './contract/template'
import type { TemplateEdit, TemplateFamilyChange } from './contract/template-edits'
import type { TemplateBookTable } from './contract/work-item-edits'
import type { TakeoffRefusal, TakeoffWritePort } from './contract/write-port'
import {
  onTakeoffMarkupWrites,
  takeoffMarkupWrites,
  type TakeoffFamilyMoved,
  type TakeoffFamilyMoveRequest,
  type TakeoffSizesDone,
  type TakeoffSizesRequest,
} from './markup-writes-slot'
import type { TakeoffMoveEffects, TakeoffMoveRequest } from './move-family'
import { createTakeoffReader, type TakeoffWorkbookReader } from './reader'
import { createTakeoffSignOff, type TakeoffSignOffPort } from './sign-off'
import { readWorkbook } from './workbook-read'
import { createTakeoffTotalsPort, type TakeoffTotalsPort } from './total-writes'
import { touchedTemplateFields } from './touched-fields'
import { takeoffTemplatePort } from './workbook-setup-port'
import { createTakeoffWritePort } from './write-router'

/** The write port with hand rows and the role's early word. */
export interface TakeoffWorkbookWrites
  extends TakeoffWritePort,
    Pick<ProjectTakeoffWrites, 'addHandRow' | 'removeHandRows'> {
  editRefusal(projectId: string): TakeoffRefusal | null
  /** Conditions out of Unsorted, into a family (WB22). */
  moveToFamily(request: TakeoffFamilyMoveRequest): Promise<TakeoffFamilyMoved | TakeoffRefusal>
  /** WB69, WB80: Reset to family, or what the names read, confirmed. */
  setSizes(request: TakeoffSizesRequest): Promise<TakeoffSizesDone | TakeoffRefusal>
  /** What a move does to each bid, nothing written (WB32). */
  moveEffects(request: TakeoffMoveRequest): Promise<TakeoffMoveEffects | TakeoffRefusal>
  /** Whole conditions or chosen rows into another family. */
  moveAcross(request: TakeoffMoveRequest): Promise<TakeoffFamilyMoved | TakeoffRefusal>
}

export interface TakeoffWorkbookPorts extends TakeoffPorts {
  reader: TakeoffWorkbookReader
  writes: TakeoffWorkbookWrites
  templates: TakeoffTemplatePort
  /** Sign-off and issues, one step each of the project's history. */
  signOff: TakeoffSignOffPort
  /** Which totals the Summary lists, one step each of the project's history. */
  totals: TakeoffTotalsPort
  /** The book from the project (WB67). */
  book: TakeoffBookPort
  /** WB70: the project's bids brought up to its priced conditions, with no estimate opened. */
  bids: TakeoffBidsPort
}

/** The project's bids as the workbook reaches them. */
export interface TakeoffBidsPort {
  /** What the Live bids took; null: not here, or this person changes nothing. */
  reach(projectId: string): Promise<EstimateAutoBindOutcome | null>
}

/** The book as the workbook's Inspector reaches it, through the estimate link. */
export interface TakeoffBookPort {
  template(bookId: string): Promise<TakeoffBookTemplate | null>
  editing(bookId: string): Promise<EstimateBookEditing | null>
  /**
   * Saved, then followed by `projectId` (WB73), or sent as a request, which changes no book. A step
   * in one turn with `follow`, so a tab hearing the save finds nothing left to take.
   */
  changeFamily(
    projectId: string,
    bookId: string,
    change: TemplateFamilyChange,
    note?: string,
  ): Promise<(EstimateFamilyChanged & { follow?: TakeoffBookFollow }) | { refusal: string }>
  /** The project takes what its books changed (WB73). Never rejects. */
  follow(projectId: string): Promise<TakeoffBookFollow>
  /**
   * WB71: any edit of the template, by the Takeoff template screen's own edits. Saved, then followed
   * by `projectId` (WB73), or sent as a request, which changes no book (ED8). WE44: the fields the
   * edit touched (a work item added or changed) are accepted for `projectId` in the follow's one
   * step; other projects on the book are offered them. A request accepts nothing: the book is
   * unchanged, and once its editors take it the change is offered to every project.
   */
  editTemplate(
    projectId: string,
    bookId: string,
    edit: TemplateEdit,
    note?: string,
  ): Promise<(EstimateTemplateEdited & { follow?: TakeoffBookFollow }) | { refusal: string }>
  /**
   * A lookup table saved from a work item's panel, with `edit` of the template in the same step
   * when given. Saved, then followed by `projectId`, or sent as a request (ED8), as `editTemplate`,
   * `edit`'s fields accepted as there (WE44). A table alone touches no field: the project reads the
   * book's table through its work item's Priced by. Absent: tables are not edited here.
   */
  saveTable?(
    projectId: string,
    bookId: string,
    table: TemplateBookTable,
    edit?: TemplateEdit,
    note?: string,
  ): Promise<(EstimateTemplateEdited & { follow?: TakeoffBookFollow }) | { refusal: string }>
  /** WB71: the book's trade from the template's Summary; editors only. */
  setTrade(bookId: string, trade: string): Promise<{ ok: true } | { refusal: string }>
}

/** Whether `ports` are these (the `NO_` stubs are not). */
export const isWorkbookPorts = (ports: TakeoffPorts): ports is TakeoffWorkbookPorts =>
  'elementSetup' in ports.reader && 'addHandRow' in ports.writes

type WorkbookLibrary = Pick<
  LibraryStore,
  'readProject' | 'saveProject' | 'listLibrary' | 'subscribe' | 'subscribeOwnWrites'
>

type BookTemplateLink = Pick<EstimateLinkSource, 'takeoffBookTemplate'>

/** Book `bookId`'s template as saved now; null: not read. */
const bookTemplateNow = async (link: BookTemplateLink, bookId: string) =>
  (await link.takeoffBookTemplate?.(bookId).catch(() => null)) ?? null

/**
 * WE44: the fields of book `bookId` an edit from the project's sheet touched since `before`, for
 * the project to take with the follow. `before` not read: none, so the field changes stay offered
 * rather than taking some the edit did not make.
 */
async function touchedSince(
  link: BookTemplateLink,
  bookId: string,
  before: TakeoffBookTemplate | null,
): Promise<{ bookId: string; fieldIds: string[] } | undefined> {
  const after = before && (await bookTemplateNow(link, bookId))
  if (!before || !after) return undefined
  const fieldIds = touchedTemplateFields(before.template, after.template)
  return fieldIds.length ? { bookId, fieldIds } : undefined
}

/** The ports over `library`. */
export function createTakeoffWorkbookPorts(library: WorkbookLibrary): TakeoffWorkbookPorts {
  const editor = sharedSetEditor(library)
  const project = createProjectTakeoffWrites(editor)
  const heard = new Set<() => void>()
  const changed = () => {
    for (const listener of [...heard]) listener()
  }
  /**
   * WE44: from a template edit's save until the project's follow returns, what the sheet hears waits,
   * so the sheet never draws the book's change before the project has taken it (a reload in between
   * would leave it offered in Project settings); each listener held then hears once, after.
   */
  let holding = 0
  const held = new Set<() => void>()
  const gated = (listener: () => void) => () => {
    if (holding) held.add(listener)
    else listener()
  }
  const holdingSheet = async <T>(task: () => Promise<T>): Promise<T> => {
    holding += 1
    try {
      return await task()
    } finally {
      holding -= 1
      if (!holding) {
        const due = [...held]
        held.clear()
        for (const listener of due) listener()
      }
    }
  }
  const templates = takeoffTemplatePort({
    // The picks saved on the project; none, or one that cannot be read: template-free (WB39).
    projectBooks: async (projectId) => {
      const picks = await editor.read(projectId).then(
        (read) => read.takeoffTemplates ?? [],
        () => [],
      )
      return picks.map((pick) => pick.bookId)
    },
    bookTemplate: async (bookId) =>
      (await (await estimateLinkSource())?.takeoffBookTemplate?.(bookId)) ?? null,
    subscribe(listener) {
      const stops = [
        library.subscribe(listener),
        library.subscribeOwnWrites?.(listener),
        // A pick made in this tab may sit in the PDF app's Set panel before the library has it.
        editor.subscribe(listener),
      ]
      return () => {
        for (const stop of stops) stop?.()
      }
    },
  })
  const reader = createTakeoffReader({
    quantities: () => agentQuantitySource(),
    readProject: (id) => library.readProject(id),
    hasLibraryCopy: async (id) =>
      (await library.listLibrary()).some((entry) => entry.id === id && !entry.trashed),
    bids: async (projectId) => (await (await estimateLinkSource())?.takeoffBids?.(projectId)) ?? [],
    rowBids: async (request) => {
      const link = await estimateLinkSource()
      return link?.takeoffRowBids
        ? link.takeoffRowBids(request)
        : { bidId: request.bidId, revision: '', rows: [], unjoinedPasses: 0 }
    },
    bidColumns: async (bidId, lineIds) =>
      (await (await estimateLinkSource())?.takeoffBidColumns?.(bidId, lineIds)) ?? null,
    // No bid owns hand rows or splits rows by a condition's pricing, and a bid's work items by
    // category came from condition lines: none is lent (`TakeoffWorkbookDeps.workItems`).
    workbook: {
      categoryTotals: (request) => agentQuantitySource().categoryTotals(null, request),
      templates: (projectId) => templates.projectTemplates(projectId),
    },
    subscribe(listener) {
      const hear = gated(listener)
      heard.add(hear)
      const stops = [
        library.subscribe(hear),
        library.subscribeOwnWrites?.(hear),
        onTakeoffMarkupWrites(hear),
        // A pick, or a template's undo, is heard here before the library has it.
        templates.subscribe(hear),
      ]
      return () => {
        held.delete(listener)
        heard.delete(hear)
        for (const stop of stops) stop?.()
      }
    },
  })
  const editRefusal = (projectId: string, documentId?: string) =>
    takeoffMarkupWrites()?.editRefusal(projectId, documentId) ?? null
  /** One book step at a time: Save and a book change heard by the workbook take turns. */
  let bookTurn: Promise<unknown> = Promise.resolve()
  const inBookTurn = <T>(task: () => Promise<T>): Promise<T> => {
    const run = bookTurn.then(task)
    bookTurn = run.catch(() => undefined)
    return run
  }
  const followNow = async (
    projectId: string,
    also?: { bookId: string; fieldIds: readonly string[] },
  ): Promise<TakeoffBookFollow> => {
    const refusal = editRefusal(projectId)
    if (refusal) return { moved: [], bids: [], refusal: refusal.message }
    try {
      const mode = await projectMode()?.()
      return mode
        ? await mode.followBook(projectId, also?.fieldIds.length ? also : undefined)
        : { moved: [], bids: [] }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      return { moved: [], bids: [], refusal: reason }
    }
  }
  const port = createTakeoffWritePort({
    editRefusal,
    markups: () => takeoffMarkupWrites()?.writes ?? null,
    project,
    bids: async () => (await estimateLinkSource())?.takeoffBidWrites ?? null,
    changed,
  })
  const signOff = createTakeoffSignOff({
    editor,
    refusal: (projectId, part) => takeoffMarkupWrites()?.signOffRefusal(projectId, part) ?? null,
    readWorkbook: (projectId) => readWorkbook(reader, projectId),
    changed,
  })
  const totals = createTakeoffTotalsPort({ editor, refusal: (id) => editRefusal(id), changed })
  return {
    reader,
    templates,
    signOff,
    totals,
    book: {
      template: async (bookId) =>
        (await (await estimateLinkSource())?.takeoffBookTemplate?.(bookId)) ?? null,
      editing: async (bookId) =>
        (await (await estimateLinkSource())?.takeoffBookEditing?.(bookId)) ?? null,
      changeFamily: (projectId, bookId, change, note) =>
        inBookTurn(async () => {
          const link = await estimateLinkSource()
          if (!link?.takeoffChangeFamily) return { refusal: 'Cost books cannot be changed here.' }
          const saved = await link.takeoffChangeFamily({
            bookId,
            change,
            ...(note ? { note } : {}),
          })
          if ('refusal' in saved || saved.status !== 'changed') return saved
          return { ...saved, follow: await followNow(projectId) }
        }),
      editTemplate: (projectId, bookId, edit, note) =>
        inBookTurn(() =>
          holdingSheet(async () => {
            const link = await estimateLinkSource()
            if (!link?.takeoffEditTemplate) return { refusal: 'Cost books cannot be changed here.' }
            const before = await bookTemplateNow(link, bookId)
            const saved = await link.takeoffEditTemplate({
              bookId,
              edit,
              ...(note ? { note } : {}),
            })
            if ('refusal' in saved || saved.status !== 'changed') return saved
            const follow = await followNow(projectId, await touchedSince(link, bookId, before))
            reader.booksMoved(projectId)
            return { ...saved, follow }
          }),
        ),
      saveTable: (projectId, bookId, table, edit, note) =>
        inBookTurn(() =>
          holdingSheet(async () => {
            const link = await estimateLinkSource()
            if (!link?.takeoffSaveTable) return { refusal: 'Cost books cannot be changed here.' }
            const before = await bookTemplateNow(link, bookId)
            const saved = await link.takeoffSaveTable({
              bookId,
              table,
              ...(edit ? { edit } : {}),
              ...(note ? { note } : {}),
            })
            if ('refusal' in saved || saved.status !== 'changed') return saved
            const follow = await followNow(projectId, await touchedSince(link, bookId, before))
            reader.booksMoved(projectId)
            return { ...saved, follow }
          }),
        ),
      setTrade: async (bookId, trade) => {
        const link = await estimateLinkSource()
        return link?.takeoffSetTrade
          ? link.takeoffSetTrade({ bookId, trade })
          : { refusal: 'Cost books cannot be changed here.' }
      },
      follow: (projectId) => inBookTurn(() => followNow(projectId)),
    },
    bids: {
      async reach(projectId) {
        if (editRefusal(projectId)) return null
        const link = await estimateLinkSource()
        return (await link?.autoBind(projectId, 'project', { make: false })) ?? null
      },
    },
    writes: {
      ...port,
      editRefusal: (projectId) => editRefusal(projectId),
      async moveToFamily(request) {
        const lent = takeoffMarkupWrites()
        if (!lent) return { code: 'unavailable', message: 'Open the project’s drawings first.' }
        const refusal = lent.editRefusal(request.projectId)
        if (refusal) return refusal
        const moved = await lent.moveToFamily(request)
        if (moved.moved.length) changed()
        return moved
      },
      async setSizes(request) {
        const lent = takeoffMarkupWrites()
        if (!lent) return { code: 'unavailable', message: 'Open the project’s drawings first.' }
        const refusal = lent.editRefusal(request.projectId)
        if (refusal) return refusal
        const done = await lent.setSizes(request)
        if (done.changed.length) changed()
        return done
      },
      async moveEffects(request) {
        const lent = takeoffMarkupWrites()
        if (!lent) return { code: 'unavailable', message: 'Open the project’s drawings first.' }
        return lent.moveEffects(request)
      },
      async moveAcross(request) {
        const lent = takeoffMarkupWrites()
        if (!lent) return { code: 'unavailable', message: 'Open the project’s drawings first.' }
        const refusal = lent.editRefusal(request.projectId)
        if (refusal) return refusal
        const moved = await lent.moveAcross(request)
        for (const step of moved.sheetSteps ?? []) port.sheetStep(step)
        if (moved.moved.length || moved.rows) changed()
        return moved
      },
      async addHandRow(projectId, row, stamp) {
        const refusal = editRefusal(projectId)
        if (refusal) return { ok: false, refusal }
        const outcome = await project.addHandRow(projectId, row, stamp)
        if (outcome.ok) changed()
        return outcome
      },
      async removeHandRows(projectId, ids, label) {
        const refusal = editRefusal(projectId)
        if (refusal) return { ok: false, refusal }
        const outcome = await project.removeHandRows(projectId, ids, label)
        if (outcome.ok) changed()
        return outcome
      },
    },
  }
}
