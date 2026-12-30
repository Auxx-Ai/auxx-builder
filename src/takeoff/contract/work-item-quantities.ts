/**
 * The seam between the workbook's work items and the estimate. The workbook's rows are built by the
 * workbook reader (`createTakeoffReader`, `src/takeoff/reader.ts`), which reads the project from
 * the library, and the Estimator's core may not. So the reading is **lent** to the estimator, as
 * hand rows are (`lendTakeoffRecord`): `src/takeoff/work-item-quantities.ts` (`we-2b`) builds
 * `WorkItemQuantities` from the reader with `takeoffWorkItemRows` (`work-items.ts`), and the
 * estimator's `lendWorkItemQuantities` (`src/estimator/link/work-items/port.ts`) takes it where the
 * reader lives. The types sit here so both sides may import them.
 *
 * Pure types, and imports only other `contract/` files.
 */
import type { TakeoffRowId } from './row'

/** A project's work items with their rows, no bid (WE7), as the estimate reads them. */
export interface WorkItemQuantities {
  projectId: string
  /** Changes whenever any row, field or work item of the project changes (the elements' revisions). */
  revisionId: string
  workItems: readonly WorkItemRead[]
  /** Some scope could not be read: what is read is shown, nothing is taken Live (as `partial`). */
  partial?: string
  /**
   * The category fields the rows hold, what an estimate makes its category sets from (as
   * `partCategories` does for a condition's parts): the choice fields that split rows and those a
   * work item splits lines by. Absent: none read.
   */
  categories?: readonly WorkItemCategoryField[]
}

/** A category field of the project (a choice field, a zone set's column). */
export interface WorkItemCategoryField {
  /** The key of `WorkItemRowRead.fields` holding a row's value: the book field id, else the project's. */
  key: string
  /** The field's name: the estimate's set of that name (TK9). */
  name: string
  /** Its project field ids (what `WorkItemRead.splitLinesBy` names). */
  fieldIds: readonly string[]
  /** Each value's "Labor factor" property, by value name: a new value's starting factor (TK13). */
  laborFactors?: Readonly<Record<string, number>>
}

/** One work item on one tab (`TakeoffWorkItemRows` of that tab, flattened with its tab). */
export interface WorkItemRead {
  /** The project's field id (the first of `TakeoffWorkItemField.fieldIds`). */
  id: string
  templateId?: string
  name: string
  /**
   * The estimating unit its rows' `quantity` is given in: the field's `unit` where set, else the
   * default unit of its `quantity` kind in the project's unit system (`we-2b` converts the stored
   * numbers, mm / mm² / mm³ / count, into it).
   */
  unit: string
  /**
   * WE9, from `TakeoffWorkItemOnRows.pricedBy`: `bookId` (else the field's `templateLink.bookId`)
   * and `recordId`; null: it names nothing (screen B: a line with a quantity and no price).
   */
  pricedBy:
    | { kind: 'item'; bookId: string; itemId: string; name: string }
    | { kind: 'table'; bookId: string; tableId: string; name: string }
    | null
  /** The book the line's records are copied from: `pricedBy.bookId`, else the template's. */
  bookId: string
  /** `TakeoffWorkItemOnRows.splitLinesBy` (project field ids, or `LEVELS_FIELD_ID`). */
  splitLinesBy: readonly string[]
  tab: WorkItemTabRead
  /** Its place among the tab's work items (`groupWorkItemFields` order), for line order. */
  order: number
  rows: readonly WorkItemRowRead[]
  /**
   * `TakeoffWorkItemRows.blank` (rows whose formula left the quantity blank, WB77, an error), each
   * with the row's `label` and why, which the reader adds (WE-1 gives the row ids only).
   */
  blank: readonly { rowId: TakeoffRowId; label: string; reason: string }[]
}

export interface WorkItemRowRead {
  rowId: TakeoffRowId
  /** The takeoff scope id (a pass's `documentId`): the row's `source.scope.id`. */
  scopeId: string
  /** From the row's `source`: `measured` gives `markupId`, `hand` gives `handRowId`. */
  markupId?: string
  handRowId?: string
  conditionId: string
  /** `TakeoffRow.label`: "S-201 · Level 3 deck". */
  label: string
  /** In `WorkItemRead.unit`; never 0 (WE27). */
  quantity: number
  /** `TakeoffWorkItemRow.splitValues`: Split lines by field id → value, null "(No value)". */
  splitValues: Readonly<Record<string, string | null>>
  /**
   * WE30, `TakeoffWorkItemRow.costUnder`: the element (`TakeoffElement.id`) the row's cost sits
   * under: its own family's element (Cost under this tab, `elementOf`), or its Built on host's.
   */
  costUnder: string
  /**
   * The record the row is classed as, so its line takes the class the assemblies give it: its
   * family's class record (`PdfConditionFamily.classRecord`, copied from the book's template
   * family, `TakeoffTemplateFamily.classRecord`; the nearest giving one wins), a hosted row's its
   * host condition's family's, on whose line the assemblies price it (WE36). The estimator reads
   * the record's `class` in book `bookId` (an assembly's Element and Structure, as `price.ts`
   * `classOf` starts from). Not a pricing. Absent: no family of the row gives one, and the line
   * takes its tab's element. (`pricedAs` until `WE-5`, read from the condition's Pricing.)
   */
  classRecord?: WorkItemClassRecord
  /**
   * WE30: the Built on value whose host `costUnder` is, when the row's cost sits under a host: the
   * Cost under field (its book field id, `templateId`, where the project's is a copy of one; its
   * project id) and the choice's name. The line's Element is then the host's (the book's
   * `in-<choice id>` field, CTF12, gates the member classed with it) in place of the record's;
   * every other class value stays the record's. Absent: the cost sits under the row's own tab.
   */
  costUnderHost?: { templateId?: string; fieldId: string; choice: string }
  /**
   * The values a table's axes read, from `TakeoffWorkItemRow.fields`, keyed by the **book** field id
   * (`TakeoffRowField.templateId`; table axes are book field ids, MC1), else the project's: a choice
   * its name, tags their names, a number in its stored unit (mm for a length), yes/no a boolean;
   * null: no value.
   */
  fields: Readonly<Record<string, string | number | boolean | readonly string[] | null>>
}

/**
 * The record a row is classed as (`WorkItemRowRead.classRecord`; `AgentClassRecord`): by its code,
 * and by id once resolved.
 */
export interface WorkItemClassRecord {
  bookId: string
  /** The assembly's code in the book; absent with `itemCode`. */
  assemblyCode?: string
  /** The item's code; absent with `assemblyCode`. */
  itemCode?: string
  /** The record's id in the book; absent: not resolved yet. */
  recordId?: string
}

export interface WorkItemTabRead {
  /** `TakeoffElement.id` (a template group id). */
  id: string
  name: string
  order: number
}

/** Reads a project's work item quantities; null: no project; rejects when it cannot be read. */
export type WorkItemQuantitiesReader = (projectId: string) => Promise<WorkItemQuantities | null>
