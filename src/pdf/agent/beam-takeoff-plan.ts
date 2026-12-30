/**
 * Take off beams: the beams placed from beam tags (`../drawing-index/beams.ts`) become Linear
 * markups of the open PDF, one condition per beam mark, following `model_takeoff`
 * (`./model-takeoff-plan.ts`):
 *
 * - **Markups:** a Linear markup along each beam's centre line, on the page of its tags.
 * - **Conditions:** one Linear condition per mark ("Beam B12"), drawn as a band of the beam's
 *   width (Thickness), its depth as the condition's Height (side area and volume), in the takeoff
 *   folder "Beam takeoff"; the markups on the layer "Beam takeoff". Found again by name.
 * - **Re-runs:** each markup names its tag in the Markups List text column "Beam tag" ("B12
 *   [tag:4:…]"); a run again updates the markups whose beam moved or whose condition changed and
 *   leaves the others. A beam is never deleted.
 * - **Counted once on linked sheets** (`../drawing-index/linked-sheets.ts`): a beam already measured
 *   on a sheet linked to its page (the same condition, at the same place once mapped) is left out
 *   and reported, so the half and the overall plan never both count it.
 * - A page with no scale where the beams go gets the scale of their view.
 * - **Depth needed:** a mark whose schedule gives no depth (none, or a word: `48" x VARIES`) gets
 *   no Height and is listed in `depthNeeded` (with the depth as written), never left blank quietly.
 *
 * One mutation, one undo step.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { SetSheetToSheetLink } from '../../persistence/set-findings'
import { setScaleMutation } from '../commands/calibrations'
import { addLayerMutation } from '../commands/layers'
import { addMarkupsMutation, setMarkupGeometriesMutation } from '../commands/markups'
import type { PdfMeasurementValuesPatch } from '../commands/measurement-types'
import {
  addConditionMutation,
  addTakeoffFolderMutation,
  editConditionMutation,
  reassignConditionMutation,
} from '../commands/takeoff'
import type { PlacedBeam } from '../drawing/beam-edges'
import { foldMark } from '../drawing/schedule'
import type { BeamPage } from '../drawing-index/beams'
import { LINKED_SHEETS, linkMapMm, linksOnto } from '../drawing-index/linked-sheets'
import { addCustomColumnMutation } from '../list/commands'
import { scaleAt } from '../measure/scale'
import { ratioScaleInput } from '../measure/scale-list'
import { folderNamedBy, scheduleFamilyFolder } from '../model/condition-family'
import { newPdfId, type PdfDocument } from '../model/document'
import { createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import { conditionSizes } from '../model/measurement-type'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'

/** The names the takeoff finds its own column, folder and layer by. */
export const BEAM_TAKEOFF_NAMES = Object.freeze({
  tagColumn: 'Beam tag',
  folder: 'Beam takeoff',
  layer: 'Beam takeoff',
  /** A condition's name for a mark. */
  condition: (mark: string) => `Beam ${mark}`,
})

const KIND = 'measure-polylength' as const

/** The beams of one page to take off (`readBeamPages`). */
export type BeamTakeoffPage = Pick<BeamPage, 'pageId' | 'beams' | 'ratio' | 'family'>

export interface BeamTakeoffReport {
  conditions: { id: string; name: string; mark: string; created: boolean }[]
  created: { markupId: string; mark: string; pageId: string; tagId: string }[]
  updated: { markupId: string; mark: string; pageId: string; tagId: string; changed: string[] }[]
  unchanged: number
  /** The beams `unchanged` counts (the dialog says which). */
  unchangedBeams: { markupId: string; mark: string; pageId: string; tagId: string }[]
  /** Beams already measured on a linked sheet (counted there, left out here). */
  onLinkedSheet: { mark: string; pageId: string; tagId: string; markupId: string; linkId: string }[]
  /** Locked markups that needed a change, left as they are. */
  locked: { markupId: string; mark: string; pageId: string; tagId: string }[]
  /** Pages given a scale from their view (they had none where the beams go). */
  calibrated: { pageId: string; ratio: number }[]
  /**
   * Marks whose condition got no depth (Height): the schedule's depth varies (`text` as written,
   * "VARIES") or is not given. Once per mark.
   */
  depthNeeded: {
    mark: string
    conditionId: string
    depth: 'varies' | 'unknown'
    text?: string
  }[]
}

export interface BeamTakeoffPlan {
  /** Null when nothing changes. */
  mutate: HistoryMutation<PdfDocument> | null
  report: BeamTakeoffReport
  markupIds: string[]
}

const GRID = 0.01
const snap = (value: number) => Math.round(value / GRID) * GRID
const sameNumber = (a: number | null | undefined, b: number | null | undefined) =>
  (a ?? null) === null || (b ?? null) === null
    ? (a ?? null) === (b ?? null)
    : Math.abs((a as number) - (b as number)) < 0.5

/** The tag a Beam tag value names ("B12 [tag:4:ab]"), or null. */
export function parseBeamTagValue(value: unknown): { mark: string; tagId: string } | null {
  if (typeof value !== 'string') return null
  const match = /^(.*?)\s*\[([^[\]]+)\]\s*$/.exec(value)
  return match ? { mark: match[1], tagId: match[2] } : null
}
const tagValue = (mark: string, tagId: string) => `${mark} [${tagId}]`

const pointsOf = (markup: PdfMarkup): { x: number; y: number }[] =>
  ((markup as { geometry?: { points?: { x: number; y: number }[] } }).geometry?.points ?? []).map(
    (p) => ({ x: p.x, y: p.y }),
  )

/** Whether the line `a` and `b` lie on one another (either direction) within `mm`. */
const sameLine = (
  a: readonly { x: number; y: number }[],
  b: readonly { x: number; y: number }[],
  mm: number,
) => {
  if (a.length !== 2 || b.length < 2) return false
  const first = b[0]
  const last = b[b.length - 1]
  const d = (p: { x: number; y: number }, q: { x: number; y: number }) =>
    Math.hypot(p.x - q.x, p.y - q.y)
  return (
    (d(a[0], first) <= mm && d(a[1], last) <= mm) || (d(a[0], last) <= mm && d(a[1], first) <= mm)
  )
}

/** The values of a mark's condition: a band of the beam's width, its depth as Height. */
function conditionValues(beam: PlacedBeam): PdfMeasurementValuesPatch {
  return {
    drawAs: 'band',
    ...(beam.widthMm ? { thicknessMm: Math.round(beam.widthMm * 10) / 10 } : {}),
    justification: 'center',
    ...(beam.depthMm ? { quantities: { heightMm: Math.round(beam.depthMm * 10) / 10 } } : {}),
  }
}

/** Whether condition values already hold `values`. */
function hasValues(
  type: PdfDocument['records']['measurementTypes'][number],
  values: PdfMeasurementValuesPatch,
): boolean {
  for (const [key, value] of Object.entries(values)) {
    if (key === 'quantities') {
      for (const [q, v] of Object.entries(value as Record<string, number>))
        if (!sameNumber((conditionSizes(type) as Record<string, number | null>)[q], v)) return false
    } else {
      const own = (type as unknown as Record<string, unknown>)[key]
      if (typeof value === 'number' ? !sameNumber(own as number, value) : own !== value)
        return false
    }
  }
  return true
}

/**
 * The plan of taking off `pages`' beams in `document`: what to create and update, as one mutation,
 * and its report. `links`: the set's sheet-to-sheet links (a beam measured on a linked sheet is
 * left out). `author` and `now` stamp new markups.
 */
export function planBeamTakeoff(
  document: PdfDocument,
  pages: readonly BeamTakeoffPage[],
  options: {
    author: string
    now: string
    links?: readonly SetSheetToSheetLink[]
    /** The family (folder id, name or path) new conditions land in. */
    family?: string
    /**
     * The document a page is drawn from, as links name it (a Sheets tab's sheet files); absent:
     * `document` itself.
     */
    documentOf?: (pageId: string) => string
  },
): BeamTakeoffPlan | string {
  const documentOf = options.documentOf ?? (() => document.documentId)
  for (const page of pages)
    if (!document.pages.some((entry) => entry.id === page.pageId))
      return `The page ${page.pageId} is not a current page of the PDF.`
  const report: BeamTakeoffReport = {
    conditions: [],
    created: [],
    updated: [],
    unchanged: 0,
    unchangedBeams: [],
    onLinkedSheet: [],
    locked: [],
    calibrated: [],
    depthNeeded: [],
  }
  const records = document.records
  const tagColumn = records.markupsList.customColumns.find(
    (column) =>
      column.kind === 'text' &&
      column.name.trim().toLowerCase() === BEAM_TAKEOFF_NAMES.tagColumn.toLowerCase(),
  )
  const tagColumnId = tagColumn?.id ?? newPdfId()
  // The family asked for, else the one the template names for beam schedules, else the takeoff's
  // own folder; a family named but missing is made at the top level.
  const folderName = options.family?.trim() || BEAM_TAKEOFF_NAMES.folder
  const folder = options.family?.trim()
    ? folderNamedBy(records.takeoffFolders, folderName)
    : (scheduleFamilyFolder(records.takeoffFolders, 'beam') ??
      records.takeoffFolders.find(
        (entry) =>
          entry.parentId === null && entry.name.trim().toLowerCase() === folderName.toLowerCase(),
      ))
  const folderId = folder?.id ?? newPdfId()
  const layer = document.layers.find(
    (entry) => entry.name.trim().toLowerCase() === BEAM_TAKEOFF_NAMES.layer.toLowerCase(),
  )
  const layerId = layer?.id ?? newPdfId()

  // The takeoff's markups by tag, and the conditions by name.
  // By page and tag: a tag's entry id names its page already; the page keeps it so.
  const byTag = new Map<string, PdfMeasurementMarkup>()
  for (const markup of records.markups) {
    if (markup.kind !== KIND) continue
    const named = parseBeamTagValue(markup.customValues?.[tagColumnId])
    if (named) byTag.set(`${markup.pageId}|${named.tagId}`, markup as PdfMeasurementMarkup)
  }
  const typeName = new Map(records.measurementTypes.map((type) => [type.id, type.name]))
  // Names are unique per kind: a mark's condition is found wherever it was moved (a family).
  const conditionNamed = (name: string) =>
    records.measurementTypes.find(
      (type) => type.kind === KIND && type.name.trim().toLowerCase() === name.toLowerCase(),
    )

  const steps: HistoryMutation<PdfDocument>[] = []
  if (!tagColumn)
    steps.push(
      addCustomColumnMutation(
        { name: BEAM_TAKEOFF_NAMES.tagColumn, kind: 'text' },
        { newId: () => tagColumnId },
      ),
    )
  const conditionOf = new Map<string, string>()
  let needFolder = false
  const condition = (beam: PlacedBeam): string => {
    const key = foldMark(beam.mark)
    const known = conditionOf.get(key)
    if (known) return known
    const name = BEAM_TAKEOFF_NAMES.condition(beam.mark)
    const values = conditionValues(beam)
    const found = conditionNamed(name)
    const id = found?.id ?? newPdfId()
    // A Height set by hand on the condition stands.
    const height = found ? conditionSizes(found).heightMm : null
    if (!beam.depthMm && !height)
      report.depthNeeded.push({
        mark: beam.mark,
        conditionId: id,
        ...(beam.depthVaries
          ? { depth: 'varies' as const, text: beam.depthVaries }
          : { depth: 'unknown' as const }),
      })
    if (found) {
      conditionOf.set(key, found.id)
      if (!hasValues(found, values)) steps.push(editConditionMutation(found.id, { values }))
      report.conditions.push({ id: found.id, name: found.name, mark: beam.mark, created: false })
      return found.id
    }
    needFolder ||= !folder
    conditionOf.set(key, id)
    steps.push(
      addConditionMutation(
        { kind: KIND, name, folderId, values },
        { newId: () => id, onAdded: () => {} },
      ),
    )
    report.conditions.push({ id, name, mark: beam.mark, created: true })
    return id
  }

  /** A markup of `mark`'s condition on a linked sheet at the beam's place, if any. */
  const measuredOnLinkedSheet = (pageId: string, beam: PlacedBeam) => {
    for (const { link, from } of linksOnto(options.links ?? [], documentOf(pageId), pageId)) {
      // `linksOnto` gives the links drawing another sheet onto this page; map this page's points
      // onto that other sheet (the reverse direction).
      const other = from === 'pdf' ? link.pdf : link.to
      if (
        !document.pages.some((page) => page.id === other.pageId) ||
        other.documentId !== documentOf(other.pageId)
      )
        continue
      const map = linkMapMm(link, from === 'pdf' ? 'to' : 'pdf')
      if (!map) continue
      const mapped = [map(beam.from), map(beam.to)]
      const name = BEAM_TAKEOFF_NAMES.condition(beam.mark).toLowerCase()
      const found = records.markups.find(
        (markup) =>
          markup.pageId === other.pageId &&
          markup.kind === KIND &&
          (typeName.get((markup as PdfMeasurementMarkup).typeId ?? '') ?? '')
            .trim()
            .toLowerCase() === name &&
          sameLine(mapped, pointsOf(markup), LINKED_SHEETS.samePlaceMm),
      )
      if (found) return { markupId: found.id, linkId: link.id }
    }
    return null
  }

  const markupIds: string[] = []
  const newMarkups: {
    id: string
    pageId: string
    typeId: string
    points: { x: number; y: number }[]
    value: string
  }[] = []
  let needLayer = false
  const calibrations: HistoryMutation<PdfDocument>[] = []
  for (const page of pages) {
    let scaled = false
    for (const beam of page.beams) {
      const points = [
        { x: snap(beam.from.x), y: snap(beam.from.y) },
        { x: snap(beam.to.x), y: snap(beam.to.y) },
      ]
      const tagId = beam.tagIds[0]
      const current = beam.tagIds.map((id) => byTag.get(`${page.pageId}|${id}`)).find(Boolean)
      if (!current) {
        const linked = measuredOnLinkedSheet(page.pageId, beam)
        if (linked) {
          report.onLinkedSheet.push({ mark: beam.mark, pageId: page.pageId, tagId, ...linked })
          continue
        }
      }
      const typeId = condition(beam)
      const value = tagValue(beam.mark, tagId)
      if (!current) {
        needLayer ||= !layer
        const id = newPdfId()
        newMarkups.push({ id, pageId: page.pageId, typeId, points, value })
        report.created.push({ markupId: id, mark: beam.mark, pageId: page.pageId, tagId })
        markupIds.push(id)
        if (!scaled && !scaleAt(document, page.pageId, points[0]) && page.ratio) {
          const family = page.family ?? 'imperial'
          const input = ratioScaleInput(page.ratio, family, defaultMeasureFormat(family))
          calibrations.push(setScaleMutation({ kind: 'page' }, [page.pageId], input))
          report.calibrated.push({ pageId: page.pageId, ratio: Number(input.ratio.toPrecision(6)) })
          scaled = true
        }
        continue
      }
      markupIds.push(current.id)
      const changed: string[] = []
      if (current.typeId !== typeId) changed.push('condition')
      if (!sameLine(points, pointsOf(current), GRID * 2)) changed.push('geometry')
      if (!changed.length) {
        report.unchanged++
        report.unchangedBeams.push({
          markupId: current.id,
          mark: beam.mark,
          pageId: page.pageId,
          tagId,
        })
        continue
      }
      if (current.locked) {
        report.locked.push({ markupId: current.id, mark: beam.mark, pageId: page.pageId, tagId })
        continue
      }
      if (changed.includes('condition')) steps.push(reassignConditionMutation([current.id], typeId))
      if (changed.includes('geometry'))
        steps.push(setMarkupGeometriesMutation([{ id: current.id, geometry: { points } as never }]))
      report.updated.push({
        markupId: current.id,
        mark: beam.mark,
        pageId: page.pageId,
        tagId,
        changed,
      })
    }
  }
  if (needFolder)
    steps.unshift(addTakeoffFolderMutation(folderName, null, { newId: () => folderId }))
  if (!steps.length && !newMarkups.length && !calibrations.length)
    return { mutate: null, report, markupIds }
  const mutate: HistoryMutation<PdfDocument> = (candidate, base) => {
    if (needLayer)
      addLayerMutation(BEAM_TAKEOFF_NAMES.layer, { newId: () => layerId })(candidate, base)
    for (const step of calibrations) step(candidate, base)
    for (const step of steps) step(candidate, base)
    if (newMarkups.length)
      addMarkupsMutation(
        newMarkups.map(
          ({ id, pageId, typeId, points, value }) =>
            ({
              ...(createMeasurementMarkup(
                candidate,
                {
                  kind: KIND,
                  pageId,
                  geometry: { points } as never,
                  author: options.author,
                  at: options.now,
                  typeId,
                },
                () => id,
              ) as PdfMarkup),
              layerId,
              customValues: { [tagColumnId]: value },
            }) as PdfMarkup,
        ),
        { now: options.now },
      )(candidate, base)
  }
  return { mutate, report, markupIds }
}
