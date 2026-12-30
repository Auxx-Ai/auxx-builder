/**
 * The workbook template (delivery brief, "Contracts" 6): the workbook with the job taken out, one
 * per cost book, so one per trade. One family tree, not a list of tabs beside a list of families: a
 * top-level group is a tab and holds its columns and summary block; a family holds shared setup; a
 * condition lives in the project and is not here (WB20).
 *
 * `WB-T1` saves this on the cost book (`takeoffTemplate`, with the book's trade beside it) and reads
 * it live. So it is plain JSON, and a list's order is its order on screen. Like every contract it
 * imports nothing of `src`: shapes the PDF app keeps are copied, and a test holds them equal.
 *
 * **Ids.** The book holds what it names, so a template names assemblies and fields by id from the
 * start (`WB-9`'s pass is for a project's copy only). A field and its choices keep their template
 * ids when applied (`PdfField.templateLink`), which is what makes a reference hold across PDFs,
 * where a field's own id differs, and keeps two trades that share a name apart (WB44). A project's
 * own field or choice has no template id and applies to that project only.
 *
 * Nothing here names a trade (WB4): every label is the company's record.
 */
import type {
  TakeoffDrawnAs,
  TakeoffFieldDefault,
  TakeoffTemplateField,
  TakeoffTemplateId,
  TakeoffTemplateRef,
} from './fields'

export type { TakeoffTemplateId, TakeoffTemplateRef } from './fields'

/** What a project's copy (a folder, a set) keeps of where it came from. */
export interface TakeoffTemplateLink {
  bookId: string
  templateId: TakeoffTemplateId
}

/** How a family is measured, shown as sentences (WB47, WB48, WB57). `WB-T12`'s. */
export interface TakeoffTemplateRules {
  /** As `PdfMeasurementType.measureTo`; absent: the inside face. */
  measureTo?: 'inside' | 'centerline' | 'outside'
  /** The fields the drawing uses, by template field id: "Draw the band from: Thickness". */
  drawFrom?: {
    band?: TakeoffTemplateId
    countWidth?: TakeoffTemplateId
    countLength?: TakeoffTemplateId
    slope?: TakeoffTemplateId
  }
}

/**
 * WE30, WE8 (cost book 36): the book record whose class the work-item lines of a family's rows take
 * (`WorkItemRowRead.classRecord`): an assembly's Element and Structure, or its member's where the
 * member prices the line's item, as `price.ts` `classOf` reads them. It is not a pricing: it prices
 * nothing, reads no field and splits no line. `name` is the record's code; the book is the
 * template's own. Carried from the old `pricing.record` by cost book 36.
 */
export type TakeoffTemplateClassRecord = TakeoffTemplateRef & { kind: 'assembly' | 'item' }

/**
 * A family's shared setup; a condition inherits it, marked, and can add or override (WB49). Each
 * field is optional because families nest and the nearest that gives it wins (CF2).
 */
export interface TakeoffTemplateFamilySetup {
  drawnAs?: TakeoffDrawnAs
  /**
   * WE23 (cost book 36): the family's conditions are extras ("Decks › Extras"), and so are those of
   * the families under it. Copied to the project's folder family on Apply
   * (`PdfConditionFamily.extra`). Absent: not marked here.
   */
  extra?: true
  /**
   * What the family's rows are classed as in an estimate (`TakeoffTemplateClassRecord`); the
   * nearest family giving one wins. Copied to the project's folder family on Apply, with the
   * template's book (`PdfConditionFamily.classRecord`). Absent: the rows take their tab's element.
   */
  classRecord?: TakeoffTemplateClassRecord
  rules?: TakeoffTemplateRules
  /**
   * takeoff-fields.md F4, F14 (phase 0 contract; stream I): the family's default of each book
   * field, by template field id. It replaced the families' inputs, Formulas and category defaults
   * (gone with cost book 37).
   */
  fieldDefaults?: Readonly<Record<TakeoffTemplateId, TakeoffFieldDefault>>
  /**
   * takeoff-sloped-and-volumes.md VF28: the length fields, by template field id, a new area of the
   * family's conditions starts with on Varies. Absent: none; never empty.
   */
  fieldVaryingDefaults?: readonly TakeoffTemplateId[]
  /**
   * takeoff-sloped-and-volumes.md VF42, takeoff-fields.md F19: the number and length fields, by
   * template field id, the family's conditions show in the bar. Absent: the rule of the constant
   * defaults; never empty.
   */
  barFields?: readonly TakeoffTemplateId[]
}

/** A family of the tree, under a group or under a family (Decks › Extras › Screeds). */
export interface TakeoffTemplateFamily extends TakeoffTemplateFamilySetup {
  id: TakeoffTemplateId
  name: string
  families: readonly TakeoffTemplateFamily[]
}

/**
 * A column a tab can show (WB16, WB20). It chooses from what the tab's families read and adds no
 * value of its own. A measure goes by name: the drawing supplies it, so the book holds no record.
 */
export type TakeoffTemplateColumn =
  | { kind: 'measure'; measure: string }
  /** An assembly's Formulas row (WB48). */
  | { kind: 'formula'; formula: TakeoffTemplateRef }
  /** An assembly member's quantity. */
  | { kind: 'workItem'; workItem: TakeoffTemplateRef }
  /**
   * takeoff-fields.md F20 (stream J): a field of the book's list (`TakeoffTemplate.fields`), by its
   * template id, or an assembly's own row, which the list does not hold, matched by its name. It took
   * the place of the `category` and `input` columns (gone with cost book 37).
   */
  | { kind: 'field'; field: TakeoffTemplateRef }

/** A tab's columns. A person's own layout sits on top (WB16). */
export interface TakeoffTemplateColumns {
  /** Shown first, in this order; the rest follow. */
  order: readonly TakeoffTemplateColumn[]
  hidden: readonly TakeoffTemplateColumn[]
}

/** The tab's summary block: work items totalled across a choice field, with their check. */
export interface TakeoffTemplateSummaryBlock {
  /** The choice field across the top (F14: by its template id); absent: the project's first. */
  set?: TakeoffTemplateRef
  /** Absent: every work item of the tab's families. */
  workItems?: readonly TakeoffTemplateRef[]
}

/** A top-level group, which is a tab. It needs no assembly: its families hold the setup (WB20). */
export interface TakeoffTemplateGroup {
  /** Also `TakeoffElement.id`. */
  id: TakeoffTemplateId
  name: string
  columns: TakeoffTemplateColumns
  summaryBlock: TakeoffTemplateSummaryBlock
  families: readonly TakeoffTemplateFamily[]
  /**
   * takeoff-fields.md F20 (phase 0 contract; stream J): the field columns this tab hides, by template
   * field id; every other field its families use shows. A project's tab copies it
   * (`PdfTakeoffFolder.hiddenFields`). Absent: none hidden.
   */
  hiddenFields?: readonly TakeoffTemplateId[]
}

/**
 * The rows or columns of a saved table: a choice field of the book's list (F14: a former category
 * set's id is its field's). A choice input's axis went with cost book 37.
 */
export type TakeoffTemplateAxis = { kind: 'set'; set: TakeoffTemplateRef }

/** A summary table the company defines (ids where the book holds one). */
export interface TakeoffTemplateTable {
  id: TakeoffTemplateId
  label: string
  value: { kind: 'workItem'; workItem: TakeoffTemplateRef } | { kind: 'measure'; measure: string }
  rows: { kind: 'element' } | { kind: 'condition' } | TakeoffTemplateAxis
  /** Absent: a total column only. */
  columns?: TakeoffTemplateAxis
}

/** What a total's name stands for (`TakeoffTemplateTotal.refs`): a template id behind it. */
export interface TakeoffTemplateTotalRef {
  kind: 'family' | 'tab' | 'field' | 'value' | 'total'
  name: string
  id: TakeoffTemplateId
  /** `value` only: the template field it is a choice of. */
  fieldId?: TakeoffTemplateId
}

/**
 * A job total the book offers: added up from the drawing, and no field (PO17). A project holds a
 * linked copy (`ProjectTakeoffTotal`).
 */
export interface TakeoffTemplateTotal {
  id: TakeoffTemplateId
  name: string
  /** `[Measure or field | Filter = a, b]`, shared with the estimate's syntax (`total-formula.ts`). */
  formula: string
  /** The unit picked; absent: the default of its kind and the system. */
  unit?: string
  /** Whether a project's Summary lists it unless the project says otherwise (PO19). */
  shown: boolean
  /** The ids behind the formula's names, so a rename carries. Present only with at least one. */
  refs?: readonly TakeoffTemplateTotalRef[]
}

/** The Summary tab's layout. Element order is the groups' order. */
export interface TakeoffTemplateSummary {
  /** Absent: imperial. */
  unitSystem?: 'imperial' | 'metric'
  /** The book's totals, in order (PO19). Present only with at least one. */
  totals?: readonly TakeoffTemplateTotal[]
}

export interface TakeoffTemplate {
  /** The tree. Their order is the tabs' order. */
  groups: readonly TakeoffTemplateGroup[]
  /**
   * takeoff-fields.md F14 (phase 0 contract; stream I): the book's field list, in order. Projects
   * hold linked copies (`PdfField.templateLink`). It replaced the category sets and the families'
   * inputs and formulas (gone with cost book 37). Absent: none.
   */
  fields?: readonly TakeoffTemplateField[]
  tables: readonly TakeoffTemplateTable[]
  summary: TakeoffTemplateSummary
  /**
   * WB64: the view an estimate opens on, by id (a starter's, as `starter:phase`). Absent, or an id
   * no longer found: the first view, All details.
   */
  estimateView?: string
  /**
   * WE20, WE31 (cost book 36, no step of its own): typed lines a project's new estimate starts
   * with, such as a quantity counted once. Present only with at least one.
   */
  startLines?: readonly TakeoffStartLine[]
}

/**
 * A typed line a project's new estimate starts with (`TakeoffTemplate.startLines`): priced by an
 * item of the book, shipped empty (WE20) or reading one of the book's totals (WE31).
 */
export interface TakeoffStartLine {
  /** Also the estimate line's id, so a line is added once. */
  id: TakeoffTemplateId
  /** An item of the book (a book record: kept when the template takes new ids). */
  itemId: string
  description?: string
  /** A book total's id (`TakeoffTemplate.summary.totals`): the line reads it. */
  readsTotal?: TakeoffTemplateId
}

/** What a book with no template shows (an older book has none). */
export const EMPTY_TAKEOFF_TEMPLATE: TakeoffTemplate = Object.freeze({
  groups: Object.freeze([]),
  tables: Object.freeze([]),
  summary: Object.freeze({}),
})

/** A template as a project reads it, with its book. */
export interface TakeoffBookTemplate {
  bookId: string
  bookName: string
  /** The book's trade, which the workbook groups by (WB44). */
  trade?: string
  /** The book's `revisionId`. */
  revision: string
  template: TakeoffTemplate
  /**
   * The book's length fields by `bookFieldUnitKey`, read with it and never saved: the unit a field
   * shows in, as the assembly reads it. Absent or missing: the template's unit system.
   */
  lengthUnits?: Readonly<Record<string, TakeoffLengthUnit>>
  /**
   * WE7: the names of what can price a work item, read with the book and never saved, so a Priced
   * by is put into words by name, never by id (`withPricedByNames`). Absent: not read.
   */
  pricedByNames?: TakeoffPricedByNames
}

/** The book's lookup tables and items by id, as a work item's Priced by names them (WE7, WE9). */
export interface TakeoffPricedByNames {
  /** A table's name, and the template field ids it reads down and across (its axes). */
  tables: Readonly<Record<string, { name: string; fields: readonly string[] }>>
  /** An item's code and its name (the description). */
  items: Readonly<Record<string, { code: string; name: string }>>
}

/** A length unit of a book: its code and how long it is. */
export interface TakeoffLengthUnit {
  code: string
  metres: number
  system?: 'imperial' | 'metric'
}

/**
 * How `src/takeoff/` reads a project's templates with no book import. `WB-T1` reads the book,
 * `WB-T3` the project's picks, `WB-T4` the tabs.
 */
export interface TakeoffTemplatePort {
  /** One per trade (WB36), live. Empty: a template-free project (WB39). */
  projectTemplates(projectId: string): Promise<readonly TakeoffBookTemplate[]>
  /** Calls `listener` when a book or a project's picks may have changed. */
  subscribe(listener: () => void): () => void
}

/** Reads as a template-free project. */
export const NO_TAKEOFF_TEMPLATES: TakeoffTemplatePort = {
  projectTemplates: async () => [],
  subscribe: () => () => {},
}

/** How many tabs and families a template holds, its nested families counted. */
export interface TakeoffTemplateCounts {
  tabs: number
  families: number
}

/** A template's own totals (what it holds, not what is new to a project). */
export function takeoffTemplateCounts(
  template: Pick<TakeoffTemplate, 'groups'>,
): TakeoffTemplateCounts {
  const under = (families: readonly TakeoffTemplateFamily[]): number =>
    families.reduce((sum, family) => sum + 1 + under(family.families), 0)
  return {
    tabs: template.groups.length,
    families: template.groups.reduce((sum, group) => sum + under(group.families), 0),
  }
}

/** What a project's rule of one template per trade reads of a book (WB36). */
interface TradeOfBook {
  bookId: string
  bookName: string
  trade?: string
}

/**
 * The refusal of a template whose trade another book of the project holds, or null (WB36). A book
 * with no trade has none to clash on. The apply refuses by it and the picker shows it first.
 */
export function oneTemplatePerTradeRefusal(
  book: Pick<TradeOfBook, 'trade'> & { bookId?: string },
  picked: readonly TradeOfBook[],
): string | null {
  const fold = (text: string | undefined) => (text ?? '').trim().toLowerCase()
  if (!fold(book.trade)) return null
  const rival = picked.find(
    (other) => other.bookId !== book.bookId && fold(other.trade) === fold(book.trade),
  )
  return rival
    ? `This project already uses ${rival.bookName} for ${book.trade?.trim()}: one template per trade.`
    : null
}
