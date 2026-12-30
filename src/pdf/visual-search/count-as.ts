/**
 * Count as: the one implementation behind the Visual Search section's Count as and the agent's
 * `place_symbol_counts`. The hits become count markups in one undo step: one count markup per page
 * per condition, a point per hit at its pose point, the pose's rotation in `rotations` and the
 * hit's tag in `marks`. A hit within `dedupeMm` of a point of the same condition on its page (one
 * already there, or one written in this step) is Already counted and not added, so the same search
 * counted twice adds nothing.
 *
 * Conditions: an existing count condition (by id, or by name), or a new one (sized when the
 * template has a round or rectangular footprint, `detectFootprint`; an existing count condition of
 * that name is reused). The hits are grouped by `SSR-3`'s `countAsGroups`: with **One condition per
 * tag** (`per-mark`, the default) tagged hits go to a condition per tag named by `conditionNameFor`
 * ("Door D1"), one of that name reused, else made when it gets a point (a copy of the base
 * condition when there is one, so it keeps its look and folder; else a new one); untagged hits go
 * to the base condition. **One condition with marks** (`with-marks`) puts every hit in the base
 * condition, marks kept on the points.
 *
 * With `save`, the search is saved in the same step (`SSR-5`'s `saveVisualSearchMutation`): the
 * count markups carry its `searchId`, so it re-runs on revisions and new pages.
 *
 * Counts are written to this document only: the history is per document (a step cannot span two
 * PDFs), so hits on other members of the set are reported (`missingPage`) and counted when that PDF
 * is the active one.
 */
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'
import type { HistoryMutation } from '../../shell/history/document-history'
import { addMarkupsMutation, refuse } from '../commands/markups'
import type { PdfMeasurementValuesPatch } from '../commands/measurement-types'
import { addConditionMutation, duplicateConditionMutation } from '../commands/takeoff'
import type { PdfCountFootprint } from '../measure/count-footprint'
import { countGeometry } from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import { createMeasurementMarkup } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasurementType } from '../model/measurement-type'
import { countAsGroups, DEFAULT_COUNT_AS_MARKS, type VisualCountAsMarks } from './marks'
import type { VisualHit, VisualSearchOptions, VisualTemplate } from './model'
import { saveVisualSearchMutation } from './saved-commands'

/** How tagged hits are split: one condition per tag, or one with marks. */
export type CountAsMarks = VisualCountAsMarks
export { DEFAULT_COUNT_AS_MARKS }

export type CountAsCondition =
  /** An existing count condition, by id (or by name, as the agent may give it). */
  | { kind: 'existing'; typeId: string }
  /** A new condition (a count condition of that name is reused), in `folderId` when given. */
  | {
      kind: 'new'
      name: string
      footprint?: PdfCountFootprint | null
      folderId?: string | null
    }

export interface CountAsInput {
  hits: readonly VisualHit[]
  /**
   * The document page of a hit, or null when it is not on this document; default the hit's
   * `pageId` (the set walk's), else its place in the page order, on this document only.
   */
  pageIdOf?(hit: VisualHit): string | null
  condition: CountAsCondition
  /** Default `per-mark`. */
  marks?: CountAsMarks
  author: string
  now?: string
  newId?: () => string
  /** Paper mm; default `PDF_VISUAL_SEARCH.dedupeMm`. */
  dedupeMm?: number
  /**
   * Refuse with "Nothing new to count" when no point would be added, so no empty step is made
   * (the section; default true). `place_symbol_counts` reports the nothing instead.
   */
  refuseNothingNew?: boolean
  /**
   * The search is saved with the counts in the same step: the count markups carry its `searchId`;
   * with `id` and `extend`, a search saved already takes these counts.
   */
  save?: CountAsSave
}

/** What Count as saves of its search (`saveVisualSearchMutation`). */
export interface CountAsSave {
  /** Default the base condition's name. */
  name?: string
  template: VisualTemplate
  picture?: string | null
  options: VisualSearchOptions
  /** Hits the user rejected: kept as rejected decisions. */
  rejected: readonly VisualHit[]
  /** Every page the search searched, by document. */
  searchedPages: readonly { documentId: string; pageId: string }[]
  id?: string
  extend?: boolean
}

/** One condition counted on. */
export interface CountAsConditionReport {
  id: string
  name: string
  /** Made by this Count as. */
  created: boolean
  /** Points added, and the pages (markups) they were added on. */
  points: number
  pages: number
  markupIds: string[]
}

export interface CountAsReport {
  /** Points written. */
  counted: number
  /** Pages written to. */
  sheets: number
  /** Hits not written because a point of the condition was there (P11). */
  alreadyCounted: number
  /** Hits whose page is not in this document (another PDF of the set, or a page removed). */
  missingPage: number
  /** Hits written, and those Already counted (both are done with). */
  countedHitIds: string[]
  alreadyHitIds: string[]
  /** The conditions written to, in order. */
  conditions: CountAsConditionReport[]
  /** The saved search the counts carry (`input.save`), when something was counted. */
  searchId?: string
}

/** "Counted 410 on 23 sheets (2 already counted)". */
export function countAsMessage(report: CountAsReport): string {
  const sheets = report.sheets === 1 ? '1 sheet' : `${report.sheets} sheets`
  const already = report.alreadyCounted ? ` (${report.alreadyCounted} already counted)` : ''
  if (!report.counted)
    return report.alreadyCounted
      ? `Nothing new to count: ${report.alreadyCounted} already counted`
      : 'Nothing to count'
  return `Counted ${report.counted} on ${sheets}${already}`
}

const footprintValues = (footprint: PdfCountFootprint): PdfMeasurementValuesPatch =>
  footprint.shape === 'round'
    ? { countShape: 'round', countDiameterMm: footprint.diameterMm }
    : {
        countShape: 'rectangular',
        countWidthMm: footprint.widthMm,
        countLengthMm: footprint.lengthMm,
      }

const isCountType = (type: PdfMeasurementType) => type.kind === 'measure-count'

/** A count condition of `document` by id, else by name (without case). */
export function countConditionNamed(
  document: Pick<PdfDocument, 'records'>,
  ref: string,
): PdfMeasurementType | null {
  const types = document.records.measurementTypes.filter(isCountType)
  const folded = ref.trim().toLowerCase()
  return (
    types.find((type) => type.id === ref) ??
    types.find((type) => type.name.trim().toLowerCase() === folded) ??
    null
  )
}

/** The points of `typeId`'s count markups on `pageId`. */
function countedPoints(document: PdfDocument, typeId: string, pageId: string) {
  return document.records.markups.flatMap((markup: PdfMarkup) =>
    markup.kind === 'measure-count' &&
    markup.pageId === pageId &&
    (markup as { typeId?: string }).typeId === typeId
      ? (markup.geometry as { points: { x: number; y: number }[] }).points
      : [],
  )
}

/** The default page of a hit: its `pageId`, else its place in the page order, on this document. */
export function hitPageId(document: PdfDocument, hit: VisualHit): string | null {
  if (hit.documentId !== document.documentId) return null
  const pageId = hit.pageId ?? document.pages[hit.pageIndex]?.id
  return pageId && document.pages.some((page) => page.id === pageId) ? pageId : null
}

/**
 * The Count as step; `report` gets what it wrote (called while the step runs, so after a refusal
 * nothing it said holds).
 */
export function countAsMutation(
  input: CountAsInput,
  report?: (report: CountAsReport) => void,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const dedupeMm = input.dedupeMm ?? PDF_VISUAL_SEARCH.dedupeMm
    const options = {
      ...(input.now ? { now: input.now } : {}),
      ...(input.newId ? { newId: input.newId } : {}),
    }
    const pageIdOf = (hit: VisualHit) =>
      input.pageIdOf ? input.pageIdOf(hit) : hitPageId(candidate, hit)
    const located = input.hits.filter((hit) => pageIdOf(hit))
    const missingPage = input.hits.length - located.length
    if (!located.length) refuse('None of the hits is on a page of this PDF.')
    const chosen = input.condition
    const existing =
      chosen.kind === 'existing' ? countConditionNamed(candidate, chosen.typeId) : null
    if (chosen.kind === 'existing' && !existing) refuse('Choose a count condition.')
    const baseName = existing ? existing.name : chosen.kind === 'new' ? chosen.name.trim() : ''
    if (!baseName) refuse('A condition needs a name.')
    /** The base condition: the chosen one, else a count condition of the new name. */
    const baseType = existing ?? countConditionNamed(candidate, baseName)
    const footprint = chosen.kind === 'new' ? (chosen.footprint ?? null) : null
    const folderId = chosen.kind === 'new' ? (chosen.folderId ?? null) : null

    /** The condition of a group's name, made when missing. */
    const conditionFor = (name: string): { id: string; created: boolean } => {
      if (name === baseName && baseType) return { id: baseType.id, created: false }
      const found = countConditionNamed(candidate, name)
      if (found) return { id: found.id, created: false }
      let added = ''
      const onAdded = (id: string) => {
        added = id
      }
      if (baseType)
        duplicateConditionMutation(baseType.id, { ...options, onAdded }, { name })(candidate, base)
      else
        addConditionMutation(
          {
            kind: 'measure-count',
            name,
            folderId,
            ...(footprint ? { values: footprintValues(footprint) } : {}),
          },
          { ...options, onAdded },
        )(candidate, base)
      if (!added) refuse(`The condition "${name}" could not be made.`)
      return { id: added, created: true }
    }

    const out: CountAsReport = {
      counted: 0,
      sheets: 0,
      alreadyCounted: 0,
      missingPage,
      countedHitIds: [],
      alreadyHitIds: [],
      conditions: [],
    }
    const sheets = new Set<string>()
    const markups: PdfMarkup[] = []
    const groups = countAsGroups(located, {
      baseName,
      marks: input.marks ?? DEFAULT_COUNT_AS_MARKS,
      conditions: candidate.records.measurementTypes,
    })
    const markConditions: { mark: string; conditionId: string }[] = []
    let baseConditionId = baseType?.id ?? null
    for (const group of groups) {
      // The group of the base name (the untagged hits, or all with marks) is the base condition.
      const isBase = group.name.toLowerCase() === baseName.toLowerCase()
      const name = isBase ? baseName : group.name
      let condition: { id: string; created: boolean } | null =
        isBase && baseType
          ? { id: baseType.id, created: false }
          : group.conditionId
            ? { id: group.conditionId, created: false }
            : null
      const entry: CountAsConditionReport = {
        id: condition?.id ?? '',
        name,
        created: false,
        points: 0,
        pages: 0,
        markupIds: [],
      }
      const byPage = new Map<string, VisualHit[]>()
      for (const page of group.pages)
        for (const hit of page.hits) {
          const pageId = pageIdOf(hit)!
          const list = byPage.get(pageId)
          if (list) list.push(hit)
          else byPage.set(pageId, [hit])
        }
      for (const [pageId, pageHits] of byPage) {
        const taken = condition ? [...countedPoints(candidate, condition.id, pageId)] : []
        const kept: VisualHit[] = []
        for (const hit of pageHits) {
          const { x, y } = hit.pose
          if (taken.some((point) => Math.hypot(point.x - x, point.y - y) <= dedupeMm)) {
            out.alreadyCounted++
            out.alreadyHitIds.push(hit.id)
            continue
          }
          taken.push({ x, y })
          kept.push(hit)
        }
        if (!kept.length) continue
        condition ??= conditionFor(name)
        entry.id = condition.id
        entry.created = condition.created
        const marks = kept.map((hit) => hit.mark?.trim() ?? '')
        const geometry = countGeometry(
          kept.map((hit) => ({ x: hit.pose.x, y: hit.pose.y })),
          { rotations: kept.map((hit) => hit.pose.rotation), marks },
        )
        const markup = createMeasurementMarkup(
          candidate,
          {
            kind: 'measure-count',
            pageId,
            geometry,
            author: input.author,
            ...(input.now ? { at: input.now } : {}),
            typeId: condition.id,
          },
          input.newId,
        ) as unknown as PdfMarkup
        markups.push(markup)
        entry.markupIds.push(markup.id)
        entry.points += kept.length
        entry.pages++
        out.counted += kept.length
        out.countedHitIds.push(...kept.map((hit) => hit.id))
        sheets.add(pageId)
      }
      if (entry.points) {
        if (isBase) baseConditionId = entry.id
        else if (group.marks.length === 1 && group.marks[0])
          markConditions.push({ mark: group.marks[0], conditionId: entry.id })
        const type = candidate.records.measurementTypes.find((t) => t.id === entry.id)
        if (type) entry.name = type.name
        out.conditions.push(entry)
      }
    }
    out.sheets = sheets.size
    // Nothing new: no step at all (a condition made for it is dropped with the refusal).
    if (!markups.length && input.refuseNothingNew !== false) refuse(countAsMessage(out))
    if (markups.length) {
      addMarkupsMutation(markups, options)(candidate, base)
      const save = input.save
      if (save)
        saveVisualSearchMutation(
          {
            name: save.name ?? baseName,
            template: save.template,
            ...(save.picture ? { picture: save.picture } : {}),
            options: save.options,
            marks: input.marks ?? DEFAULT_COUNT_AS_MARKS,
            conditionId: baseConditionId,
            ...(markConditions.length ? { markConditions } : {}),
            rejected: save.rejected,
            searchedPages: save.searchedPages,
            markupIds: markups.map((markup) => markup.id),
            ...(save.id ? { id: save.id } : {}),
            ...(save.extend ? { extend: true } : {}),
          },
          {
            ...options,
            onSaved: (id) => {
              out.searchId = id
            },
          },
        )(candidate, base)
    }
    report?.(out)
  }
}
