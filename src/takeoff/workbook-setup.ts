/**
 * What the workbook reads of a project's templates. The template itself is the cost book's
 * (`TakeoffTemplate`, contract 6), saved once and read live, so a project keeps no copy.
 *
 * Everything here goes by id: a tab is a group by its id, a set named by a template is the
 * project's set with that template id (WB40). A reference's name is a label, and a project's copy
 * may carry a bracket ("Production (Drywall)"), so a name shown comes from the book. Names stay only
 * where the book holds no record (a measure) or the bid knows only a name (a work item). Pure.
 */
import type { TakeoffElement } from './contract/reader'
import type {
  TakeoffBookTemplate,
  TakeoffLengthUnit,
  TakeoffTemplate,
  TakeoffTemplateAxis,
  TakeoffTemplateColumn,
  TakeoffTemplateFamily,
  TakeoffTemplateGroup,
  TakeoffTemplateRef,
  TakeoffTemplateSummary,
  TakeoffTemplateTable,
} from './contract/template'
import { type FamilyNames, familyNamesOf } from './family-label'

/** How drawn measures read; absent: imperial. */
export type TakeoffUnitSystem = TakeoffTemplateSummary['unitSystem']

/** A category set of the project, as the Summary asks for it. */
export interface TakeoffProjectSet {
  name: string
  /** Its id in its book's template (WB40); absent: the project's own set. */
  templateId?: string
}

/** The columns of one element's tab, by the names the grid's headers read. */
export interface TakeoffElementLayout {
  /** Column names shown first, in this order; the rest follow. */
  order?: string[]
  /** Column names hidden by default. */
  hidden?: string[]
}

const fold = (text: string) => text.trim().toLowerCase()

/** Whether two names are one (sets, measures, work items, labels). */
export const sameName = (a: string, b: string) => fold(a) === fold(b)

/** The project's set that `ref` names, by template id; a name matches nothing. */
export const projectSetOf = <T extends { templateId?: string }>(
  sets: readonly T[],
  ref: TakeoffTemplateRef,
): T | null => sets.find((set) => set.templateId === ref.id) ?? null

/** The template and group of a tab; null: not a group's tab (WB39, Unsorted). */
export function groupOfElement(
  templates: readonly TakeoffBookTemplate[],
  element: Pick<TakeoffElement, 'id' | 'template'>,
): { book: TakeoffBookTemplate; group: TakeoffTemplateGroup } | null {
  const book = templates.find((entry) => entry.bookId === element.template?.bookId)
  const group = book?.template.groups.find((entry) => entry.id === element.id)
  return book && group ? { book, group } : null
}

/** A length input's own unit. */
export type TakeoffInputUnit = TakeoffLengthUnit
/** By input key, folded as the setup keys it. */
export type TakeoffInputUnits = Readonly<Record<string, TakeoffInputUnit>>

/**
 * The units a tab's length inputs show in: the variable each answers, so a size reads as the
 * assembly writes it, a thickness in inches and a height in feet (the mockup). Two units of one input
 * name on a tab say neither.
 */
export function inputUnitsOf(
  place: { book: TakeoffBookTemplate; group: TakeoffTemplateGroup } | null,
): TakeoffInputUnits {
  const units = new Map<string, TakeoffInputUnit | null>()
  const walk = (families: readonly TakeoffTemplateFamily[]) => {
    for (const family of families) {
      const add = (name: string, unit: TakeoffInputUnit | null | undefined) => {
        if (!unit) return
        const key = fold(name)
        const held = units.get(key)
        units.set(key, held === undefined || held?.code === unit.code ? unit : null)
      }
      // takeoff-fields.md F13, F20: the length fields the family's assembly reads, in the unit
      // its variables are written in (`bookFieldUnitKey` of `bookLengthUnits`); the assembly the
      // family is classed by (`classRecord`, WE30), as a family gives no pricing (WE8).
      const record = family.classRecord
      if (record?.kind === 'assembly')
        for (const field of place?.book.template.fields ?? [])
          if (field.kind === 'length')
            add(field.name, place?.book.lengthUnits?.[`field:${record.id}:${field.id}`])
      walk(family.families)
    }
  }
  walk(place?.group.families ?? [])
  return Object.fromEntries(
    [...units].filter((entry): entry is [string, TakeoffInputUnit] => entry[1] !== null),
  )
}

/** A column's name as the grid's headers read: a field's is the book's, by id. */
function columnName(template: TakeoffTemplate, column: TakeoffTemplateColumn): string {
  switch (column.kind) {
    case 'measure':
      return column.measure
    case 'formula':
      return column.formula.name
    case 'workItem':
      return column.workItem.name
    case 'field':
      return (
        template.fields?.find((field) => field.id === column.field.id)?.name ?? column.field.name
      )
  }
}

/** The layout a group gives its tab (WB20), under a person's own (WB16). */
export function elementLayoutOf(
  { template }: TakeoffBookTemplate,
  group: TakeoffTemplateGroup,
): TakeoffElementLayout {
  const name = (column: TakeoffTemplateColumn) => columnName(template, column)
  return {
    order: group.columns.order.map(name),
    hidden: group.columns.hidden.map(name),
  }
}

/** What a sheet's column comes from: the tab's layout lists these, never Source, Status or $. */
const LAID_OUT = new Set(['field', 'set', 'input', 'measure', 'formula', 'member'])

/**
 * A sheet's columns as the tab's layout names them (Save as this tab's default): `shown`, what the
 * sheet draws, in order; `hidden`, what the person took off it. A header's unit, " (ft)", is not
 * its name, as `elementLayoutOf`'s names are matched without it.
 */
export function sheetColumnNames(
  specs: ReadonlyMap<string, { header: string; of: string }>,
  drawn: readonly string[],
  hidden: readonly string[],
): { shown: string[]; hidden: string[] } {
  const names = (ids: readonly string[]) =>
    ids.flatMap((id) => {
      const spec = specs.get(id)
      return spec && LAID_OUT.has(spec.of) ? [spec.header.replace(/ \([^)]*\)$/, '')] : []
    })
  return { shown: names(drawn), hidden: names(hidden) }
}

/** The units of a tab: its book's; on the Summary, the first template's that says. */
export const unitSystemOf = (
  templates: readonly TakeoffBookTemplate[],
  bookId?: string,
): TakeoffUnitSystem =>
  (bookId
    ? templates.find((entry) => entry.bookId === bookId)
    : templates.find((entry) => entry.template.summary.unitSystem)
  )?.template.summary.unitSystem

/** The first set a template's summary blocks read. */
export const firstSummarySet = (
  templates: readonly TakeoffBookTemplate[],
): TakeoffTemplateRef | undefined =>
  templates.flatMap(({ template }) => template.groups).find((group) => group.summaryBlock.set)
    ?.summaryBlock.set

/** Saved table `tableId` with its book. */
export function tableOf(
  templates: readonly TakeoffBookTemplate[],
  tableId: string,
): { book: TakeoffBookTemplate; table: TakeoffTemplateTable } | null {
  for (const book of templates) {
    const table = book.template.tables.find((entry) => entry.id === tableId)
    if (table) return { book, table }
  }
  return null
}

/**
 * An axis's name as the project's figures know it: the project's copy, which can differ from the
 * book's, by id.
 */
export const axisNameIn = (sets: readonly TakeoffProjectSet[], axis: TakeoffTemplateAxis): string =>
  projectSetOf(sets, axis.set)?.name ?? axis.set.name

/** Every id of `family` and the families under it. */
const familyIds = (family: TakeoffTemplateFamily): string[] => [
  family.id,
  ...family.families.flatMap(familyIds),
]

/** A place in a template's tree: which tab, and whether it is a family or the group itself. */
export interface TemplatePlace {
  elementId: string
  family: boolean
}

const placeKey = (bookId: string, templateId: string) => `${bookId}\u0000${templateId}`

/** The project's tabs from its templates, with where each template id of a tree sits. */
export interface TemplateTabs {
  elements: readonly (Pick<TakeoffElement, 'id' | 'label'> & {
    template: NonNullable<TakeoffElement['template']>
  })[]
  placeOf(link: { bookId: string; templateId: string }): TemplatePlace | undefined
  /** How the books name their families and trades (WB75). */
  names: FamilyNames
}

/** The tabs of `templates`, a trade's together, in the tree's order (WB20, WB44). */
export function templateTabs(templates: readonly TakeoffBookTemplate[]): TemplateTabs {
  const places = new Map<string, TemplatePlace>()
  const elements: TemplateTabs['elements'][number][] = []
  for (const { bookId, trade, template } of templates)
    for (const group of template.groups) {
      places.set(placeKey(bookId, group.id), { elementId: group.id, family: false })
      for (const id of group.families.flatMap(familyIds))
        places.set(placeKey(bookId, id), { elementId: group.id, family: true })
      elements.push({
        id: group.id,
        label: group.name,
        template: { bookId, ...(trade ? { trade } : {}) },
      })
    }
  return {
    elements,
    placeOf: ({ bookId, templateId }) => places.get(placeKey(bookId, templateId)),
    names: familyNamesOf(templates),
  }
}
