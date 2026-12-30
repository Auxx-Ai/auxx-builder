/**
 * Moving between modes from outside the PDF app: Export as PDF of a project's sheets and Add to
 * project of a library PDF, lent by the router from the PDF chunk (`src/pdf/project/mode-ui.tsx`,
 * as intake is, `./project-intake.ts`), so project Home, the Sheets grid and the library's row
 * menus start them from any app. Null where nothing lent it (the Shopify embed).
 *
 * Project archives (`.auxx` format 11) need nothing of the PDF chunk: the UI calls
 * `src/ui/project-home/project-archive.ts` over `Platform.documentFiles` directly.
 */
import type { ComponentType } from 'react'
import type { EstimateBookCopies } from '../takeoff/contract/estimate-link'

/** Export as PDF of a project's sheets (the project store opened read only for it). */
export interface ProjectModeExportRequest {
  projectId: string
  /** One PDF, or one PDF per sheet (a folder on desktop, a `.zip` on the web). */
  split: 'one' | 'perSheet'
  /** The register sheets to export (the Sheets grid's shown ones); absent: every sheet. */
  sheetIds?: readonly string[]
}

/** Add to project… of a library PDF (a project picker, the clash list, then intake). */
export interface ProjectModeAddToProjectProps {
  open: boolean
  onOpenChange(open: boolean): void
  /** The library PDF to add (read and parsed when the dialog opens). */
  documentId: string
  /** The PDF was added to `projectId`. */
  onAdded?(projectId: string): void
}

/** What applying a cost book's takeoff template adds to the project. */
export interface TakeoffTemplateLanding {
  /**
   * `field`: a field of the takeoff; `choice`: a choice of a list field (`in`: the field); `total`: a
   * takeoff total.
   */
  kind: 'tab' | 'family' | 'categorySet' | 'value' | 'property' | 'field' | 'choice' | 'total'
  name: string
  /** The name it lands under, when another item of the project holds `name` (WB44). */
  as?: string
  /** What it lands in: the tab, family, category set or field. */
  in?: string
}

/** What applying cannot land, with why: a choice whose name the project's own choice holds. */
export interface TakeoffTemplateWait {
  name: string
  why: string
}

/** A project's folder whose conditions can move into the template's family of its name (WB72). */
export interface TakeoffTemplateMatch {
  folderId: string
  folderName: string
  /** The family, by its id in the template. */
  familyId: string
  familyName: string
  /** How many conditions it moves. */
  conditions: number
}

/** The preview of Apply: what lands and what waits; `refusal`: it cannot be applied. */
export interface TakeoffTemplatePreview {
  bookId: string
  bookName: string
  trade?: string
  refusal: string | null
  lands: readonly TakeoffTemplateLanding[]
  waits: readonly TakeoffTemplateWait[]
  /**
   * WE38: the project's families from before the Apply that new defaults reach, by name, in tree
   * order; their rows' quantities can change.
   */
  familiesWithNewDefaults: readonly string[]
  /** WB72: existing work a person can send to its family, ticked by default. */
  matches: readonly TakeoffTemplateMatch[]
  /** The conditions of no family that no match takes: they stay on Unsorted. */
  unsorted: number
}

/** What Create a template from this project would make (WB71). */
export interface TemplateFromProjectPreview {
  refusal: string | null
  bookName: string
  tabs: number
  families: number
  /** The project's own fields it carries (Repeat and measures are no one's). */
  fields: number
  /** What stays on the project, each with why. */
  leftOut: readonly string[]
}

/** Where it goes: a book of the library, or a new one of that name. */
export type TemplateFromProjectTarget = (
  | { bookId: string; newBook?: undefined }
  | { newBook: { name: string; trade?: string }; bookId?: undefined }
) & { note?: string }

/** What became of it: stored and the project using it, or sent to the book's editors. */
export type TemplateFromProjectOutcome =
  | { status: 'made'; bookId: string; bookName: string; leftOut: readonly string[]; label: string }
  | { status: 'requested'; bookName: string; requestId: string; leftOut: readonly string[] }
  | { refusal: string }

/** A template change's effect on one bid. */
export interface TakeoffTemplateBidEffect {
  bidId: string
  /** The bid total's move; null: not known, never shown as no effect. */
  delta: number | null
  /** The bid's changes it raises. */
  changes: number
  /** Of those, the ones that wait for a person even on a Live bid, left out of `delta`. */
  held: number
}

/** What differs between a book's template and the project's copy, listed to accept. */
export interface TakeoffTemplateChangeRow {
  key: string
  bookId: string
  bookName: string
  /** `field`: a field's settings; `choice`: a choice of a list field; `total`: a takeoff total's. */
  kind: 'family' | 'field' | 'choice' | 'total'
  name: string
  /** What changes, in words. */
  what: string
  /** One per bid; empty when the bids could not be read. */
  effects: readonly TakeoffTemplateBidEffect[]
}

/** The project's template changes. */
export interface TakeoffTemplateChangeList {
  changes: readonly TakeoffTemplateChangeRow[]
  bids: readonly {
    id: string
    name: string
    state: 'live' | 'frozen'
    currency: string
    /** It reads a PDF of the project, which takes the change when it is next opened. */
    readsPdf: boolean
  }[]
  /** All the changes together, per bid. */
  total: readonly TakeoffTemplateBidEffect[]
  /** Picked books that could not be read. */
  unread: readonly string[]
}

/** One bid after the project followed its book. */
type TakeoffBookFollowBid = TakeoffTemplateChangeList['bids'][number] &
  Pick<TakeoffTemplateBidEffect, 'delta' | 'changes' | 'held'>

/** What following the book did (WB73): nothing moved when `moved` is empty. */
export interface TakeoffBookFollow {
  /** What the project took, as Template changes lists it. */
  moved: readonly { name: string; what: string }[]
  bids: readonly TakeoffBookFollowBid[]
  /** What the bids did with their own copies of the book's records; absent: nothing moved. */
  copies?: readonly EstimateBookCopies[]
  /** Why the project did not follow: the changes stay listed. */
  refusal?: string
}

/** What the PDF chunk lends. */
export interface ProjectMode {
  /** Runs the export with its progress and result toasts; never rejects. */
  exportProjectSheets(request: ProjectModeExportRequest): Promise<void>
  AddToProjectDialog: ComponentType<ProjectModeAddToProjectProps>
  /** What applying book `bookId`'s takeoff template to the project would do; changes nothing. */
  previewTakeoffTemplate(projectId: string, bookId: string): Promise<TakeoffTemplatePreview>
  /** What a starter's template would do; nothing is made or changed (WB71, WB81). */
  previewTakeoffStarter(projectId: string, starterId: string): Promise<TakeoffTemplatePreview>
  /**
   * Applies it as one undo step of the project's history, with the folders of `moves` going to their
   * matched families (WB72); the refusal, or null.
   */
  applyTakeoffTemplate(
    projectId: string,
    bookId: string,
    options?: { moves?: readonly string[] },
  ): Promise<string | null>
  /** WB71: what Create a template from this project would make; changes nothing. */
  previewTemplateFromProject(
    projectId: string,
    target: { bookId?: string; bookName: string; trade?: string },
  ): Promise<TemplateFromProjectPreview>
  /** WB71: the template on the book, then one undo step of the project's history. */
  templateFromProject(
    projectId: string,
    target: TemplateFromProjectTarget,
  ): Promise<TemplateFromProjectOutcome>
  /** The sample project, with its book and sheets; throws the refusal. */
  createSampleProject(): Promise<{ projectId: string; documentIds: readonly string[] }>
  /** What differs from the books the project picked, with its $ effect per bid. */
  listTemplateChanges(projectId: string): Promise<TakeoffTemplateChangeList>
  /** Takes `keys` (absent: all) as one undo step of the project's history; the refusal, or null. */
  acceptTemplateChanges(projectId: string, keys?: readonly string[]): Promise<string | null>
  /**
   * WB73: every family change taken with no one asking, as one undo step. Never rejects. WE44:
   * `also`, the book fields an edit from this project's own takeoff sheet touched, taken in the
   * same step; every other field change stays offered (F15).
   */
  followBook(
    projectId: string,
    also?: { bookId: string; fieldIds: readonly string[] },
  ): Promise<TakeoffBookFollow>
  /** Undoes the accept, while it is the project's last step; the refusal, or null. */
  undoTemplateChanges(projectId: string): Promise<string | null>
  /** Whether the project's last step here is an accept. */
  templateChangesUndoable(projectId: string): boolean
}

let lent: (() => Promise<ProjectMode>) | null = null

/** Lends the loader; returns the take-back. */
export function lendProjectMode(load: () => Promise<ProjectMode>): () => void {
  lent = load
  return () => {
    if (lent === load) lent = null
  }
}

/** The lent loader, or null. */
export const projectMode = (): (() => Promise<ProjectMode>) | null => lent
