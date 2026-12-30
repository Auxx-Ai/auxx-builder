/**
 * The estimate seen from the PDF app (`ES-3`). The PDF app may not import `src/estimator`
 * (`nothing-imports-estimator`), so the router lends a loader of the Estimator's side
 * (`src/estimator/link-entry.ts`, over the library), loaded on first use as the sheet renderer of
 * `sheet-beside.ts` is. Three questions, structural types only:
 *
 * - **Books:** the cost books of the library with their assemblies and items.
 * - **Costs:** the lines of the estimates in the scope's projects that read it through their work
 *   items, with their sync state, for the Cost tile.
 * - **Auto-bind**: the project's work items made as lines in its Live estimates that no tab has
 *   open (an open one makes them itself), a project without an estimate getting one (TK9).
 * - **Workbook** (`WB-1` fills these): a project's bids, what each does with takeoff rows, and the
 *   bid-only writes, in the contract's types (`src/takeoff/contract`); `WB-2b`: the names of a
 *   bid's columns.
 *
 * Condition binding, its pricing resolution and preview, the condition-scoped takeoff sheets and
 * the estimates' rehoming onto a project went with `WE-6` (WE4, WE18).
 */
import type { EstimateBookCopies } from '../takeoff/contract/estimate-link'
import type { TakeoffFieldDefault, TakeoffTemplateField } from '../takeoff/contract/fields'
import type { TakeoffRead, TakeoffRowBids, TakeoffRowBidsRequest } from '../takeoff/contract/reader'
import type { TakeoffBidRef } from '../takeoff/contract/row'
import type { TakeoffBookTemplate, TakeoffTemplateFamily } from '../takeoff/contract/template'
import type {
  TemplateBookRecord,
  TemplateEdit,
  TemplateFamilyChange,
} from '../takeoff/contract/template-edits'
import type { TemplateBookTable } from '../takeoff/contract/work-item-edits'
import type { TakeoffWriteBackend } from '../takeoff/contract/write-port'

export type {
  EstimateBookCopies,
  EstimateHostCheck,
  EstimateRatioCheck,
  EstimateWorkItem,
  EstimateWorkItemCell,
  EstimateWorkItemHost,
  EstimateWorkItems,
} from '../takeoff/contract/estimate-link'

/** A field of an assembly (or a parameter of an item's formula) a takeoff can fill. */
export interface EstimateLinkVariable {
  /** Its id in the book, what a pricing links; absent from an older lender. */
  id?: string
  name: string
  /** Its estimating unit code (`sf`, `in`, `ea`). */
  unit: string
  /** `length`, `area`, `volume`, `count`, … (the unit's dimension). */
  dimension?: string
  /** The takeoff measure it reads where no kind says otherwise (`measure:`, its default's). */
  takeoffMeasure?: string
  /** The digitizer mode (`count`, `length`, `area`, …), a hint of the condition kind. */
  takeoffMode?: string
  /** It reads nothing of a takeoff: typed in the estimate, or a global's (F45). */
  typed?: true
}

/**
 * A field of an assembly as the PDF side reads it (`Assembly.fields`, `linkAssemblyFields`).
 * `default` is in the terms of the project's copy of the field: a length in mm, a choice's name, a
 * formula's text. `inBook`: a field of the book's list (`inBookList`), so `id` is its book field
 * id.
 */
export interface EstimateLinkAssemblyField {
  id: string
  name: string
  kind: 'choice' | 'number' | 'calculated'
  inBook: boolean
  unit?: string
  /** The unit's dimension (`length`, `area`, `volume`, `count`, …). */
  dimension?: string
  default?: TakeoffFieldDefault
  readsTakeoff?: true
  once?: true
  estimateOnly?: true
  global?: true
  hidden?: true
  takeoffMode?: string
  choices?: readonly { code: string; label: string }[]
}

/** An assembly of a cost book, as the Pricing page lists it. */
export interface EstimateLinkAssembly {
  /** Its id in the book. */
  id?: string
  code: string
  name: string
  unit: string
  /** Its fields, in order: all the PDF side reads of what it takes (F45). */
  fields?: readonly EstimateLinkAssemblyField[]
  variables: EstimateLinkVariable[]
  /** Variables a pass does not fill (Once): still linked, so never a broken link. */
  otherVariables?: { id: string; name: string }[]
  specs: {
    id?: string
    name: string
    choices: { code: string; label: string }[]
  }[]
  /**
   * Its Formulas list, shown with a condition's as one list (WB48): the assembly's fields with a
   * formula default (F14, `assemblyFormulasOf`), `id` the field's.
   */
  formulas?: { id?: string; name: string; formula: string; unit?: string }[]
  /** The book's field ids its sub-assemblies calculate (`A.DK` takes `A.DC`'s Cap soffit by a member). */
  memberFormulaFields?: string[]
  /** F14: the assembly's own defaults, by the book's field id (`Assembly.fields`). */
  fieldDefaults?: Record<string, TakeoffFieldDefault>
  /**
   * The defaults the book's template family priced by it gives, by the book's field id (a deck's
   * `Formed area`): what a family made from the assembly alone would lack. Absent: no family prices
   * it.
   */
  templateFamilyDefaults?: Record<string, TakeoffFieldDefault>
  /**
   * The condition kind (`area`, `linear`, `perimeter`, `count`) the variable taking its main
   * measure gives; absent: it suits no takeoff (New family from cost book… leaves it out).
   */
  takeoffKind?: string
  /** Its heading in the cost book picker: its book's classification ("FT Footings"). */
  group?: string
}

/** An item of a cost book. */
export interface EstimateLinkItem {
  /** Its id in the book. */
  id?: string
  code: string
  description: string
  unit: string
  variables: EstimateLinkVariable[]
  /** Its heading in the cost book picker: its book's classification ("03 Concrete"). */
  group?: string
}

/** A cost book of the library. */
export interface EstimateLinkBook {
  documentId: string
  name: string
  assemblies: EstimateLinkAssembly[]
  items: EstimateLinkItem[]
  /**
   * F14: the book's field list (`TakeoffTemplate.fields`), what its assemblies' fields name by id,
   * so the PDF side can make a project's linked copies (`PdfField.templateLink`).
   */
  fields?: TakeoffTemplateField[]
}

/** A line's sync state (E5): its drawing sources against the values the bid uses. */
export type EstimateLinkSyncState = 'inSync' | 'changed' | 'gone'

/** A line of an estimate that reads the PDF. */
export interface EstimateCostLine {
  lineId: string
  description: string
  unit: string
  quantity: number
  total: number
  /** The line's worst state over its passes from this PDF; null without one. */
  state: EstimateLinkSyncState | null
  /** The scope's markups its work item rows read. */
  markupIds: string[]
  /** The scope's conditions its work item rows read. */
  conditionIds: string[]
  /** Its category values ("Podium · 8000 psi"); '' when it is not split. */
  category: string
  /** Whether it counts in the bid total (an Exercise or Excluded line, an option, do not). */
  counted: boolean
}

/** An estimate of the PDF's Sets with its lines that read the PDF. */
export interface EstimateCostView {
  estimateId: string
  name: string
  setId: string
  currency: string
  /** The estimate's bid total. */
  total: number
  lines: EstimateCostLine[]
}

/** What auto-binding did for a PDF. */
/** How `autoBind` asks. */
export interface EstimateAutoBindOptions {
  /**
   * False: only the bids there are (the workbook, WB70, and a book change, WB73). A project with no
   * bid stays one: a bid is a person's act, and the Set's estimate (TK9) is the PDF app's. Such a
   * reach also takes Live bids' untouched copies to their books, and says so in `copies`.
   */
  make?: boolean
}

export interface EstimateAutoBindOutcome {
  /** Estimates made for projects that had none (TK9). */
  created: { estimateId: string; name: string; setId: string }[]
  /** Estimates written: the work items whose lines were made (by name) and the Live changes taken. */
  bound: { estimateId: string; name: string; workItems: string[]; accepted: number }[]
  /**
   * Estimates left alone, with why (open in a tab, which makes its lines itself; not writable; a
   * step refused, a project's new estimate among them).
   */
  left: { estimateId: string; name: string; reason: string }[]
  /** WB73: on a reach, what each bid did with the copies its books moved, said once per state. */
  copies: EstimateBookCopies[]
}

/**
 * What a takeoff scope id is: a PDF's library id (its Sets are those listing it) or a project's id
 * (a project's Sheets tab, its own takeoff). Absent: not known, both are asked.
 */
export type TakeoffScopeKind = 'document' | 'project'

/** How Add to the book landed (`takeoffAddFamily`). */
export type EstimateFamilyAdded =
  | { status: 'added'; bookName: string }
  | { status: 'requested'; requestId: string; bookName: string }

/** `takeoffChangeFamily`'s answer. */
export type EstimateFamilyChanged =
  | { status: 'changed'; bookName: string }
  | { status: 'requested'; requestId: string; bookName: string }

/** `takeoffBookEditing`'s answer. */
export interface EstimateBookEditing {
  bookName: string
  /** Why this person sends requests rather than edits (ED8); null: they edit it. */
  requestsOnly: string | null
  records: readonly TemplateBookRecord[]
  /** WE9: the book's lookup tables, for a work item's Priced by. Absent: none lent. */
  tables?: readonly TemplateBookTable[]
  /** The views an estimate can open on (WB64), for the template's Summary. */
  estimateViews: readonly { id: string; name: string }[]
}

/** `takeoffEditTemplate`'s answer: `unchanged`, the edit changes nothing. */
export type EstimateTemplateEdited =
  | { status: 'changed' | 'unchanged'; bookName: string }
  | { status: 'requested'; requestId: string; bookName: string }

/** A starter book a project can take a template from, none of it saved yet (WB71, WB81). */
export interface TakeoffTemplateStarter {
  starterId: string
  name: string
  trade?: string
}

/** A cost book made for a project (a starter's, or one Create a template fills). */
export type EstimateBookMade = { bookId: string; bookName: string } | { refusal: string }

/** A value the sample project adds to a template set. */
export interface EstimateSampleValue {
  setId: string
  name: string
  color?: string
  properties?: Readonly<Record<string, number>>
}

/** The sample project's job, as the Estimator's seed holds it: plain data, template ids throughout. */
export interface EstimateSampleSeed {
  name: string
  pdfName: string
  pages: readonly { id: string; label: string }[]
  values: readonly EstimateSampleValue[]
  zones: readonly {
    id: string
    setId: string
    pageId: string
    name: string
    rect: readonly [number, number, number, number]
  }[]
  conditions: readonly {
    id: string
    name: string
    kind: 'count' | 'area' | 'linear'
    familyId: string
    inputs?: Readonly<Record<string, number | string | boolean>>
    categoryDefaults?: Readonly<Record<string, string>>
    countSizeIn?: { width: number; length: number }
    hostConditionId?: string
    fixture: boolean
  }[]
  objects: readonly {
    id: string
    conditionId: string
    pageId: string
    point?: { x: number; y: number }
    rect?: readonly [number, number, number, number]
    holes?: readonly {
      rect: readonly [number, number, number, number]
      /** Its value of the book's holes field, by choice name. */
      holeType?: string
    }[]
    run?: readonly [{ x: number; y: number }, { x: number; y: number }]
    categories?: Readonly<Record<string, string>>
    levels?: readonly string[]
    inputs?: Readonly<Record<string, number | string | boolean>>
    templateEdge?: boolean
  }[]
  templateEdge: { value: string }
  roles: { set: string; exercise: string; excluded: string }
  projectType: string
}

/** The sample's book, saved, and its seed. */
export interface EstimateLinkSample {
  bookId: string
  seed: EstimateSampleSeed
}

/** What the Estimator lends the PDF app. */
export interface EstimateLinkSource {
  books(): Promise<EstimateLinkBook[]>
  /**
   * A new concrete book, saved, and the sample project's seed. The PDF app makes the rest, then
   * calls `finishSampleBid` with what auto-binding made.
   */
  sampleProject?(): Promise<EstimateLinkSample>
  /** The project type and the Scope roles on the sample's bid, as an estimator sets them. */
  finishSampleBid?(projectId: string, seed: EstimateSampleSeed): Promise<void>
  /** The estimates of the Sets that hold `documentId`, with their lines that read it. */
  costs(documentId: string, kind?: TakeoffScopeKind): Promise<EstimateCostView[]>
  /** The project's work items made as lines in its closed Live estimates (one call at a time). */
  autoBind(
    documentId: string,
    kind?: TakeoffScopeKind,
    options?: EstimateAutoBindOptions,
  ): Promise<EstimateAutoBindOutcome>
  /**
   * The $ effect of accepting each line's pending Source changes (E5), by line id: how much the
   * line's cost would move, and the bid total with them; a line with no pending change is left out.
   */
  lineEffects?(estimateId: string, lineIds: readonly string[]): Promise<EstimateLineEffect[]>
  /**
   * The project overview's estimate row: the bid total with its live sources and the source changes
   * waiting to be accepted (E5); null when the estimate cannot be read.
   */
  overview?(estimateId: string): Promise<EstimateOverview | null>
  /**
   * An empty Live estimate of `name`, priced from book `bookId`, listed in project `projectId`; the
   * refusal, or null.
   */
  createProjectEstimate?(
    projectId: string,
    request: { bookId: string; name: string },
  ): Promise<string | null>
  /** The project's estimates, empty with none (`TakeoffSummary.bids`). */
  takeoffBids?(projectId: string): Promise<TakeoffBidRef[]>
  /** One bid's side of some rows (`TakeoffReader.rowBids`). */
  takeoffRowBids?(request: TakeoffRowBidsRequest): Promise<TakeoffRead<TakeoffRowBids>>
  /** The bid scope's writes (`Pass.excluded`), the port's bid backend. */
  takeoffBidWrites?: TakeoffWriteBackend
  /** The names of a bid's variables and members on lines `lineIds`, for the columns. */
  takeoffBidColumns?(bidId: string, lineIds: readonly string[]): Promise<EstimateBidColumns | null>
  /** A book's takeoff template as saved now; null: no such book, or it cannot be read. */
  takeoffBookTemplate?(bookId: string): Promise<TakeoffBookTemplate | null>
  /**
   * Add to the book. The family lands in the book's template, or, where the book takes requests,
   * goes to its editors as a change request and the book stays as it was.
   */
  takeoffAddFamily?(request: {
    bookId: string
    addition: {
      id: string
      parentId: string
      family: TakeoffTemplateFamily
      /** takeoff-fields.md F15: the project fields the family brings up to the book. */
      fields?: readonly TakeoffTemplateField[]
    }
    note?: string
  }): Promise<EstimateFamilyAdded | { refusal: string }>
  /**
   * What the workbook's Inspector needs of a book: what can price a family, and whether this person
   * edits it or sends requests (ED8). Null: it cannot be read.
   */
  takeoffBookEditing?(bookId: string): Promise<EstimateBookEditing | null>
  /**
   * WB71 (ED8): any edit of the template from a project, by the Takeoff template screen's own edits,
   * checked as the book's history checks them; or, where the book takes requests, what it comes to
   * goes to its editors and the book stays as it was.
   */
  takeoffEditTemplate?(request: {
    bookId: string
    edit: TemplateEdit
    note?: string
  }): Promise<EstimateTemplateEdited | { refusal: string }>
  /**
   * A lookup table of the book saved from a work item's panel (its cells, bands and axes, or a new
   * table), with `edit` of the template in the same step when given; checked and landed as
   * `takeoffEditTemplate` is, or a change request where the book takes requests (ED8).
   */
  takeoffSaveTable?(request: {
    bookId: string
    table: TemplateBookTable
    edit?: TemplateEdit
    note?: string
  }): Promise<EstimateTemplateEdited | { refusal: string }>
  /** WB71: the book's trade from the template screen; editors only. */
  takeoffSetTrade?(request: {
    bookId: string
    trade: string
  }): Promise<{ ok: true } | { refusal: string }>
  /** WB71, WB81: the starters with a takeoff template. */
  takeoffStarters?(): Promise<readonly TakeoffTemplateStarter[]>
  /** WB71: a starter's template as a preview reads it, nothing saved. Null: no such starter. */
  takeoffStarterTemplate?(starterId: string): Promise<TakeoffBookTemplate | null>
  /** WB71: a new cost book from a starter, under a free name, saved in the library. */
  takeoffBookFromStarter?(starterId: string): Promise<EstimateBookMade>
  /** WB71: a new empty cost book, for Create a template from this project. */
  takeoffNewBook?(request: { name: string; trade?: string }): Promise<EstimateBookMade>
  /**
   * A family's setup changes in the book's template, or, where the book takes requests, goes to its
   * editors and the book stays as it was. A book change: bids take it by what their copies are to
   * their base (WB73, `book-changes.ts`).
   */
  takeoffChangeFamily?(request: {
    bookId: string
    change: TemplateFamilyChange
    note?: string
  }): Promise<EstimateFamilyChanged | { refusal: string }>
  /**
   * What each `variants` port does to each of the project's bids, beyond `base`, the same read with
   * the project as it is. Each port answers as the project would with a template change accepted,
   * so the effect is the path the change will take.
   */
  takeoffTemplateEffects?(request: {
    projectId: string
    base: EstimateQuantityPort
    variants: readonly { key: string; port: EstimateQuantityPort }[]
  }): Promise<EstimateTemplateEffects[]>
  /**
   * What each bid of the project does if `changes` are made, before they are, by the bid's own
   * reads and accept on copies. Writes nothing.
   */
  takeoffMoveEffects?(request: {
    projectId: string
    changes: readonly EstimateTakeoffChange[]
    /** Hand rows the move takes to another condition: id → the condition. */
    handRows?: Readonly<Record<string, string>>
  }): Promise<TakeoffMoveEffect[] | { refusal: string }>
  /**
   * Add to project (`rekeyWorkItemPasses`): the work-item passes and markup reads of the project's
   * estimates naming `markupIds` on scope `from` move onto `to` (conditions through `idMap`), each
   * estimate written where no tab has it open; one open, or whose write is refused, is reported in
   * `left`. Undone with `from` and `to` swapped.
   */
  rekeyProjectRows?(rekey: EstimateRowRekey): Promise<EstimateRowRekeyOutcome>
  /** The project's estimates open in a tab (or not known to be closed), by name. */
  estimatesOpen?(projectId: string): Promise<string[]>
}

/** What `rekeyProjectRows` moves: one PDF's rows between its scope and its project's. */
export interface EstimateRowRekey {
  projectId: string
  from: string
  to: string
  markupIds: readonly string[]
  /** Condition id → the id it becomes; absent ids stay. */
  idMap?: Readonly<Record<string, string>>
}

/** What `rekeyProjectRows` did: the estimates written, and those left. */
export interface EstimateRowRekeyOutcome {
  moved: { estimateId: string; name: string; moved: number }[]
  left: { estimateId: string; name: string; reason: string }[]
}

/**
 * `AgentTakeoffChange`, as carried: a takeoff edit not made yet, whose documents the reader never
 * sees. The shell may not import the quantity port's types (`src/agent/core/quantities.ts`): the PDF
 * app hands these in and the Estimator's side reads them with their full types.
 */
export interface EstimateTakeoffChange {
  scopeId: string
  mutate(candidate: unknown, base: unknown): void
}

/** The port a template change's effect is read through (`LivePort`, as carried). */
export interface EstimateQuantityPort {
  markupParts(host: never, request: never): unknown
  condition(host: never, request: never): unknown
  conditions(host: never, request: never): unknown
  modelRows(host: never, request: never): unknown
  elements?(host: never, request: never): unknown
}

/** A template change's effects on one bid (`takeoffTemplateEffects`). */
export interface EstimateTemplateEffects {
  bidId: string
  name: string
  state: 'live' | 'frozen'
  currency: string
  /** It reads a PDF of the project, which takes a project's change when it is next opened. */
  readsPdf: boolean
  /** By variant: the total's move (null: not known), the changes raised, those that wait. */
  effects: Record<string, { delta: number | null; changes: number; held: number }>
}

/** One bid's $ effect of a move (`takeoffMoveEffects`). */
export type TakeoffMoveEffect = {
  bidId: string
  name: string
  currency: string
} & (
  | {
      now: number
      after: number
      effect: number
      /** `live`: the bid takes it on arrival. `queued`: it waits in Source changes. */
      arrives: 'live' | 'queued'
      changes: number
    }
  | { unknown: string }
)

/** The names of a bid's columns: `TakeoffRowBid` keys its values by variable and member id. */
export interface EstimateBidColumns {
  variables: { id: string; name: string; unit?: string }[]
  /** The assemblies' Formulas by name; `text` is each line's text. */
  formulas?: { id: string; name: string; unit?: string; text: Record<string, string> }[]
  members: { id: string; name: string; unit?: string }[]
}

/** What accepting a line's Source changes would do to the money (`lineEffects`). */
export interface EstimateLineEffect {
  lineId: string
  /** The change of the line's cost. */
  line: number
  /** The change of the bid total. */
  total: number
  currency: string
  /** Pending changes of the line. */
  changes: number
}

/** An estimate as the project overview shows it. */
export interface EstimateOverview {
  total: number
  currency: string
  /** Source changes not yet accepted (changed, gone, added) and work-item lines waiting. */
  pendingChanges: number
  /** Frozen at an issued revision (TK20); changes wait in Review. */
  frozen: boolean
  /** Labor is priced from a composite rate, not a book's list. */
  compositeRate: boolean
}

let loader: (() => Promise<EstimateLinkSource>) | null = null
let loaded: Promise<EstimateLinkSource> | null = null

/** Lends the link's loader; returns the unregistration. */
export function registerEstimateLinkSource(load: () => Promise<EstimateLinkSource>): () => void {
  loader = load
  loaded = null
  return () => {
    if (loader !== load) return
    loader = null
    loaded = null
  }
}

/** The link, loaded on first use; null when none is lent (no Estimator on this target). */
export function estimateLinkSource(): Promise<EstimateLinkSource> | null {
  if (!loader) return null
  const load = loader
  loaded ??= load().catch((error: unknown) => {
    loaded = null
    throw error
  })
  return loaded
}

/** Whether a link is lent (the PDF app shows pricing only then). */
export const hasEstimateLinkSource = (): boolean => loader !== null
