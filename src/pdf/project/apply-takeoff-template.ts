/**
 * Applying a cost book's takeoff template to a project. Tabs, columns and layout are read live from
 * the book (WB24); what lands here is the project's own copy, so the sidebar and the workbook
 * agree: the groups and families as folders of `ProjectDocument.takeoff`, the book's fields as its
 * fields. Member PDFs take them through the usual resolve, and no PDF is read here, so a source
 * member never is (WB25).
 *
 * **Matching.** Every copy keeps its link (`templateLink`; `templateId` on a field's choices) and is
 * found by it, never by name, so applying again adds only what is missing and two trades never merge. A project keeps one
 * template per trade, trades compared folded; a book with no trade has none to clash on. Names
 * stay unique in a project, because a value's identity and much else read them: a copy whose name
 * is taken lands with its trade in brackets, "Walls (Drywall)". The book's own name stays with the
 * book, for `WB-T4` to show by id. A field's bracket shows, and the preview says so; a
 * family's is display only (`family-label.ts`, WB75), so it reads as the book calls it.
 *
 * **A copy of a family gives no pricing (WE8).** What it carries of the book's records is the class
 * its work-item lines take (`classRecord`, WE30): the record's code with its id beside it, as the
 * book names it. An Extras family keeps its mark (`extra`, WE23).
 *
 * **Existing work (WB72).** A family of the project with nothing set on it, not priced yet (WB75),
 * named as a family of the template is a match: its conditions can go into that family, and the ones
 * not in any match stay on Unsorted. A person unticks what they do not want; what stays ticked moves
 * in the Apply's own step, by the move that keeps a condition's sizes
 * (`moveConditionsToFamilyMutation`, WB69), so no quantity changes. A template applied with no word
 * on moves (a project just made, the agent) moves nothing. A template's family that gives nothing is
 * no match: it would only swap one unpriced family for another. The family a match empties stays
 * saved and is not drawn beside the one that took its conditions (`familyTree`). The conditions a
 * member PDF holds itself are not read here (WB25): they stay on Unsorted, with the Family dropdown.
 *
 * **Every default lands.** Nothing existing is edited: no folder, condition, value or
 * `costBookIds`, and a new folder holds no condition. But what the book gives lands whole, on a
 * project with work as on one without: a new field's own default, which reaches every object of the
 * families the field reaches (F5 level 7), and what a choice a re-apply adds brings (F7). Work
 * items read those defaults, so holding one back (WB72 as first built) blanked every line that read
 * it. A family that was here before the Apply and that a new default reaches can therefore change
 * its quantities: `familiesWithNewDefaults` names them, for the preview to say so. `waits` keeps
 * only what cannot land: a choice whose name the project's own choice holds. A later apply does not
 * refresh what is there, and keeps the revision last accepted: `template-changes.ts` lists what
 * differs and brings it in once accepted.
 *
 * **Used by (TK28, TK29; U1, U2).** A field's list, and a choice's, names the template's tabs and
 * families, and its copy names their folders, found by link once they have landed. It lands with a
 * new field only: a project may change its copy's list (F15), and a later apply leaves that alone.
 * What a choice brings (F7) names the book's fields and lands under their copies' ids.
 *
 * **A project's own field the book took** (Add to the book, F15) went up under its own id, so a
 * field of that id with no link is adopted, as a folder is.
 *
 * `planTakeoffTemplate` is pure; the two functions below it run over the project's one history.
 */
import { PDF_FORMULA_QUANTITIES, type PdfFormulaQuantity } from '../model/measurement-type'
import type { ProjectTakeoffTemplate } from '../../persistence/project-document'
import { type ProjectDocument, reviseProjectDocument } from '../../persistence/project-document'
import type { SetEditor } from '../../persistence/set-editor'
import type {
  TakeoffTemplateLanding,
  TakeoffTemplateMatch,
  TakeoffTemplatePreview,
  TakeoffTemplateWait,
} from '../../platform/project-mode'
import type { EstimateLinkBook, EstimateLinkSource } from '../../shell/estimate-link'
import type {
  ProjectTakeoffTotal,
  TakeoffTotalFromBook,
  TakeoffTotalRef,
} from '../../project-records/takeoff-totals'
import type {
  TakeoffBookTemplate,
  TakeoffTemplateFamily,
  TakeoffTemplateLink,
  TakeoffTemplateTotal,
} from '../../takeoff/contract/template'
import { oneTemplatePerTradeRefusal } from '../../takeoff/contract/template'
import type {
  TakeoffFieldDefault,
  TakeoffFieldRow,
  TakeoffFieldValue,
  TakeoffTemplateField,
  TakeoffTemplateFieldChoice,
  TakeoffWorkItem,
} from '../../takeoff/contract/fields'
import { familyNamesOf, shownFamilyName } from '../../takeoff/family-label'
import { folderChain, familyGivesValues, isFamilyFolder } from '../model/condition-family'
import { isDefaultMeasurementType } from '../model/measurement-type'
import { isTakeoffKind, type PdfConditionFamily, type PdfTakeoffFolder } from '../model/takeoff'
import type {
  PdfField,
  PdfFieldChoice,
  PdfFieldDefault,
  PdfFieldValue,
  PdfFieldPlaceValue,
  PdfFieldPlaceValues,
  PdfFieldValues,
  PdfFieldWorkItem,
  PdfRowsVariable,
} from '../model/field'
import { isFieldFormula, REPEAT_FIELD_ID } from '../model/field'
import { clearOfBuiltInName } from '../model/field-validation'
import { freeName } from '../model/names'
import {
  BUILT_IN_FIELD_IDS,
  isLevelsField,
  LEVELS_FIELD_ID,
} from '../../project-records/fixed-fields'
import { levelsFieldOf } from '../model/condition-inputs'
import { usedByReachesFolder } from '../takeoff/field-list'
import { projectWithFamilyMove } from '../takeoff/workbook-family-moves'
import { projectTakeoffErrors, projectTakeoffOf, type ProjectTakeoffSetup } from './takeoff-setup'

const fold = (text: string | undefined) => (text ?? '').trim().toLowerCase()

/** What a book says of its own ids, for the project's names. Null: not read. */
export type TakeoffTemplateLabels = Pick<EstimateLinkBook, 'assemblies' | 'items'> | null

export interface TakeoffTemplatePlanInput {
  book: TakeoffBookTemplate
  labels: TakeoffTemplateLabels
  /** The other books the project picked, as read; one that cannot be read is left out. */
  picked: readonly TakeoffBookTemplate[]
  newId(): string
}

/** A match with what moving it takes. */
interface TakeoffTemplateMove extends TakeoffTemplateMatch {
  conditionIds: readonly string[]
  /** The family's folder in `next`. */
  targetId: string
}

export interface TakeoffTemplatePlan extends TakeoffTemplatePreview {
  /** The project after applying; `project` itself when nothing changes or it is refused. */
  next: ProjectDocument
  matches: readonly TakeoffTemplateMove[]
}

/** How a folder's name meets a family's: case, spacing and a plural apart. */
const matchKey = (name: string) => fold(name).replace(/\s+/g, ' ').replace(/s$/, '')

/**
 * What `conditions` on Unsorted can move by name into the template's families (WB72), in the
 * template's order, and how many are left there. `copyOf` finds a family's folder in `folders`, the
 * project as applying leaves it.
 */
function familyMatches(
  template: TakeoffBookTemplate['template'],
  folders: readonly PdfTakeoffFolder[],
  conditions: NonNullable<ProjectTakeoffSetup['conditions']>['conditions'],
  copyOf: (id: string) => PdfTakeoffFolder | undefined,
): { matches: TakeoffTemplateMove[]; unsorted: number } {
  const families = new Map<string, { id: string; name: string; targetId: string }>()
  const walk = (list: readonly TakeoffTemplateFamily[]) => {
    for (const entry of list) {
      const copy = copyOf(entry.id)
      const key = matchKey(entry.name)
      // One that gives nothing would leave the conditions where they stand.
      if (copy && !families.has(key) && folderChain(folders, copy.id).some(familyGivesValues))
        families.set(key, { id: entry.id, name: entry.name, targetId: copy.id })
      walk(entry.families)
    }
  }
  for (const group of template.groups) walk(group.families)
  const found = new Map<string, TakeoffTemplateMove & { conditionIds: string[] }>()
  let unsorted = 0
  for (const type of conditions) {
    if (!isTakeoffKind(type.kind) || isDefaultMeasurementType(type)) continue
    const chain = folderChain(folders, type.folderId)
    if (chain.some(familyGivesValues)) continue
    const folder = chain.find((entry) => !entry.templateLink && families.has(matchKey(entry.name)))
    if (!folder) {
      unsorted++
      continue
    }
    const family = families.get(matchKey(folder.name))!
    const match = found.get(folder.id) ?? {
      folderId: folder.id,
      folderName: folder.name.trim(),
      familyId: family.id,
      familyName: family.name,
      targetId: family.targetId,
      conditions: 0,
      conditionIds: [],
    }
    match.conditions += 1
    match.conditionIds.push(type.id)
    found.set(folder.id, match)
  }
  const order = [...families.keys()]
  const rank = (match: TakeoffTemplateMove) => order.indexOf(matchKey(match.familyName))
  return { matches: [...found.values()].sort((a, b) => rank(a) - rank(b)), unsorted }
}

/**
 * The folders of `before` (the project's, ahead of the Apply) that a new default reaches (WE38), by
 * name in tree order: a family, or a folder holding conditions itself, reached by the Used by
 * (U1) of `reaching`, each a new field's or a new choice's (the choice's own list within its
 * field's), read over `folders`, the tree after the Apply; and the folders whose conditions a match
 * would move into a family that gives field defaults. A plain folder holding only folders is a tab.
 */
function existingFamiliesReached(
  before: readonly PdfTakeoffFolder[],
  folders: readonly PdfTakeoffFolder[],
  conditions: NonNullable<ProjectTakeoffSetup['conditions']>['conditions'],
  reaching: readonly (readonly (readonly string[] | undefined)[])[],
  matched: ReadonlySet<string>,
): string[] {
  if (!reaching.length && !matched.size) return []
  const holding = new Set(conditions.map((type) => type.folderId ?? null))
  return before
    .filter((folder) => {
      if (matched.has(folder.id)) return true
      if (!isFamilyFolder(folder) && !holding.has(folder.id)) return false
      return reaching.some((lists) =>
        lists.every((usedBy) => usedByReachesFolder(usedBy, folders, folder.id)),
      )
    })
    .map((folder) => folder.name.trim())
}

/** `name`, or with its trade (else its book) when `taken` has it, then numbered. */
function landingName(taken: ReadonlySet<string>, name: string, book: TakeoffBookTemplate): string {
  if (!taken.has(fold(name))) return name
  const marked = `${name.trim()} (${book.trade?.trim() || book.bookName})`
  return taken.has(fold(marked)) ? freeName(marked, taken) : marked
}

// ── Fields ─────────────────────────────────────────────────────

/**
 * How a book's fields are found in a project (F2, F14): by link, never by name. A project's copy
 * of a book field keeps `templateLink`, and each of its choices the book choice's id
 * (`PdfFieldChoice.templateId`).
 */
export interface ProjectFieldMap {
  /** The project's copy of book field `templateId`; undefined: none here. */
  field(templateId: string): PdfField | undefined
}

/** The map of `fields`, the project's list, for book `bookId`. */
export function fieldMapOf(fields: readonly PdfField[], bookId: string): ProjectFieldMap {
  return {
    field: (templateId) =>
      // PLV1: the system Levels field is no book's, and is the same field everywhere.
      templateId === LEVELS_FIELD_ID
        ? fields.find(isLevelsField)
        : fields.find(
            (field) =>
              field.templateLink?.bookId === bookId && field.templateLink.templateId === templateId,
          ),
  }
}

/**
 * The name the project's copy gives book choice `name` of book field `entry` (a project may rename
 * its copy's choices, F15): found by the choice's template id; the book's name where none is.
 */
function choiceNameIn(entry: TakeoffTemplateField | undefined, copy: PdfField, name: string) {
  const choice = entry?.choices?.find((held) => fold(held.name) === fold(name))
  const own = choice && copy.choices?.find((held) => held.templateId === choice.id)
  return own?.name ?? name
}

/**
 * A book field's value as the project's copy holds it (F7, F14): a choice's name goes by the copy's
 * name of that choice, several of them each; any other value is as it is.
 */
export function projectFieldValue(
  value: TakeoffFieldValue,
  entry: TakeoffTemplateField | undefined,
  copy: PdfField,
): PdfFieldValue {
  // OP20: rows hold values by variable, a book's by its ids and a copy's by its own.
  if (copy.kind === 'rows') {
    if (!Array.isArray(value)) return []
    return (value as readonly TakeoffFieldRow[]).map((row) => {
      const values: PdfFieldValues = {}
      for (const [id, held] of Object.entries(row.values)) {
        if (id === REPEAT_FIELD_ID) values[id] = held
        else {
          const variable = copy.variables?.find((each) => each.templateId === id)
          const book = entry?.variables?.find((each) => each.id === id)
          if (!variable) continue
          const choice =
            typeof held === 'string'
              ? book?.choices?.find((each) => fold(each.name) === fold(held))
              : undefined
          values[variable.id] =
            (choice && variable.choices?.find((each) => each.templateId === choice.id)?.name) ??
            held
        }
      }
      return { id: row.id, values }
    })
  }
  if (Array.isArray(value))
    return (value as readonly string[]).map((name) =>
      copy.kind === 'choice' ? choiceNameIn(entry, copy, name) : name,
    )
  if (copy.kind === 'choice' && typeof value === 'string') return choiceNameIn(entry, copy, value)
  return value as PdfFieldValue
}

/** A book field's default as the project's copy holds it (`projectFieldValue`). */
export function projectFieldDefault(
  value: TakeoffFieldDefault,
  entry: TakeoffTemplateField | undefined,
  copy: PdfField,
): PdfFieldDefault {
  return value.kind === 'formula'
    ? { kind: 'formula', text: value.text }
    : { kind: 'constant', value: projectFieldValue(value.value, entry, copy) }
}

const isBroughtFormula = (value: unknown): value is { kind: 'formula'; text: string } =>
  isFieldFormula(value)

/**
 * What a book choice brings (F7), by the project's field ids: a field with no copy here is left
 * out, as a reference to nothing would be refused.
 */
export function projectBrings(
  brings: TakeoffTemplateFieldChoice['brings'],
  book: Pick<TakeoffBookTemplate, 'template'>,
  fields: ProjectFieldMap,
): PdfFieldPlaceValues | undefined {
  const held = Object.entries(brings ?? {}).flatMap(([templateId, value]) => {
    const copy = fields.field(templateId)
    const entry = book.template.fields?.find((field) => field.id === templateId)
    if (!copy) return []
    // F24: a formula reads fields by name, so it comes across as it is.
    const brought: PdfFieldPlaceValue = isBroughtFormula(value)
      ? { kind: 'formula', text: value.text }
      : projectFieldValue(value, entry, copy)
    return [[copy.id, brought] as const]
  })
  return held.length ? Object.fromEntries(held) : undefined
}

/**
 * A book list of tab and family ids (U1, U2, TK28) as the project's folder ids, found by link.
 * None found: the list stays one that names nothing, as empty would mean every family.
 */
export function projectUsedBy(
  usedBy: readonly string[] | undefined,
  folder: (templateId: string) => string | undefined,
): string[] | undefined {
  if (!usedBy?.length) return undefined
  const ids = usedBy.flatMap((id) => folder(id) ?? [])
  return ids.length ? [...new Set(ids)] : [...usedBy]
}

/** What `projectFieldOf` reads the rest of the project by. */
export interface ProjectFieldRefs {
  fields: ProjectFieldMap
  /** The project's folder linked to book family or tab `templateId`; undefined: none here. */
  folder(templateId: string): string | undefined
}

/**
 * The variables of book field `entry` as a copy holds them (OP21, OP35), each its id from `idOf` (a
 * book id it is asked of) and the book's in `templateId`; what its choices bring by those ids. A
 * blank `newId`, as a comparison gives, leaves the book's ids.
 */
export function projectVariablesOf(
  entry: Pick<TakeoffTemplateField, 'variables'>,
  newId: () => string,
  idOf?: (bookId: string) => string | undefined,
  choiceIdOf?: (variableId: string, bookId: string) => string | undefined,
): PdfRowsVariable[] {
  const ids = new Map<string, string>()
  const idFor = (bookId: string) => {
    let id = ids.get(bookId)
    if (!id) {
      id = idOf?.(bookId) ?? (newId() || bookId)
      ids.set(bookId, id)
    }
    return id
  }
  const known = new Set((entry.variables ?? []).map((variable) => variable.id))
  return (entry.variables ?? []).map((variable) => ({
    id: idFor(variable.id),
    name: variable.name,
    kind: variable.kind,
    templateId: variable.id,
    ...(isFormulaQuantity(variable.quantity) ? { quantity: variable.quantity } : {}),
    ...(variable.unit ? { unit: variable.unit } : {}),
    ...(variable.choices
      ? {
          choices: variable.choices.map((choice): PdfFieldChoice => {
            const brings = Object.entries(choice.brings ?? {}).flatMap(([id, value]) => {
              if (id !== REPEAT_FIELD_ID && !known.has(id)) return []
              const to = id === REPEAT_FIELD_ID ? id : idFor(id)
              return [
                [
                  to,
                  isBroughtFormula(value)
                    ? { kind: 'formula' as const, text: value.text }
                    : (value as PdfFieldPlaceValue),
                ] as const,
              ]
            })
            return {
              id: choiceIdOf?.(variable.id, choice.id) ?? (newId() || choice.id),
              name: choice.name,
              templateId: choice.id,
              ...(choice.color ? { color: choice.color } : {}),
              ...(brings.length ? { brings: Object.fromEntries(brings) } : {}),
            }
          }),
        }
      : {}),
    ...(variable.default ? { default: variable.default as PdfFieldDefault } : {}),
    ...(variable.readOnly ? { readOnly: true as const } : {}),
    ...(variable.showInRow ? { showInRow: true as const } : {}),
    ...(variable.total ? { total: true as const } : {}),
  }))
}

/**
 * A book field's work item as the project's copy holds it: Priced by with the book's id, its Split
 * lines by fields and Cost under's field by their copies here, Cost under's hosts by the host
 * copy's choices (by `templateId`), each host's tab id unchanged. What the project has no copy of
 * yet is left out (a host with no choice mapped, a split field with no copy), and a Cost under left
 * with no host is dropped, as the PDF's validation asks; `fieldId` is the copy's own id, which
 * never splits itself. Undefined: no work item.
 */
export function projectWorkItemOf(
  item: TakeoffWorkItem | undefined,
  book: Pick<TakeoffBookTemplate, 'bookId'>,
  fields: ProjectFieldMap,
  fieldId: string,
): PdfFieldWorkItem | undefined {
  if (!item) return undefined
  const out: PdfFieldWorkItem = {}
  const priced = item.pricedBy
  if (priced) {
    const record = priced.kind === 'item' ? priced.item : priced.table
    out.pricedBy = {
      kind: priced.kind,
      bookId: book.bookId,
      recordId: record.id,
      name: record.name,
    }
  }
  const split = [
    ...new Set(
      (item.splitLinesBy ?? []).flatMap((templateId) => {
        const copy = fields.field(templateId)
        return copy && copy.id !== fieldId && (copy.kind === 'choice' || isLevelsField(copy))
          ? [copy.id]
          : []
      }),
    ),
  ]
  if (split.length) out.splitLinesBy = split
  const under = item.costUnder
  const host = under ? fields.field(under.field) : undefined
  if (under && host?.kind === 'choice' && !host.several) {
    const hosts = Object.fromEntries(
      Object.entries(under.hosts).flatMap(([choiceId, tabId]) => {
        const choice = host.choices?.find((held) => held.templateId === choiceId)
        return choice ? [[choice.id, tabId] as const] : []
      }),
    )
    if (Object.keys(hosts).length) out.costUnder = { field: host.id, hosts }
  }
  return out
}

/**
 * Book field `entry` as the project's linked copy (F14): id `id`, every choice a new id from `newId`
 * keeping the book's (`templateId`), `brings` and Used by mapped (`refs`), its default as the
 * book's (WE38).
 */
export function projectFieldOf(
  entry: TakeoffTemplateField,
  book: Pick<TakeoffBookTemplate, 'bookId' | 'template'>,
  id: string,
  order: number,
  refs: ProjectFieldRefs,
  newId: () => string,
): PdfField {
  const usedBy = projectUsedBy(entry.usedBy, refs.folder)
  const field: PdfField = {
    id,
    name: entry.name,
    kind: entry.kind,
    order,
    templateLink: { bookId: book.bookId, templateId: entry.id },
    ...(isFormulaQuantity(entry.quantity) ? { quantity: entry.quantity } : {}),
    ...(entry.unit ? { unit: entry.unit } : {}),
    ...(entry.several ? { several: entry.several } : {}),
    ...(entry.appliesTo ? { appliesTo: entry.appliesTo } : {}),
    ...(entry.drawingReads ? { drawingReads: true as const } : {}),
    ...(entry.readOnly ? { readOnly: true as const } : {}),
    ...(entry.canVary ? { canVary: true as const } : {}),
    ...(entry.splitRows ? { splitRows: true as const } : {}),
    ...(usedBy ? { usedBy } : {}),
    ...(entry.required ? { required: true as const } : {}),
  }
  if (entry.choices)
    field.choices = entry.choices.map((choice) => projectChoiceOf(choice, book, refs, newId()))
  if (entry.variables) field.variables = projectVariablesOf(entry, newId)
  if (entry.default) field.default = projectFieldDefault(entry.default, entry, field)
  // WE6: a work item's copy follows the book as the rest of the field does.
  const workItem =
    entry.kind === 'number' ? projectWorkItemOf(entry.workItem, book, refs.fields, id) : undefined
  if (workItem) field.workItem = workItem
  return field
}

/**
 * A book total's badges as the project holds them: a family or tab by its linked folder, a field by
 * its linked copy, a choice by the copy's choice, another total by its copy. What this project has
 * no copy of loses its id, and reads by name.
 */
export function projectTotalRefs(
  refs: TakeoffTemplateTotal['refs'],
  map: ProjectFieldRefs,
  totalOf: (templateId: string) => string | undefined,
): TakeoffTotalRef[] | undefined {
  const out = (refs ?? []).flatMap((ref): TakeoffTotalRef[] => {
    if (ref.kind === 'family' || ref.kind === 'tab') {
      const id = map.folder(ref.id)
      return id ? [{ ...ref, id }] : []
    }
    if (ref.kind === 'total') {
      const id = totalOf(ref.id)
      return id ? [{ ...ref, id }] : []
    }
    if (ref.kind === 'field') {
      const id = map.fields.field(ref.id)?.id
      return id ? [{ ...ref, id }] : []
    }
    const field = ref.fieldId ? map.fields.field(ref.fieldId) : undefined
    const choice = field?.choices?.find((held) => held.templateId === ref.id)
    return field && choice ? [{ ...ref, id: choice.id, fieldId: field.id }] : []
  })
  return out.length ? out : undefined
}

/** What a linked copy takes of book total `entry`, in the project's ids (F15). */
export function projectTotalFromBook(
  entry: TakeoffTemplateTotal,
  map: ProjectFieldRefs,
  totalOf: (templateId: string) => string | undefined,
): TakeoffTotalFromBook {
  const refs = projectTotalRefs(entry.refs, map, totalOf)
  return {
    name: entry.name,
    formula: entry.formula,
    ...(entry.unit ? { unit: entry.unit } : {}),
    shown: entry.shown,
    ...(refs ? { refs } : {}),
  }
}

/** Book total `entry` as the project's linked copy. */
export function projectTotalOf(
  entry: TakeoffTemplateTotal,
  book: Pick<TakeoffBookTemplate, 'bookId'>,
  id: string,
  map: ProjectFieldRefs,
  totalOf: (templateId: string) => string | undefined,
): ProjectTakeoffTotal {
  const fromBook = projectTotalFromBook(entry, map, totalOf)
  return {
    id,
    ...fromBook,
    templateLink: { bookId: book.bookId, templateId: entry.id },
    fromBook,
  }
}

/**
 * `totals` with `book`'s totals the project lacks copied in, each under a free name (a name is how a
 * formula reads it). Two passes, so a total's badge finds one that lands after it.
 */
export function withBookTotals(
  totals: readonly ProjectTakeoffTotal[],
  book: Pick<TakeoffBookTemplate, 'bookId' | 'template'>,
  map: ProjectFieldRefs,
  newId: () => string,
): ProjectTakeoffTotal[] {
  const next = [...totals]
  const ids = new Map<string, string>()
  const linked = (id: string) =>
    next.find(
      (held) => held.templateLink?.bookId === book.bookId && held.templateLink.templateId === id,
    )
  const missing = (book.template.summary.totals ?? []).filter((entry) => !linked(entry.id))
  for (const entry of missing) ids.set(entry.id, newId())
  const totalOf = (id: string) => ids.get(id) ?? linked(id)?.id
  const taken = new Set(next.map((held) => fold(held.name)))
  for (const entry of missing) {
    const made = projectTotalOf(entry, book, ids.get(entry.id)!, map, totalOf)
    if (taken.has(fold(made.name))) made.name = freeName(made.name, taken)
    taken.add(fold(made.name))
    next.push(made)
  }
  return next
}

/** Book choice `entry` as the project's copy holds it, id `id` (`projectFieldOf`). */
export function projectChoiceOf(
  entry: TakeoffTemplateFieldChoice,
  book: Pick<TakeoffBookTemplate, 'template'>,
  refs: ProjectFieldRefs,
  id: string,
): PdfFieldChoice {
  const usedBy = projectUsedBy(entry.usedBy, refs.folder)
  const brings = projectBrings(entry.brings, book, refs.fields)
  return {
    id,
    name: entry.name,
    templateId: entry.id,
    ...(entry.color ? { color: entry.color } : {}),
    ...(usedBy ? { usedBy } : {}),
    ...(brings ? { brings } : {}),
  }
}

/**
 * Field `field`, already the project's copy of `entry`, with the choices `entry` has gained (by
 * template id), each with what it brings (WE38); `field` itself when nothing. A gained choice that
 * brings something goes to `reaching`, its Used by within the field's. What the book changed of
 * what is here is `template-changes.ts`'s: offered and accepted, never landed by an apply.
 */
function grownField(
  field: PdfField,
  entry: TakeoffTemplateField,
  book: Pick<TakeoffBookTemplate, 'bookId' | 'template'>,
  refs: ProjectFieldRefs,
  newId: () => string,
  lands: TakeoffTemplateLanding[],
  waits: TakeoffTemplateWait[],
  reaching: (readonly string[] | undefined)[][],
): PdfField {
  const choices = [...(field.choices ?? [])]
  if (field.kind === 'choice' && entry.kind === 'choice')
    for (const choice of entry.choices ?? []) {
      if (choices.some((held) => held.templateId === choice.id)) continue
      const label = `${field.name} › ${choice.name}`
      if (choices.some((held) => fold(held.name) === fold(choice.name))) {
        waits.push({ name: label, why: 'The project’s own choice has this name.' })
        continue
      }
      const made = projectChoiceOf(choice, book, refs, newId())
      // Objects may hold this field already, so what it brings can change what they read.
      if (made.brings) reaching.push([field.usedBy, made.usedBy])
      choices.push(made)
      lands.push({ kind: 'choice', name: choice.name, in: field.name })
    }
  // F11, WB59: allowing several values moves nothing until a markup holds them.
  const several = field.kind === 'choice' && !!entry.several && !field.several
  if (several) lands.push({ kind: 'field', name: 'Several on a markup', in: field.name })
  if (!several && choices.length === (field.choices ?? []).length) return field
  return {
    ...field,
    ...(several ? { several: entry.several } : {}),
    ...(choices.length ? { choices } : {}),
  }
}

/**
 * Project field `field`, which the book took by Add to the book under its id (F15), made the copy of
 * `entry`: linked, and each choice given the book choice's id it went up as (its own id, or the
 * template id it kept), else the book choice of its name.
 */
function adoptedField(field: PdfField, entry: TakeoffTemplateField, bookId: string): PdfField {
  const choices = field.choices?.map((choice) => {
    const book =
      entry.choices?.find((held) => held.id === (choice.templateId ?? choice.id)) ??
      entry.choices?.find((held) => fold(held.name) === fold(choice.name))
    return book ? { ...choice, templateId: book.id } : choice
  })
  // OP35: as each choice, each variable the book's id it went up as, else the one of its name.
  const variables = field.variables?.map((variable) => {
    const book =
      entry.variables?.find((held) => held.id === (variable.templateId ?? variable.id)) ??
      entry.variables?.find((held) => fold(held.name) === fold(variable.name))
    return book ? { ...variable, templateId: book.id } : variable
  })
  return {
    ...field,
    templateLink: { bookId, templateId: entry.id },
    ...(choices ? { choices } : {}),
    ...(variables ? { variables } : {}),
  }
}

const isFormulaQuantity = (unit: string | undefined): unit is PdfFormulaQuantity =>
  (PDF_FORMULA_QUANTITIES as readonly (string | undefined)[]).includes(unit)

/**
 * A template family as a folder's family; undefined when it gives nothing ("never empty"). Its
 * defaults (F4, F5 level 6) go to `fieldDefaults` under the project's copies of the book's fields
 * (`fields`, found by link); a default of a field with no copy here is left out. What the drawing
 * reads (WB57) names fields too, so it goes by the copies' ids.
 */
export function familyOf(
  entry: TakeoffTemplateFamily,
  book: TakeoffBookTemplate,
  fields: ProjectFieldMap,
): PdfConditionFamily | undefined {
  const family: PdfConditionFamily = {}
  if (entry.drawnAs) family.drawnAs = entry.drawnAs
  // The Extras mark and the class record, with the template's book.
  if (entry.extra) family.extra = true
  if (entry.classRecord) {
    const { kind, id, name } = entry.classRecord
    family.classRecord = {
      bookId: book.bookId,
      ...(kind === 'assembly' ? { assemblyCode: name } : { itemCode: name }),
      recordId: id,
    }
  }
  const defaults = Object.entries(entry.fieldDefaults ?? {}).flatMap(([templateId, value]) => {
    const copy = fields.field(templateId)
    const bookField = book.template.fields?.find((field) => field.id === templateId)
    return copy ? [[copy.id, projectFieldDefault(value, bookField, copy)] as const] : []
  })
  if (defaults.length) family.fieldDefaults = Object.fromEntries(defaults)
  const varying = (entry.fieldVaryingDefaults ?? []).flatMap(
    (templateId) => fields.field(templateId)?.id ?? [],
  )
  if (varying.length) family.fieldVaryingDefaults = varying
  const bar = (entry.barFields ?? []).flatMap((templateId) => fields.field(templateId)?.id ?? [])
  if (bar.length) family.barFields = bar
  if (entry.rules?.measureTo && entry.rules.measureTo !== 'inside')
    family.measureTo = entry.rules.measureTo
  if (entry.rules?.drawFrom) {
    const drawFrom = Object.fromEntries(
      Object.entries(entry.rules.drawFrom).flatMap(([key, templateId]) => {
        const copy = templateId ? fields.field(templateId) : undefined
        return copy ? [[key, copy.id]] : []
      }),
    )
    if (Object.keys(drawFrom).length) family.drawFrom = drawFrom
  }
  return Object.keys(family).length ? family : undefined
}

/** What applying `input.book` to `project` does. Pure. */
export function planTakeoffTemplate(
  project: ProjectDocument,
  input: TakeoffTemplatePlanInput,
): TakeoffTemplatePlan {
  const { book, picked, newId } = input
  const head = {
    bookId: book.bookId,
    bookName: book.bookName,
    ...(book.trade === undefined ? {} : { trade: book.trade }),
  }
  const refused = (refusal: string): TakeoffTemplatePlan => ({
    ...head,
    refusal,
    lands: [],
    waits: [],
    familiesWithNewDefaults: [],
    matches: [],
    unsorted: 0,
    next: project,
  })
  const rival = oneTemplatePerTradeRefusal(book, picked)
  if (rival) return refused(rival)

  const setup = projectTakeoffOf(project)
  const lands: TakeoffTemplateLanding[] = []
  const waits: TakeoffTemplateWait[] = []
  /** The Used by lists each new default reaches through (`existingFamiliesReached`). */
  const reaching: (readonly string[] | undefined)[][] = []
  const linked = (held: { templateLink?: TakeoffTemplateLink }, id: string) =>
    held.templateLink?.bookId === book.bookId && held.templateLink.templateId === id

  // Fields first (F14): families, what choices bring and Lines by name them. A book field's copy
  // here is the one linked to it; else a field of the project's the book took by Add to the book
  // (its id, no link: adopted, as a folder is); else a new copy, built once the folders have landed
  // (its Used by names them).
  const fields = [...(setup.fields ?? [])]
  const fresh = new Map<string, TakeoffTemplateField>()
  const adopted = new Set<string>()
  for (const entry of book.template.fields ?? []) {
    if (fields.some((field) => linked(field, entry.id))) continue
    const seeded = fields.findIndex((field) => field.id === entry.id && !field.templateLink)
    // M2, M5, F61: a fixed size under another name here (the seeded "Depth") beside the project's own
    // field of the book's name ("Thickness"): that one holds the job's values, so it is the copy.
    const own =
      seeded >= 0 &&
      BUILT_IN_FIELD_IDS.has(entry.id) &&
      fold(fields[seeded]!.name) !== fold(entry.name)
        ? fields.findIndex(
            (field) =>
              !field.templateLink &&
              field.kind === entry.kind &&
              fold(field.name) === fold(entry.name),
          )
        : -1
    const at = own >= 0 ? own : seeded
    if (at >= 0) {
      fields[at] = adoptedField(fields[at]!, entry, book.bookId)
      adopted.add(fields[at]!.id)
      lands.push({ kind: 'field', name: fields[at]!.name })
      continue
    }
    // M5, F62: a book's fixed size or preset formula (`input-height`, `formula-volume`) is the one
    // such field everywhere, so its copy keeps that id: a member PDF's own Height or Volume (a new
    // document's, decision 1) is then the same field, not a second one shown as "Height (project)"
    // that the conditions' defaults and the objects' own values would split between.
    const fixed = BUILT_IN_FIELD_IDS.has(entry.id) && !fields.some((field) => field.id === entry.id)
    const id = fixed ? entry.id : newId()
    const taken = new Set(fields.map((field) => fold(field.name)))
    // A book field named as a measure (Area) lands numbered, "Area (2)", as the OST import does.
    const name = landingName(taken, clearOfBuiltInName(entry.name, taken), book)
    fields.push({
      id,
      name,
      kind: entry.kind,
      order: fields.reduce((most, field) => Math.max(most, field.order + 1), 0),
      templateLink: { bookId: book.bookId, templateId: entry.id },
    })
    fresh.set(id, entry)
    lands.push({ kind: 'field', name: entry.name, ...(name === entry.name ? {} : { as: name }) })
  }
  // PLV1: the template's rows and tabs reach the system Levels field, which the project owns.
  if (!fields.some(isLevelsField)) fields.push(levelsFieldOf(fields))
  const fieldMap = fieldMapOf(fields, book.bookId)

  // Groups and families, parents first.
  const folders = [...(setup.conditions?.folders ?? [])]
  const conditions = setup.conditions?.conditions ?? []
  const names = familyNamesOf([book])
  const bookName = (folder: PdfTakeoffFolder) => shownFamilyName(folder, names)
  const place = (
    entry: { id: string; name: string },
    parent: PdfTakeoffFolder | null,
    kind: 'tab' | 'family',
    family?: PdfConditionFamily,
  ): PdfTakeoffFolder => {
    const existing = folders.find((folder) => linked(folder, entry.id))
    if (existing) return existing
    // A project's family a change request took into the book: its folder is the family.
    const at = folders.findIndex((folder) => folder.id === entry.id && !folder.templateLink)
    if (at >= 0) {
      const adoptedFolder = {
        ...folders[at]!,
        templateLink: { bookId: book.bookId, templateId: entry.id },
      }
      folders[at] = adoptedFolder
      lands.push({ kind, name: adoptedFolder.name, ...(parent ? { in: bookName(parent) } : {}) })
      return adoptedFolder
    }
    const parentId = parent?.id ?? null
    const siblings = folders.filter((folder) => folder.parentId === parentId)
    const orders = [
      ...siblings.map((folder) => folder.order),
      ...conditions
        .filter((type) => (type.folderId ?? null) === parentId)
        .map((type) => type.order ?? 0),
    ]
    const name = landingName(new Set(siblings.map((folder) => fold(folder.name))), entry.name, book)
    const folder: PdfTakeoffFolder = {
      id: newId(),
      name,
      parentId,
      order: orders.length ? Math.max(...orders) + 1 : 0,
      templateLink: { bookId: book.bookId, templateId: entry.id },
      ...(family ? { family } : {}),
    }
    folders.push(folder)
    lands.push({
      kind,
      name: entry.name,
      ...(name === entry.name ? {} : { as: name }),
      ...(parent ? { in: bookName(parent) } : {}),
    })
    return folder
  }
  const walk = (list: readonly TakeoffTemplateFamily[], parent: PdfTakeoffFolder) => {
    for (const entry of list)
      walk(entry.families, place(entry, parent, 'family', familyOf(entry, book, fieldMap)))
  }
  for (const group of book.template.groups) walk(group.families, place(group, null, 'tab'))

  // The new copies, their Used by and their choices' naming the folders that landed (TK28, U1,
  // U2); a copy already here keeps its own list (F15) and gains only new choices.
  const refs: ProjectFieldRefs = {
    fields: fieldMap,
    folder: (id) => folders.find((folder) => linked(folder, id))?.id,
  }
  for (const [at, field] of fields.entries()) {
    const templateId = field.templateLink?.bookId === book.bookId && field.templateLink.templateId
    const entry = templateId && book.template.fields?.find((held) => held.id === templateId)
    if (!entry || adopted.has(field.id)) continue
    const made = fresh.get(field.id)
    if (!made) {
      fields[at] = grownField(field, entry, book, refs, newId, lands, waits, reaching)
      continue
    }
    fields[at] = {
      ...projectFieldOf(made, book, field.id, field.order, refs, newId),
      name: field.name,
    }
    // A default reaches every object of the families the field reaches (F5 level 7).
    if (fields[at]!.default) reaching.push([fields[at]!.usedBy])
  }
  // WE6: a new work item's Split lines by and Cost under name other new copies, which have their
  // choices only now that every copy is made.
  for (const [at, field] of fields.entries()) {
    const entry = fresh.get(field.id)
    if (entry?.kind !== 'number' || !entry.workItem) continue
    const workItem = projectWorkItemOf(entry.workItem, book, fieldMap, field.id)
    fields[at] = workItem ? { ...field, workItem } : field
  }
  const onWork = familyMatches(book.template, folders, conditions, (id) =>
    folders.find((folder) => linked(folder, id)),
  )
  // WE38: a match moves its conditions into a family whose defaults they then read.
  const giving = new Set(
    onWork.matches
      .filter((match) =>
        folderChain(folders, match.targetId).some(
          (folder) => !!Object.keys(folder.family?.fieldDefaults ?? {}).length,
        ),
      )
      .map((match) => match.folderId),
  )
  const familiesWithNewDefaults = existingFamiliesReached(
    setup.conditions?.folders ?? [],
    folders,
    conditions,
    reaching,
    giving,
  )
  const picks = project.takeoffTemplates ?? []
  const isPicked = picks.some((pick) => pick.bookId === book.bookId)
  const pick: ProjectTakeoffTemplate = { bookId: book.bookId, revision: book.revision }
  // A total moves no price, so it lands on a project with work (PO16); applying again adds a new one.
  const totals = withBookTotals(setup.totals ?? [], book, refs, newId)
  for (const total of totals.slice(setup.totals?.length ?? 0))
    lands.push({ kind: 'total', name: total.name })
  if (isPicked && !lands.length)
    return {
      ...head,
      refusal: null,
      lands,
      waits,
      familiesWithNewDefaults: [],
      ...onWork,
      next: project,
    }
  const next = reviseProjectDocument(project, (draft) => {
    if (lands.length) {
      draft.takeoff = {
        ...draft.takeoff,
        ...(folders.length || conditions.length ? { conditions: { folders, conditions } } : {}),
        ...(fields.length ? { fields } : {}),
        ...(totals.length ? { totals } : {}),
      }
    }
    if (!isPicked) draft.takeoffTemplates = [...picks, pick]
  })
  const before = new Set(projectTakeoffErrors(setup))
  const errors = projectTakeoffErrors(projectTakeoffOf(next)).filter((e) => !before.has(e))
  if (errors.length) return refused(`This template cannot be applied: ${errors[0]}`)
  return { ...head, refusal: null, lands, waits, familiesWithNewDefaults, ...onWork, next }
}

/** What running needs: the project's one history, and the book's side through the link. */
export interface TakeoffTemplateRun {
  editor: Pick<SetEditor, 'read' | 'edit'>
  link(): Promise<Pick<EstimateLinkSource, 'takeoffBookTemplate' | 'books'>> | null
}

const NOT_READ = 'That cost book could not be read.'

/** The folders whose matches a person left ticked. */
export interface TakeoffTemplateApplyOptions {
  moves?: readonly string[]
}

async function planOf(
  run: TakeoffTemplateRun,
  project: ProjectDocument,
  book: TakeoffBookTemplate,
): Promise<TakeoffTemplatePlan> {
  const link = await run.link()
  const others = await Promise.all(
    (project.takeoffTemplates ?? [])
      .filter((pick) => pick.bookId !== book.bookId)
      .map((pick) => link?.takeoffBookTemplate?.(pick.bookId).catch(() => null) ?? null),
  )
  const books = await link?.books().catch(() => [])
  return planTakeoffTemplate(project, {
    book,
    labels: books?.find((entry) => entry.documentId === book.bookId) ?? null,
    picked: others.filter((other) => other !== null),
    newId: () => crypto.randomUUID(),
  })
}

const bookOf = async (run: TakeoffTemplateRun, bookId: string) =>
  (await (await run.link())?.takeoffBookTemplate?.(bookId).catch(() => null)) ?? null

/** What applying would do, changing nothing. */
export async function previewTakeoffTemplate(
  run: TakeoffTemplateRun,
  projectId: string,
  bookId: string,
): Promise<TakeoffTemplatePreview> {
  const book = await bookOf(run, bookId)
  if (!book)
    return {
      bookId,
      bookName: '',
      refusal: NOT_READ,
      lands: [],
      waits: [],
      familiesWithNewDefaults: [],
      matches: [],
      unsorted: 0,
    }
  return previewOf(await planOf(run, await run.editor.read(projectId), book))
}

/** What a person is shown of `plan`. */
function previewOf({ next: _next, matches, ...preview }: TakeoffTemplatePlan) {
  const shown = matches.map(({ conditionIds: _ids, targetId: _target, ...match }) => match)
  return { ...preview, matches: shown } satisfies TakeoffTemplatePreview
}

/** What a starter's template would do: its book is not made until Apply (WB71, WB81). */
export async function previewTakeoffStarter(
  run: Pick<TakeoffTemplateRun, 'editor'> & {
    link(): Promise<
      Pick<EstimateLinkSource, 'takeoffStarterTemplate' | 'takeoffBookTemplate'>
    > | null
  },
  projectId: string,
  starterId: string,
): Promise<TakeoffTemplatePreview> {
  const link = await run.link()
  const book = (await link?.takeoffStarterTemplate?.(starterId).catch(() => null)) ?? null
  if (!book)
    return {
      bookId: '',
      bookName: '',
      refusal: NOT_READ,
      lands: [],
      waits: [],
      familiesWithNewDefaults: [],
      matches: [],
      unsorted: 0,
    }
  const project = await run.editor.read(projectId)
  const others = await Promise.all(
    (project.takeoffTemplates ?? []).map(
      (pick) => link?.takeoffBookTemplate?.(pick.bookId).catch(() => null) ?? null,
    ),
  )
  return previewOf(
    planTakeoffTemplate(project, {
      book,
      labels: null,
      picked: others.filter((other) => other !== null),
      newId: () => crypto.randomUUID(),
    }),
  )
}

/** Applies it as one step of the project's history; the refusal, or null. */
export async function applyTakeoffTemplate(
  run: TakeoffTemplateRun,
  projectId: string,
  bookId: string,
  options: TakeoffTemplateApplyOptions = {},
): Promise<string | null> {
  const book = await bookOf(run, bookId)
  if (!book) return NOT_READ
  const ticked = new Set(options.moves ?? [])
  const outcome = await run.editor.edit(
    projectId,
    `Apply ${book.bookName} template`,
    async (project) => {
      const plan = await planOf(run, project, book)
      if (plan.refusal) return plan.refusal
      let next = plan.next
      for (const match of plan.matches.filter((entry) => ticked.has(entry.folderId))) {
        const moved = projectWithFamilyMove(next, match.conditionIds, match.targetId)
        if (typeof moved === 'string') return moved
        next = moved.next
      }
      return next
    },
  )
  return outcome.ok ? null : outcome.reason
}
