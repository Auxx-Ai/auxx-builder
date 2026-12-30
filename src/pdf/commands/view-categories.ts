/**
 * Takeoff categories from the drawing index as commands. Each is one atomic `PdfHistory` command
 * (one undo step), planned by the Drawing index (`src/pdf/drawing-index/level-categories.ts`) and
 * handed over as plain data:
 *
 * - **Fields by view** (takeoff-fields.md F5 level 4, `PdfField.byView`): the Level, Aspect and
 *   Discipline choice fields, each made (or found: the field by view of that tag, else a field of
 *   that name) with every value as a choice in the plan's order (choices already there keep their
 *   swatch and what they bring) and its views replaced by the plan's, so the values follow a
 *   re-read of the index.
 * - **Areas as zones:** the project's areas as zones of one choice field ("Areas") on the views
 *   they cross; a zone of the area's name already on the page in the field takes the new outline,
 *   an area that would overlap another zone of the field there is skipped and reported (zones of
 *   one choice field never overlap), a locked zone is left as it is.
 *
 * **Plan and apply**: `planTakeoffCategories` runs these same commands on a copy of the document
 * and answers what they did, so the dialog's preview and Apply cannot differ. A plan's scope
 * (`scopePageIds`) replaces the views on those pages only. Only what the plan names is added; a
 * choice left unused stays (TFI6) unless `removeUnused` asks.
 *
 * The reports keep the old word `setId` for the field's id (a set became the field of its id).
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { ChoiceLevel } from '../../persistence/project-levels-field'
import { fixedFieldOf } from '../model/condition-inputs'
import { clonePdfDocument, type PdfDocument } from '../model/document'
import type { PdfField, PdfFieldChoice } from '../model/field'
import type { PdfMeasureVertex } from '../model/measurement'
import {
  isZoneMarkup,
  type PdfCategoryView,
  type PdfViewTag,
  zoneChoiceOf,
  zoneMarkups,
} from '../model/zone'
import { zonePlacementRefusal } from '../model/zone-validation'
import { copyLoops } from '../model/region'
import { fieldNameKey } from '../takeoff/field-list'
import {
  addFieldMutation,
  fieldHeldValueNames,
  fieldNameTakenMessage,
  notChoiceFieldMessage,
} from './field-list'
import { type MarkupCommandOptions, markupCommandId, markupCommandTime, refuse } from './markups'
import { addZoneMutation } from './zones'

/**
 * The choice field of `candidate` named `name` (trimmed, case-insensitive), made (splitting rows,
 * F21) when there is none; refuses a field of that name that is not a choice field.
 */
function choiceFieldNamed(
  candidate: PdfDocument,
  name: string,
  options: MarkupCommandOptions | undefined,
  base: PdfDocument,
): PdfField {
  const known = (candidate.records.fields ?? []).find(
    (field) => fieldNameKey(field.name) === fieldNameKey(name),
  )
  if (known) return known.kind === 'choice' ? known : refuse(notChoiceFieldMessage(known.name))
  const id = markupCommandId(options)
  addFieldMutation({ id, name, kind: 'choice', choices: [], splitRows: true })(candidate, base)
  return (candidate.records.fields ?? []).find((field) => field.id === id)!
}

/** One set by view to make or update. */
export interface ViewCategoryInput {
  tag: PdfViewTag
  /** The set's name when it is made ("Level"). */
  setName: string
  /** Every value, in order. */
  values: readonly string[]
  views: readonly PdfCategoryView[]
  /** Removes the field's unused choices (`ViewCategoryReport.unused`) in the same step (TFI6). */
  removeUnused?: boolean
  /** The level tag (PLV18): what each value's choice knows of its level, by name. */
  levels?: Readonly<Record<string, ChoiceLevel>>
}

/** What `viewCategoriesMutation` did, per set. */
export interface ViewCategoryReport {
  tag: PdfViewTag
  setId: string
  made: boolean
  values: number
  /** The views it gave a value in the scope. */
  views: number
  /** The values those views give, in the plan's order. */
  inUse: string[]
  /** The field's views it replaced in the scope (0: a first run). */
  replaced: number
  /** Choices no view names and nothing holds, which Remove unused may take. */
  unused: string[]
  /** Unused too, but set up by someone: a swatch, a hatch, a template, what it brings or Used by. */
  unusedKept: string[]
  /** What `removeUnused` took. */
  removed: string[]
}

/** What the fields' commands are told besides the plan. */
export interface ViewCategoryOptions extends MarkupCommandOptions {
  /**
   * The pages the plan speaks for: the field's views on them are replaced, those elsewhere stay.
   * Absent: every view of the field is replaced.
   */
  scopePageIds?: readonly string[]
  /**
   * Whether a value of a field is held outside the document in hand (a project's sheets that are
   * not loaded, `SheetQuery.usage`): such a choice is not unused.
   */
  isChoiceHeld?: (fieldId: string, name: string) => boolean
}

/** Whether a choice holds anything of its own besides its name: it is not ours to remove. */
const choiceIsSetUp = (choice: PdfFieldChoice) =>
  !!(
    choice.color ||
    choice.fillPattern ||
    choice.templateId ||
    choice.brings ||
    choice.usedBy?.length
  )

/** The views on pages of `candidate` only (a page gone since the index read is left out). */
const onPages = (candidate: PdfDocument, views: readonly PdfCategoryView[]): PdfCategoryView[] => {
  const pages = new Set(candidate.pages.map((page) => page.id))
  return views
    .filter((view) => pages.has(view.pageId) && view.name.trim())
    .map((view) => ({
      pageId: view.pageId,
      ...(view.box ? { box: { ...view.box } } : {}),
      name: view.name.trim(),
      ...(view.names?.length ? { names: [...view.names] } : {}),
      ...(view.discipline ? { discipline: view.discipline } : {}),
    }))
}

/** A value's place in the plan's order; one the plan does not list comes last. */
const orderIn = (values: readonly string[], name: string) => {
  const at = values.findIndex((value) => fieldNameKey(value) === fieldNameKey(name))
  return at < 0 ? values.length : at
}

/**
 * Makes or updates the choice fields by view of `inputs` (see the file comment); `onDone` receives
 * what it did. A field of the plan's name that takes values by another tag, or is no choice field,
 * refuses.
 */
export function viewCategoriesMutation(
  inputs: readonly ViewCategoryInput[],
  options?: ViewCategoryOptions & { onDone?: (reports: ViewCategoryReport[]) => void },
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const reports: ViewCategoryReport[] = []
    const scope = options?.scopePageIds ? new Set(options.scopePageIds) : null
    for (const input of inputs) {
      const name = input.setName.trim()
      const byTag = (candidate.records.fields ?? []).find(
        (entry) => entry.kind === 'choice' && entry.byView?.tag === input.tag,
      )
      const before = (candidate.records.fields ?? []).length
      // PLV1, LG6: a level is the system Levels field's, whatever else is named Level.
      const field =
        input.tag === 'level'
          ? fixedFieldOf(candidate.records, 'levels')
          : (byTag ?? choiceFieldNamed(candidate, name, options, base))
      if (field.byView && field.byView.tag !== input.tag) refuse(fieldNameTakenMessage(name))
      const made = (candidate.records.fields ?? []).length > before
      let choices = [...(field.choices ?? [])]
      const known = new Set(choices.map((choice) => fieldNameKey(choice.name)))
      for (const value of input.values) {
        const choice = value.trim()
        if (!choice || known.has(fieldNameKey(choice))) continue
        known.add(fieldNameKey(choice))
        choices.push({ id: markupCommandId(options), name: choice })
      }
      const viewsBefore = field.byView?.views ?? []
      const kept = scope ? viewsBefore.filter((view) => !scope.has(view.pageId)) : []
      const views = onPages(candidate, input.views)
      field.byView = { tag: input.tag, views: [...kept, ...views] }
      // Unused: not asked for by the plan, named by no view, held by nothing.
      const wanted = new Set(input.values.map(fieldNameKey))
      for (const view of field.byView.views)
        for (const each of view.names?.length ? view.names : [view.name])
          wanted.add(fieldNameKey(each))
      const loose = choices.filter((choice) => !wanted.has(fieldNameKey(choice.name)))
      const held = loose.length ? fieldHeldValueNames(candidate, field.id) : null
      const free = loose.filter(
        (choice) =>
          !held?.has(fieldNameKey(choice.name)) && !options?.isChoiceHeld?.(field.id, choice.name),
      )
      const unused = free.filter((choice) => !choiceIsSetUp(choice)).map((choice) => choice.name)
      const removed = input.removeUnused ? unused : []
      if (removed.length) {
        const gone = new Set(removed)
        choices = choices.filter((choice) => !gone.has(choice.name))
      }
      // PLV18, WB53: each level's values on its choice, lowest first, as the plan lists them.
      if (input.tag === 'level') {
        choices = choices.map((choice) => {
          const level = input.levels?.[choice.name]
          return level && !choice.level ? { ...choice, level } : choice
        })
        const place = new Map(choices.map((choice, at) => [choice.id, at]))
        choices.sort(
          (a, b) =>
            orderIn(input.values, a.name) - orderIn(input.values, b.name) ||
            place.get(a.id)! - place.get(b.id)!,
        )
      }
      field.choices = choices
      reports.push({
        tag: input.tag,
        setId: field.id,
        made,
        values: input.values.length,
        views: views.length,
        inUse: [
          ...new Set(views.flatMap((view) => (view.names?.length ? view.names : [view.name]))),
        ].sort((a, b) => orderIn(input.values, a) - orderIn(input.values, b)),
        replaced: viewsBefore.length - kept.length,
        unused,
        unusedKept: free.filter(choiceIsSetUp).map((choice) => choice.name),
        removed,
      })
    }
    options?.onDone?.(reports)
  }
}

/** One area's zone on one view. */
export interface AreaZoneInput {
  pageId: string
  /** The area's name: the zone's and its value's. */
  name: string
  /** Page mm, a filled region's loops (A5). */
  loops: readonly (readonly PdfMeasureVertex[])[]
  /** The view in words, for the report. */
  where: string
}

/** What `areaZonesMutation` did. */
export interface AreaZoneReport {
  setId: string
  added: number
  updated: number
  /** The areas with a zone added or updated, each once in the plan's order. */
  areaNames: string[]
  /** Each zone left out, with why. */
  skipped: { where: string; name: string; reason: string }[]
}

/**
 * Places `zones` in the choice field named `setName` (made when missing): see the file comment.
 * `onDone` receives what it did. `options.author` is the new zones' author.
 */
export function areaZonesMutation(
  setName: string,
  zones: readonly AreaZoneInput[],
  options?: MarkupCommandOptions & { author?: string; onDone?: (report: AreaZoneReport) => void },
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const setId = choiceFieldNamed(candidate, setName.trim(), options, base).id
    const report: AreaZoneReport = { setId, added: 0, updated: 0, areaNames: [], skipped: [] }
    const placed = (name: string) => {
      if (!report.areaNames.includes(name)) report.areaNames.push(name)
    }
    const pages = new Set(candidate.pages.map((page) => page.id))
    const now = markupCommandTime(options)
    for (const zone of zones) {
      const skip = (reason: string) =>
        report.skipped.push({ where: zone.where, name: zone.name, reason })
      if (!pages.has(zone.pageId)) {
        skip('The page is not in the document.')
        continue
      }
      const existing = zoneMarkups(candidate.records.markups).find(
        (entry) =>
          entry.pageId === zone.pageId &&
          fieldNameKey(zoneChoiceOf(entry, setId) ?? '\u0000') === fieldNameKey(zone.name),
      )
      const refusal = zonePlacementRefusal(
        zoneMarkups(candidate.records.markups),
        { [setId]: zone.name },
        zone.pageId,
        zone.loops,
        existing?.id,
      )
      if (refusal) {
        skip(refusal)
        continue
      }
      if (existing) {
        if (existing.locked) {
          skip('The zone is locked.')
          continue
        }
        const markup = candidate.records.markups.find((entry) => entry.id === existing.id)
        if (markup && isZoneMarkup(markup)) {
          markup.geometry = { loops: copyLoops(zone.loops) }
          markup.modifiedAt = now
          report.updated++
          placed(zone.name)
        }
        continue
      }
      addZoneMutation(
        { zoneFields: { [setId]: zone.name }, pageId: zone.pageId, loops: zone.loops },
        options,
      )(candidate, base)
      report.added++
      placed(zone.name)
    }
    options?.onDone?.(report)
  }
}

/** Everything the Drawing index's Takeoff categories hands over for one PDF. */
export interface TakeoffCategoriesInput {
  categories: readonly ViewCategoryInput[]
  /** The areas' zones, placed in `areasSetName`; none: no Areas set is made. */
  areas: readonly AreaZoneInput[]
  areasSetName: string
  /** See `ViewCategoryOptions.scopePageIds`. */
  scopePageIds?: readonly string[]
}

export interface TakeoffCategoriesReport {
  categories: ViewCategoryReport[]
  areas: AreaZoneReport | null
}

/** The sets by view and the areas' zones of `input` as one command (one undo step). */
export function takeoffCategoriesMutation(
  input: TakeoffCategoriesInput,
  options?: Pick<ViewCategoryOptions, 'now' | 'newId' | 'isChoiceHeld'> & {
    author?: string
    onDone?: (report: TakeoffCategoriesReport) => void
  },
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    if (!input.categories.length && !input.areas.length)
      refuse(
        'No view of this PDF has a level, an aspect or a discipline, and no area falls on one.',
      )
    const report: TakeoffCategoriesReport = { categories: [], areas: null }
    viewCategoriesMutation(input.categories, {
      ...options,
      ...(input.scopePageIds ? { scopePageIds: input.scopePageIds } : {}),
      onDone: (reports) => (report.categories = reports),
    })(candidate, base)
    if (input.areas.length)
      areaZonesMutation(input.areasSetName, input.areas, {
        ...options,
        onDone: (areas) => (report.areas = areas),
      })(candidate, base)
    options?.onDone?.(report)
  }
}

/** One field of a plan: what applying it does, or why it cannot. */
export interface PlannedViewCategory {
  input: ViewCategoryInput
  report: ViewCategoryReport | null
  refusal: string | null
}

/** What `takeoffCategoriesMutation` would do to a document, field by field. */
export interface TakeoffCategoriesPlan {
  categories: PlannedViewCategory[]
  /** Null: no area falls on a view in the scope. */
  areas: { report: AreaZoneReport | null; refusal: string | null } | null
}

/**
 * `takeoffCategoriesMutation`'s answer with no change to `document` (TFI1): its own commands, run on
 * a copy in the same order. A field that would refuse is reported as such, so the others can go on
 * without it.
 */
export function planTakeoffCategories(
  document: PdfDocument,
  input: TakeoffCategoriesInput,
  options?: Pick<ViewCategoryOptions, 'isChoiceHeld'>,
): TakeoffCategoriesPlan {
  const candidate = clonePdfDocument(document)
  const refusalOf = (run: () => void): string | null => {
    try {
      run()
      return null
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }
  const categories = input.categories.map((category): PlannedViewCategory => {
    let report: ViewCategoryReport | null = null
    const refusal = refusalOf(() =>
      viewCategoriesMutation([category], {
        ...options,
        ...(input.scopePageIds ? { scopePageIds: input.scopePageIds } : {}),
        onDone: ([done]) => (report = done),
      })(candidate, document),
    )
    return { input: category, report, refusal }
  })
  if (!input.areas.length) return { categories, areas: null }
  let report: AreaZoneReport | null = null
  const refusal = refusalOf(() =>
    areaZonesMutation(input.areasSetName, input.areas, { onDone: (done) => (report = done) })(
      candidate,
      document,
    ),
  )
  return { categories, areas: { report, refusal } }
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/** What `takeoffCategoriesMutation` did, in words (the Drawing index's notice). */
export function takeoffCategoriesText(
  report: TakeoffCategoriesReport,
  names: Readonly<Record<PdfViewTag, string>>,
): string {
  const parts = report.categories.map(
    (entry) =>
      `${names[entry.tag]} by view on ${plural(entry.views, entry.tag === 'discipline' ? 'sheet' : 'view')}` +
      (entry.removed.length ? ` (${plural(entry.removed.length, 'unused choice')} removed)` : ''),
  )
  const areas = report.areas
  if (areas)
    parts.push(
      [
        `areas: ${plural(areas.added, 'zone')} added`,
        areas.updated ? `${areas.updated} updated` : null,
        areas.skipped.length
          ? `${areas.skipped.length} skipped (${areas.skipped[0].reason})`
          : null,
      ]
        .filter(Boolean)
        .join(', '),
    )
  return parts.length ? `Takeoff categories: ${parts.join('; ')}.` : 'Nothing to do.'
}
