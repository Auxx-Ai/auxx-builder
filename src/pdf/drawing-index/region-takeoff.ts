/**
 * Accepting slab regions (`DI-13` design; and "Links with the takeoff categories plan"): accepted
 * proposals become Area markups of their thickness's condition, one undo step of the PDF, planned
 * here as one mutation (as `model_takeoff` plans its markups, `../agent/model-takeoff-plan.ts`).
 *
 * - **Markups:** an Area per accepted proposal (its candidate, another candidate, or an adjusted
 *   outline), on the layer "Slab regions", naming the callout in the Markups List text column
 *   "Region callout" ("14" CONC SLAB [region:51:…]"). Accepting a callout already taken off
 *   updates its Area (outline, condition) instead of adding one, also when the page was read again
 *   and the callout's entry id changed (the Area is found by its face). Two proposals of one face
 *   in one acceptance make one Area; the second is skipped.
 * - **Conditions:** per role and thickness, as `thicknessGroups` maps them (an existing condition of
 *   that depth, priced first; else one named in its folder; else a new one with that Thickness, or
 *   none for a region of no thickness), mats in "Slabs on grade", slabs and infill in "Suspended
 *   decks", folders found by name or made.
 * - **Holes:** void openings of the page inside an accepted Area become its holes, each with the
 *   opening's suggestion ("OPEN", "SHAFT" or a large void an Opening), and an accepted infill
 *   inside a slab is its own Area and a hole in the slab (R4). An accepted slab or mat inside
 *   another (a stepped part) is its own Area of its own thickness and a hole suggested as Other
 *   slab in the one around it, so nothing is counted twice and the outer outline stays whole. A
 *   hole that would cross the outline or another hole is left out and reported.
 * - **Suggestions**: the names are labels, written by name to the first holes field of the
 *   condition's family holding that choice; else the hole stays plain and comes out of the Area as
 *   any hole does. Nothing saved holds a fixed kind. A hole an Area already holds a value for keeps
 *   it when accepted again.
 */
import { cleanGeneratedLoop } from '../model/generated-outline'
import type { Point2 } from '../../geometry/vec2'
import type { HistoryMutation } from '../../shell/history/document-history'
import { addLayerMutation } from '../commands/layers'
import { addMarkupsMutation, setMarkupGeometriesMutation } from '../commands/markups'
import {
  addConditionMutation,
  addTakeoffFolderMutation,
  reassignConditionMutation,
} from '../commands/takeoff'
import { addFieldMutation, setFieldDefaultMutation } from '../commands/field-list'
import { addCustomColumnMutation, editMarkupsListCustomCellMutation } from '../list/commands'
import {
  FIXED_INPUT_IDS,
  FIXED_INPUT_NAMES,
  OLD_DEPTH_NAME,
} from '../../project-records/fixed-fields'
import { scaleAt } from '../measure/scale'
import { newPdfId, type PdfDocument } from '../model/document'
import { createMeasurementMarkup } from '../model/factory'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { regionIssues } from '../model/region'
import { ringArea, ringHolds } from '../drawing/region-raster'
import { HOLE_SUGGESTION_NAMES, type HoleSuggestion } from '../drawing/regions'
import type { PdfFieldValues } from '../model/field'
import { carriedHoleFields, withHoleFields } from '../model/hole-fields'
import { categoryKey } from '../model/zone'
import { choiceReachesMarkup, holeFieldsOf } from '../takeoff/field-list'
import type { IndexedPageOpening } from './index-view'
import {
  conditionFor,
  conditionName,
  groupKey,
  parseRegionCell,
  REGION_REVIEW_NAMES,
  REGION_TINTS,
  type RegionProposal,
  regionCellValue,
  regionColumnId,
  regionFolderName,
  regionFolderOf,
  sameFace,
} from './region-review'

/**
 * Gives condition `typeId` a Thickness of `depthMm`: the default of the Thickness field
 * (takeoff-fields.md F5 level 5), the field on the fixed id or the length field of that name or its
 * old one, added when the project has none.
 */
function conditionDepthMutation(typeId: string, depthMm: number): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const fields = candidate.records.fields ?? []
    const named = (name: string) =>
      fields.find(
        (field) =>
          field.kind === 'length' && field.name.trim().toLowerCase() === name.toLowerCase(),
      )
    let fieldId = (
      fields.find((field) => field.id === FIXED_INPUT_IDS.depthMm) ??
      named(FIXED_INPUT_NAMES.depthMm) ??
      named(OLD_DEPTH_NAME)
    )?.id
    if (!fieldId) {
      fieldId = FIXED_INPUT_IDS.depthMm
      addFieldMutation({ id: fieldId, name: FIXED_INPUT_NAMES.depthMm, kind: 'length' })(
        candidate,
        base,
      )
    }
    setFieldDefaultMutation({ typeId }, fieldId, { kind: 'constant', value: depthMm })(
      candidate,
      base,
    )
  }
}

/**
 * The value `suggestion` gives a hole of `markup` (HF16): its choice in the first holes field reaching
 * the markup's family that holds it, null when none does. A read-only field takes no hole's value.
 */
function suggestedHoleValues(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  suggestion: HoleSuggestion,
): PdfFieldValues | null {
  const key = categoryKey(HOLE_SUGGESTION_NAMES[suggestion])
  for (const field of holeFieldsOf(document, markup)) {
    if (field.readOnly) continue
    const choice = field.choices?.find(
      (each) => categoryKey(each.name) === key && choiceReachesMarkup(document, markup, each),
    )
    if (choice) return { [field.id]: field.several === 'tags' ? [choice.name] : choice.name }
  }
  return null
}

/** Each loop's values from its suggestion, index-aligned with `suggestions`. */
const suggestedHoleFields = (
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  suggestions: readonly (HoleSuggestion | null)[],
): (PdfFieldValues | null)[] =>
  suggestions.map((suggestion) =>
    suggestion ? suggestedHoleValues(document, markup, suggestion) : null,
  )

/** One proposal to accept: its candidate (default the first), or an outline drawn by the user. */
export interface RegionAccept {
  proposal: RegionProposal
  candidate?: number
  outline?: Point2[]
  /** The condition to use instead of the thickness's. */
  conditionId?: string
  /**
   * The colour of the condition made for it when none exists (its group's tint in the review);
   * absent: a group tint by the order the plan makes conditions.
   */
  tint?: string
}

export interface RegionTakeoffReport {
  conditions: {
    id: string
    name: string
    thicknessMm: number | null
    role: string
    created: boolean
  }[]
  folders: { id: string; name: string; created: boolean }[]
  created: { markupId: string; entryId: string; conditionId: string; holes: number }[]
  updated: { markupId: string; entryId: string; changed: string[] }[]
  unchanged: number
  skipped: { entryId: string; reason: string }[]
  /** Holes left out because they would cross the outline or each other. */
  holesLeftOut: { entryId: string; openingId: string }[]
  notes: string[]
}

export interface RegionTakeoffPlan {
  mutate: HistoryMutation<PdfDocument> | null
  report: RegionTakeoffReport
  markupIds: string[]
}

const GRID = 0.01
const snap = (p: Point2): Point2 => ({
  x: Math.round(p.x / GRID) * GRID,
  y: Math.round(p.y / GRID) * GRID,
})
/** A ring counterclockwise (outer) or clockwise (hole), snapped. */
const oriented = (ring: readonly Point2[], ccw: boolean) => {
  const points = cleanGeneratedLoop(ring.map(snap))
  return ringArea(points) > 0 === ccw ? points : points.reverse()
}

/** Whether `inner` lies inside `outer` (every vertex, and its centre). */
function within(inner: readonly Point2[], outer: readonly Point2[]): boolean {
  if (inner.length < 3 || outer.length < 3) return false
  return inner.every((p) => ringHolds(outer, p))
}

const geometryKey = (loops: readonly (readonly Point2[])[]) =>
  JSON.stringify(
    loops.map((loop) => loop.map((p) => [Math.round(p.x / GRID), Math.round(p.y / GRID)])),
  )

/**
 * The plan of accepting `accepts` in `document` (see the file comment); `openings` are the index's
 * openings of the pages concerned. `author` and `now` stamp new markups.
 */
export function planRegionTakeoff(
  document: PdfDocument,
  accepts: readonly RegionAccept[],
  openings: readonly IndexedPageOpening[],
  options: {
    author: string
    now: string
    /** The family (folder id, name or path) new conditions land in. */
    family?: string
  },
): RegionTakeoffPlan {
  const report: RegionTakeoffReport = {
    conditions: [],
    folders: [],
    created: [],
    updated: [],
    unchanged: 0,
    skipped: [],
    holesLeftOut: [],
    notes: [],
  }
  const columnId = regionColumnId(document) ?? newPdfId()
  const needColumn = !regionColumnId(document)
  const layer = document.layers.find(
    (entry) => entry.name.trim().toLowerCase() === REGION_REVIEW_NAMES.layer.toLowerCase(),
  )
  const layerId = layer?.id ?? newPdfId()
  let needLayer = false

  // The outlines accepted, per proposal.
  interface Item {
    accept: RegionAccept
    outline: Point2[]
    pageId: string
  }
  const items: Item[] = []
  const seen = new Set<string>()
  for (const accept of accepts) {
    const { proposal } = accept
    if (seen.has(proposal.entryId)) continue
    seen.add(proposal.entryId)
    if (!document.pages.some((page) => page.id === proposal.pageId)) {
      report.skipped.push({ entryId: proposal.entryId, reason: 'Its page is not in the PDF.' })
      continue
    }
    const outline =
      accept.outline ?? proposal.region.candidates[accept.candidate ?? 0]?.outline ?? null
    if (!outline || outline.length < 3) {
      report.skipped.push({
        entryId: proposal.entryId,
        reason:
          accept.candidate !== undefined
            ? `It has no candidate ${accept.candidate} (it has ${proposal.region.candidates.length}).`
            : 'It has no outline.',
      })
      continue
    }
    const issues = regionIssues([oriented(outline, true)])
    if (issues.length) {
      report.skipped.push({
        entryId: proposal.entryId,
        reason: `Its outline is no region: ${issues[0]}`,
      })
      continue
    }
    // Two callouts leadered into one face: one Area.
    const twin = items.find(
      (item) => item.pageId === proposal.pageId && sameFace(item.outline, outline),
    )
    if (twin) {
      report.skipped.push({
        entryId: proposal.entryId,
        reason: `Same face as “${twin.accept.proposal.text}” (${twin.accept.proposal.entryId}).`,
      })
      continue
    }
    items.push({ accept, outline: oriented(outline, true), pageId: proposal.pageId })
  }

  // Conditions and folders.
  const steps: HistoryMutation<PdfDocument>[] = []
  const folderIds = new Map<string, string>()
  // The family asked for, else the template's for the role, else the role's folder.
  const folderOf = (role: RegionProposal['role']) => {
    const found = regionFolderOf(document, role, options.family)
    const name = found?.name ?? regionFolderName(role, options.family)
    const key = found?.id ?? `name:${name.toLowerCase()}`
    const known = folderIds.get(key)
    if (known) return known
    const id = found?.id ?? newPdfId()
    folderIds.set(key, id)
    report.folders.push({ id, name, created: !found })
    if (!found) steps.push(addTakeoffFolderMutation(name, null, { newId: () => id }))
    return id
  }
  const conditionIds = new Map<string, string>()
  const conditionOf = (accept: RegionAccept): string | null => {
    const { proposal } = accept
    if (accept.conditionId) {
      const type = document.records.measurementTypes.find((t) => t.id === accept.conditionId)
      if (!type || type.kind !== 'measure-area') return null
      return type.id
    }
    const key = groupKey(proposal.role, proposal.thicknessMm, proposal.text)
    const known = conditionIds.get(key)
    if (known) return known
    const found = conditionFor(
      document,
      proposal.role,
      proposal.thicknessMm,
      proposal.text,
      options.family,
    )
    if (found) {
      conditionIds.set(key, found.id)
      report.conditions.push({
        id: found.id,
        name: found.name,
        thicknessMm: proposal.thicknessMm,
        role: proposal.role,
        created: false,
      })
      return found.id
    }
    const id = newPdfId()
    const folderId = folderOf(proposal.role)
    const name = conditionName(proposal.role, proposal.thicknessMm, proposal.text)
    const tint =
      accept.tint ??
      REGION_TINTS[report.conditions.filter((c) => c.created).length % REGION_TINTS.length]
    steps.push(
      addConditionMutation(
        {
          kind: 'measure-area',
          name,
          folderId,
          values: { style: { strokeColor: tint, fillColor: tint }, textColor: tint },
        },
        { newId: () => id, onAdded: () => {} },
      ),
    )
    const depthMm = proposal.thicknessMm
    if (depthMm !== null) steps.push(conditionDepthMutation(id, depthMm))
    conditionIds.set(key, id)
    report.conditions.push({
      id,
      name,
      thicknessMm: proposal.thicknessMm,
      role: proposal.role,
      created: true,
    })
    return id
  }

  // The Areas that stand for region callouts now.
  const existing = new Map<string, PdfMeasurementMarkup>()
  if (!needColumn)
    for (const markup of document.records.markups) {
      if (markup.kind !== 'measure-area') continue
      const entryId = parseRegionCell(markup.customValues?.[columnId])
      if (entryId && !existing.has(entryId)) existing.set(entryId, markup as PdfMeasurementMarkup)
    }

  const markupIds: string[] = []
  const created: {
    id: string
    pageId: string
    typeId: string
    value: string
    loops: Point2[][]
    /** What each loop is suggested to be, index-aligned with `loops` (HF16). */
    suggestions: (HoleSuggestion | null)[]
  }[] = []
  // Only the outermost stepped parts: one inside another stepped part is that one's hole.
  const holdsAnother = (inner: Item, outer: Item) =>
    items.some(
      (middle) =>
        middle !== inner &&
        middle !== outer &&
        middle.pageId === outer.pageId &&
        middle.accept.proposal.role !== 'infill' &&
        Math.abs(ringArea(middle.outline)) < Math.abs(ringArea(outer.outline)) &&
        within(middle.outline, outer.outline) &&
        within(inner.outline, middle.outline),
    )
  for (const item of items) {
    const { proposal } = item.accept
    const typeId = conditionOf(item.accept)
    if (!typeId) {
      report.skipped.push({
        entryId: proposal.entryId,
        reason: `No area condition “${item.accept.conditionId}”.`,
      })
      continue
    }
    // Holes: void openings inside, accepted infill inside a slab or mat, and accepted slabs or mats
    // inside it (stepped parts).
    const holes: { id: string; ring: Point2[]; suggestion: HoleSuggestion | null }[] = []
    if (proposal.role !== 'infill') {
      const area = Math.abs(ringArea(item.outline))
      for (const opening of openings)
        if (
          opening.pageId === item.pageId &&
          opening.kind === 'void' &&
          within(opening.outline, item.outline)
        )
          holes.push({
            id: opening.id,
            ring: opening.outline,
            suggestion: opening.holeKind ?? null,
          })
      for (const other of items)
        if (other !== item && other.pageId === item.pageId && within(other.outline, item.outline)) {
          if (other.accept.proposal.role === 'infill')
            holes.push({ id: other.accept.proposal.entryId, ring: other.outline, suggestion: null })
          else if (Math.abs(ringArea(other.outline)) < area && !holdsAnother(other, item))
            holes.push({
              id: other.accept.proposal.entryId,
              ring: other.outline,
              suggestion: 'other-slab',
            })
        }
    }
    const loops: Point2[][] = [item.outline]
    const suggestions: (HoleSuggestion | null)[] = [null]
    for (const hole of holes) {
      const next = [...loops, oriented(hole.ring, false)]
      if (regionIssues(next).length)
        report.holesLeftOut.push({ entryId: proposal.entryId, openingId: hole.id })
      else {
        loops.push(next[next.length - 1])
        suggestions.push(hole.suggestion)
      }
    }
    const value = regionCellValue(proposal.text, proposal.entryId)
    // An Area accepted under the entry's earlier id (`regionProposals` found it by its face).
    const current =
      existing.get(proposal.entryId) ??
      (proposal.markupId
        ? (document.records.markups.find(
            (markup) => markup.id === proposal.markupId && markup.kind === 'measure-area',
          ) as PdfMeasurementMarkup | undefined)
        : undefined)
    if (!current) {
      needLayer ||= !layer
      const id = newPdfId()
      created.push({
        id,
        pageId: item.pageId,
        typeId,
        value,
        loops,
        suggestions,
      })
      report.created.push({
        markupId: id,
        entryId: proposal.entryId,
        conditionId: typeId,
        holes: loops.length - 1,
      })
      markupIds.push(id)
      continue
    }
    markupIds.push(current.id)
    const changed: string[] = []
    if (current.typeId !== typeId) changed.push('condition')
    const loopsNow = (current.geometry as { loops?: Point2[][] }).loops ?? []
    if (geometryKey(loopsNow) !== geometryKey(loops)) changed.push('geometry')
    if (!existing.has(proposal.entryId)) changed.push('callout')
    if (!changed.length) {
      report.unchanged++
      continue
    }
    if (current.locked) {
      report.skipped.push({ entryId: proposal.entryId, reason: 'Its Area is locked.' })
      continue
    }
    if (changed.includes('condition')) steps.push(reassignConditionMutation([current.id], typeId))
    if (changed.includes('geometry'))
      // After the reassign above, so the family's fields are those of the Area as it now stands. A
      // hole holding a value keeps it; a hole with none takes its suggestion.
      steps.push((candidate, base) => {
        const area = candidate.records.markups.find((markup) => markup.id === current.id) ?? current
        const held =
          current.kind === 'measure-area' ? carriedHoleFields(current.geometry, loops) : undefined
        const holeFields = suggestedHoleFields(candidate, area, suggestions).map(
          (values, index) => held?.[index] ?? values,
        )
        setMarkupGeometriesMutation([{ id: current.id, geometry: { loops, holeFields } as never }])(
          candidate,
          base,
        )
      })
    report.updated.push({ markupId: current.id, entryId: proposal.entryId, changed })
  }
  for (const pageId of new Set(created.map((item) => item.pageId)))
    if (!scaleAt(document, pageId, created.find((item) => item.pageId === pageId)!.loops[0][0]))
      report.notes.push(
        `Page ${document.pages.findIndex((page) => page.id === pageId) + 1} has no scale where the regions are: their areas read in paper units until it is calibrated.`,
      )

  if (!steps.length && !created.length && !report.updated.length)
    return { mutate: null, report, markupIds }
  const mutate: HistoryMutation<PdfDocument> = (candidate, base) => {
    if (needColumn)
      addCustomColumnMutation(
        { name: REGION_REVIEW_NAMES.column, kind: 'text' },
        { newId: () => columnId },
      )(candidate, base)
    if (needLayer)
      addLayerMutation(REGION_REVIEW_NAMES.layer, { newId: () => layerId })(candidate, base)
    for (const step of steps) step(candidate, base)
    if (created.length)
      addMarkupsMutation(
        created.map((item) => {
          const made = createMeasurementMarkup(
            candidate,
            {
              kind: 'measure-area',
              pageId: item.pageId,
              geometry: { loops: item.loops.map((loop) => loop.map((p) => ({ ...p }))) },
              author: options.author,
              at: options.now,
              typeId: item.typeId,
            },
            () => item.id,
          )
          return {
            ...made,
            geometry: withHoleFields(
              made.geometry,
              suggestedHoleFields(candidate, made, item.suggestions),
            ),
            layerId,
            customValues: { [columnId]: item.value },
          } as PdfMarkup
        }),
        { now: options.now },
      )(candidate, base)
    // Re-accepted Areas keep their cell; a renamed callout's cell follows.
    for (const update of report.updated) {
      const item = items.find((entry) => entry.accept.proposal.entryId === update.entryId)
      if (item)
        editMarkupsListCustomCellMutation(
          [update.markupId],
          columnId,
          regionCellValue(item.accept.proposal.text, item.accept.proposal.entryId),
        )(candidate, base)
    }
  }
  return { mutate, report, markupIds }
}
