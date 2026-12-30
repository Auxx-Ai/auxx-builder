/**
 * Detected rooms, walls and doors as takeoff markups: **the one write path** of the review panel's
 * Add and the agent's `take_off_rooms`. Both turn the pass's results into proposals
 * (`roomProposals`, `./room-review.ts`, merged with `mergeRoomProposals`) and write them here:
 * ordinary measurement markups of their output's condition, **one undo step** of the PDF, planned
 * as one mutation (as `./region-takeoff.ts` plans the slab regions'). Nothing is a markup before it
 * is accepted.
 *
 * - **Conditions:** per output the target (`RoomTarget`): an existing condition of its kind, or a
 *   new one by name made once in the same step, in the output's tint, Gross area measured to the
 *   centerline, Doors area with the door height; at the top level or in the takeoff folder named by
 *   `options.folder` (found at the top level, else made). A target condition that is gone is refused.
 * - **Markups:** an Area per region (Net, Gross, Footprint), a Linear per line (Wall centerline,
 *   Doors centerline, Doors area), a Perimeter per loop (Wall perimeter), one Count with a point per
 *   door (Doors count). Doors area's Linears take the opening's height as their own Height when
 *   their condition has none, so their Wall area is width × height. A room's name, or a door's kind
 *   and width, is the markup's subject (as Fill area's Room names); without one the condition's
 *   subject stays. On the default layer, or the layer named by `options.layer` (found, else made).
 * - **Taken off once:** each markup names its proposal in the Markups List text column
 *   `PDF_DETECT_ROOMS.listColumn` (`OFFICE 101 [net|p1:v0:1a2b3c4d]`); a proposal already there is
 *   reported as `already` and not written again, whichever path wrote it. A Net or Gross proposal's
 *   id names its **source rooms** (a merge's id lists every room merged:
 *   `[net|merge:p1:v0:aaaa+p1:v0:bbbb]`, `roomSourcesOf`), so a room is taken off once per output
 *   across merges too: a proposal whose rooms all lie in an earlier takeoff is `already` (with that
 *   takeoff's markups); one that holds every room of earlier takeoffs **replaces** them (their
 *   markups deleted in the same undo step, reported as `replaced`: accept A, then the merged A + B,
 *   and A's Area gives way to the one of A + B); one that shares only some rooms with an earlier
 *   takeoff (A + B taken off, then B + C), or whose earlier takeoff is locked, is refused with the
 *   reason, as is a proposal sharing a room with another written in the same step.
 * - **Refused** per proposal, with its reason: its page is not in the PDF, its condition is gone or
 *   of another kind, or an outline is no valid region (that region alone is left out).
 */
import { cleanGeneratedLoop } from '../model/generated-outline'
import { conditionSizes } from '../model/measurement-type'
import { PDF_DETECT_ROOMS } from '../../config/pdf-policy'
import type { Point2 } from '../../geometry/vec2'
import type { HistoryMutation } from '../../shell/history/document-history'
import { indexScaleOf, matchScaleInput, sameScaleRatio } from '../auto-setup/steps/page-scales'
import { setScaleMutation } from '../commands/calibrations'
import { addLayerMutation } from '../commands/layers'
import { addMarkupsMutation, deleteMarkupsMutation } from '../commands/markups'
import { addConditionMutation, addTakeoffFolderMutation } from '../commands/takeoff'
import { ringArea } from '../drawing/region-raster'
import { addCustomColumnMutation } from '../list/commands'
import { scaleAt } from '../measure/scale'
import type { PdfScaleTextMatch } from '../measure/scale-text'
import { newPdfId, type PdfDocument } from '../model/document'
import { labelPlaceOf } from '../markups/label-place'
import { createMeasurementMarkup } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import { regionIssues } from '../model/region'
import { repairRegionLoops } from '../model/region-repair'
import {
  type RoomOutput,
  type RoomProposal,
  type RoomTarget,
  resolveRoomTarget,
  roomOutputInfo,
  roomProposalCentre,
} from './room-review'

export interface RoomTakeoffOptions {
  author: string
  now: string
  /** New conditions go in the top-level takeoff folder of this name (made when missing); absent: top level. */
  folder?: string
  /** Markups go on the layer of this name (made when missing); absent: the default layer. */
  layer?: string
  /** Per uncalibrated page, the scale written on its drawing: set on the page with its rooms. */
  drawnScales?: Readonly<Record<string, string>>
}

export interface RoomTakeoffReport {
  conditions: { output: RoomOutput; id: string; name: string; created: boolean }[]
  /** The folder of new conditions, when `options.folder` asked for one and a condition is made. */
  folder: { id: string; name: string; created: boolean } | null
  created: { proposalId: string; output: RoomOutput; markupIds: string[] }[]
  /**
   * Proposals taken off before (their markups name them in the list column), or whose rooms all lie
   * in an earlier takeoff of the same output (its markups).
   */
  already: { proposalId: string; output: RoomOutput; markupIds: string[] }[]
  /** Earlier takeoffs of fewer rooms that a proposal of more replaced (their markups deleted). */
  replaced: { proposalId: string; by: string; output: RoomOutput; markupIds: string[] }[]
  skipped: { proposalId: string; reason: string }[]
  notes: string[]
}

export interface RoomTakeoffPlan {
  mutate: HistoryMutation<PdfDocument> | null
  report: RoomTakeoffReport
}

/** The list column's cell: a label and the proposal's id in brackets. */
export const roomCellValue = (label: string, proposalId: string) => `${label} [${proposalId}]`

/** The proposal id a list cell names, or null. */
export function parseRoomCell(value: unknown): string | null {
  if (typeof value !== 'string') return null
  return /\[([a-z-]+\|[^[\]]+)\]\s*$/.exec(value)?.[1] ?? null
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

const listColumnOf = (document: PdfDocument) =>
  document.records.markupsList.customColumns.find(
    (column) => column.kind === 'text' && sameName(column.name, PDF_DETECT_ROOMS.listColumn),
  ) ?? null

/**
 * The output and source rooms a proposal id names: `net|<room>` one room, `net|merge:<a>+<b>` the
 * rooms merged; other outputs their one source (a view's walls, a door group).
 */
export function roomSourcesOf(proposalId: string): { output: string; sources: string[] } {
  const bar = proposalId.indexOf('|')
  const output = proposalId.slice(0, bar)
  const source = proposalId.slice(bar + 1)
  const merged = (output === 'net' || output === 'gross') && source.startsWith('merge:')
  return { output, sources: merged ? source.slice('merge:'.length).split('+') : [source] }
}

/** An earlier takeoff: the proposal a list cell names, its label and its markups. */
interface RoomTakeoffEntry {
  proposalId: string
  label: string
  markupIds: string[]
  locked: boolean
}

function roomTakeoffs(document: PdfDocument): Map<string, RoomTakeoffEntry> {
  const out = new Map<string, RoomTakeoffEntry>()
  const column = listColumnOf(document)
  if (!column) return out
  for (const markup of document.records.markups) {
    const cell = markup.customValues?.[column.id]
    const key = parseRoomCell(cell)
    if (!key) continue
    const entry = out.get(key)
    if (entry) {
      entry.markupIds.push(markup.id)
      entry.locked ||= !!markup.locked
    } else
      out.set(key, {
        proposalId: key,
        label: String(cell).replace(/\s*\[[^[\]]*\]\s*$/, ''),
        markupIds: [markup.id],
        locked: !!markup.locked,
      })
  }
  return out
}

/** The markups each proposal id names in the list column. */
export function roomTakenOff(document: PdfDocument): Map<string, string[]> {
  return new Map([...roomTakeoffs(document)].map(([key, entry]) => [key, entry.markupIds]))
}

/**
 * The target an id or a name (`true`: the output's own) asks for: a condition of the output's kind
 * with that id or name, else a new one of that name; a condition of another kind is refused.
 */
export function roomTargetOf(
  document: PdfDocument,
  output: RoomOutput,
  asked: string | true,
): RoomTarget | string {
  const info = roomOutputInfo(output)
  const types = document.records.measurementTypes
  const byId = typeof asked === 'string' ? types.find((type) => type.id === asked) : undefined
  if (byId)
    return byId.kind === info.kind
      ? { conditionId: byId.id }
      : `The condition “${byId.name}” is not of the kind ${info.label} is written on.`
  const name = asked === true ? info.label : asked.trim()
  const found = types.find((type) => type.kind === info.kind && sameName(type.name, name))
  return found ? { conditionId: found.id } : { newName: name }
}

const GRID = 0.01
const snap = (p: Point2): PdfMeasureVertex => ({
  x: Math.round(p.x / GRID) * GRID,
  y: Math.round(p.y / GRID) * GRID,
})
const oriented = (ring: readonly Point2[], ccw: boolean) => {
  const points = cleanGeneratedLoop(ring.map(snap))
  return ringArea(points) > 0 === ccw ? points : points.reverse()
}

/** A region's loops as one valid region: repaired where touching, else without its holes; or null. */
function validLoops(region: { outer: Point2[]; holes: Point2[][] }): PdfMeasureVertex[][] | null {
  const loops = [oriented(region.outer, true), ...region.holes.map((h) => oriented(h, false))]
  if (!regionIssues(loops).length) return loops
  // Rounded and simplified, a thin notch's sides can meet: then the outline as traced.
  const traced = [region.outer, ...region.holes].map((ring) =>
    ring.map((p) => ({ x: p.x, y: p.y })),
  )
  if (!regionIssues(traced).length) return traced
  const repaired = repairRegionLoops(loops)
  if (repaired.status !== 'invalid') return repaired.loops
  return regionIssues([loops[0]]).length ? null : [loops[0]]
}

/**
 * The scale written on the drawing (`text`) that adding rooms sets on an uncalibrated page, so
 * their areas read in real units: when every proposal of the page was measured at it. Else null
 * (views of several scales want scale regions, which Auto-setup makes).
 */
export function drawnPageScale(
  document: Pick<PdfDocument, 'records'>,
  proposals: readonly Pick<RoomProposal, 'pageId' | 'ratio'>[],
  pageId: string,
  text: string | null | undefined,
): PdfScaleTextMatch | null {
  if (document.records.calibrations.some((item) => item.pageId === pageId)) return null
  const scale = indexScaleOf(text)
  if (!scale) return null
  return proposals.every((p) => p.pageId !== pageId || sameScaleRatio(p.ratio, scale.ratio))
    ? scale
    : null
}

/**
 * The plan of writing `proposals` in `document` (see the file comment): `targets` the condition per
 * output (absent: `defaultRoomTarget`'s).
 */
export function planRoomTakeoff(
  document: PdfDocument,
  proposals: readonly RoomProposal[],
  targets: Readonly<Partial<Record<RoomOutput, RoomTarget>>>,
  options: RoomTakeoffOptions,
): RoomTakeoffPlan {
  const report: RoomTakeoffReport = {
    conditions: [],
    folder: null,
    created: [],
    already: [],
    replaced: [],
    skipped: [],
    notes: [],
  }
  const takeoffs = roomTakeoffs(document)
  // Earlier takeoffs by output, with their source rooms (Net and Gross: see the file comment).
  const earlier = [...takeoffs.values()].map((entry) => {
    const { output, sources } = roomSourcesOf(entry.proposalId)
    return { ...entry, output, sources: new Set(sources) }
  })
  /** The rooms each output's proposals of this step take, by room. */
  const claimed = new Map<string, string>()
  const replacing = new Set<string>()
  const deleted: string[] = []
  const folderId = (): string | null => {
    if (!options.folder) return null
    if (report.folder) return report.folder.id
    const found = document.records.takeoffFolders.find(
      (folder) => folder.parentId === null && sameName(folder.name, options.folder!),
    )
    report.folder = {
      id: found?.id ?? newPdfId(),
      name: found?.name ?? options.folder,
      created: !found,
    }
    return report.folder.id
  }
  const conditionIds = new Map<RoomOutput, string | null>()
  const newConditions: { output: RoomOutput; id: string; name: string; heightMm?: number }[] = []
  const conditionOf = (proposal: RoomProposal): string | null => {
    const { output } = proposal
    if (conditionIds.has(output)) return conditionIds.get(output)!
    const resolved = resolveRoomTarget(document, output, targets[output])
    const target = targets[output]
    let id: string | null
    if (resolved.existing) {
      id = resolved.id
      report.conditions.push({ output, id, name: resolved.name, created: false })
    } else if (target && 'conditionId' in target) {
      // A target condition that is gone: refused rather than silently making another.
      id = null
    } else {
      id = newPdfId()
      newConditions.push({
        output,
        id,
        name: resolved.name,
        ...(proposal.heightMm ? { heightMm: proposal.heightMm } : {}),
      })
      report.conditions.push({ output, id, name: resolved.name, created: true })
    }
    conditionIds.set(output, id)
    return id
  }

  interface Draft {
    id: string
    proposal: RoomProposal
    typeId: string
    geometry: unknown
    heightMm?: number
  }
  const drafts: Draft[] = []
  const seen = new Set<string>()
  for (const proposal of proposals) {
    if (seen.has(proposal.id)) continue
    seen.add(proposal.id)
    const before = takeoffs.get(proposal.id)
    if (before) {
      report.already.push({
        proposalId: proposal.id,
        output: proposal.output,
        markupIds: before.markupIds,
      })
      continue
    }
    // Its rooms against earlier takeoffs of the output and the proposals of this step.
    const rooms = proposal.roomIds ?? []
    const overlapping = earlier.filter(
      (entry) => entry.output === proposal.output && rooms.some((room) => entry.sources.has(room)),
    )
    const within = overlapping.find((entry) => rooms.every((room) => entry.sources.has(room)))
    if (within) {
      report.already.push({
        proposalId: proposal.id,
        output: proposal.output,
        markupIds: within.markupIds,
      })
      continue
    }
    const partial = overlapping.find((entry) => [...entry.sources].some((r) => !rooms.includes(r)))
    if (partial) {
      report.skipped.push({
        proposalId: proposal.id,
        reason: `Some of its rooms are taken off already in “${partial.label}”, with rooms it does not hold: delete that takeoff first, or merge all of its rooms.`,
      })
      continue
    }
    const locked = overlapping.find((entry) => entry.locked)
    if (locked) {
      report.skipped.push({
        proposalId: proposal.id,
        reason: `It would replace “${locked.label}”, which is locked: unlock it first.`,
      })
      continue
    }
    const twice = rooms.find((room) => claimed.has(`${proposal.output}|${room}`))
    if (twice) {
      report.skipped.push({
        proposalId: proposal.id,
        reason: `It shares a room with ${claimed.get(`${proposal.output}|${twice}`)}, taken off in the same step.`,
      })
      continue
    }
    if (!document.pages.some((page) => page.id === proposal.pageId)) {
      report.skipped.push({ proposalId: proposal.id, reason: 'Its page is not in the PDF.' })
      continue
    }
    const typeId = conditionOf(proposal)
    if (!typeId) {
      report.skipped.push({
        proposalId: proposal.id,
        reason: `The condition chosen for ${roomOutputInfo(proposal.output).label} is not in the PDF any more.`,
      })
      continue
    }
    // An existing condition without a Height: each opening carries its own (Doors area).
    const type = document.records.measurementTypes.find((item) => item.id === typeId)
    const ownHeight =
      proposal.heightMm && type && !((conditionSizes(type, document.records).heightMm ?? 0) > 0)
        ? proposal.heightMm
        : undefined
    const geometries: unknown[] = []
    const g = proposal.geometry
    if (g.kind === 'areas') {
      for (const region of g.regions) {
        const loops = validLoops(region)
        if (loops) geometries.push({ loops })
      }
    } else if (g.kind === 'lines') {
      for (const line of g.lines) if (line.length >= 2) geometries.push({ points: line.map(snap) })
    } else if (g.kind === 'loops') {
      for (const loop of g.loops) {
        const ring = oriented(loop, true)
        if (ring.length >= 3 && !regionIssues([ring]).length) geometries.push({ loops: [ring] })
      }
    } else if (g.points.length) geometries.push({ points: g.points.map(snap) })
    if (!geometries.length) {
      report.skipped.push({ proposalId: proposal.id, reason: 'Its outline is not valid.' })
      continue
    }
    const markupIds = geometries.map((geometry) => {
      const id = newPdfId()
      drafts.push({ id, proposal, typeId, geometry, ...(ownHeight ? { heightMm: ownHeight } : {}) })
      return id
    })
    report.created.push({ proposalId: proposal.id, output: proposal.output, markupIds })
    for (const room of rooms) claimed.set(`${proposal.output}|${room}`, proposal.id)
    // Earlier takeoffs of some of its rooms give way to it (see the file comment).
    for (const entry of overlapping) {
      if (replacing.has(entry.proposalId)) continue
      replacing.add(entry.proposalId)
      deleted.push(...entry.markupIds)
      report.replaced.push({
        proposalId: entry.proposalId,
        by: proposal.id,
        output: proposal.output,
        markupIds: entry.markupIds,
      })
    }
  }

  const unscaled = new Set<string>()
  for (const item of report.created) {
    const proposal = proposals.find((p) => p.id === item.proposalId)!
    const at = roomProposalCentre(proposal)
    if (at && !scaleAt(document, proposal.pageId, at)) unscaled.add(proposal.pageId)
  }
  const setScales: { pageId: string; scale: PdfScaleTextMatch }[] = []
  for (const pageId of unscaled) {
    const scale = drawnPageScale(document, proposals, pageId, options.drawnScales?.[pageId])
    if (scale) {
      setScales.push({ pageId, scale })
      unscaled.delete(pageId)
    }
  }
  for (const pageId of unscaled)
    report.notes.push(
      `Page ${document.pages.findIndex((page) => page.id === pageId) + 1} has no scale: its quantities read in paper units until it is calibrated.`,
    )
  // Conditions made only for proposals written.
  const used = new Set(drafts.map((draft) => draft.typeId))
  report.conditions = report.conditions.filter((item) => !item.created || used.has(item.id))
  const made = newConditions.filter((condition) => used.has(condition.id))
  const folder = made.length ? folderId() : null
  if (!made.length) report.folder = null
  if (!drafts.length) return { mutate: null, report }

  const column = listColumnOf(document)
  const columnId = column?.id ?? newPdfId()
  const layer = options.layer
    ? document.layers.find((entry) => sameName(entry.name, options.layer!))
    : undefined
  const layerId = options.layer ? (layer?.id ?? newPdfId()) : null
  const mutate: HistoryMutation<PdfDocument> = (candidate, base) => {
    if (deleted.length) deleteMarkupsMutation(deleted)(candidate, base)
    for (const { pageId, scale } of setScales)
      setScaleMutation(
        { kind: 'page' },
        [pageId],
        matchScaleInput(scale, undefined),
      )(candidate, base)
    if (!column)
      addCustomColumnMutation(
        { name: PDF_DETECT_ROOMS.listColumn, kind: 'text' },
        { newId: () => columnId },
      )(candidate, base)
    if (options.layer && !layer)
      addLayerMutation(options.layer, { newId: () => layerId! })(candidate, base)
    if (folder && report.folder?.created)
      addTakeoffFolderMutation(report.folder.name, null, { newId: () => folder })(candidate, base)
    for (const condition of made) {
      const info = roomOutputInfo(condition.output)
      const filled = info.kind === 'measure-area' || info.kind === 'measure-count'
      addConditionMutation(
        {
          kind: info.kind,
          name: condition.name,
          folderId: folder,
          values: {
            style: filled
              ? { strokeColor: info.tint, fillColor: info.tint }
              : { strokeColor: info.tint },
            textColor: info.tint,
            ...(condition.output === 'gross' ? { measureTo: 'centerline' as const } : {}),
            ...(condition.heightMm ? { quantities: { heightMm: condition.heightMm } } : {}),
          },
        },
        { newId: () => condition.id, onAdded: () => {} },
      )(candidate, base)
    }
    addMarkupsMutation(
      drafts.map((draft) => {
        const { proposal } = draft
        const markup = createMeasurementMarkup(
          candidate,
          {
            kind: roomOutputInfo(proposal.output).kind,
            pageId: proposal.pageId,
            geometry: structuredClone(draft.geometry) as never,
            author: options.author,
            at: options.now,
            typeId: draft.typeId,
            ...(draft.heightMm ? { overrides: { quantities: { heightMm: draft.heightMm } } } : {}),
          },
          () => draft.id,
        ) as PdfMarkup
        const home =
          proposal.labelAt && proposal.geometry.kind === 'areas'
            ? labelPlaceOf(markup, { textHeightMm: 1 })?.home
            : null
        const label = proposal.subject ?? roomOutputInfo(proposal.output).label
        return {
          ...markup,
          ...(proposal.subject ? { subject: proposal.subject } : {}),
          ...(layerId ? { layerId } : {}),
          ...(home && proposal.labelAt
            ? {
                labelOffset: {
                  alongMm: proposal.labelAt.x - home.x,
                  acrossMm: proposal.labelAt.y - home.y,
                },
              }
            : {}),
          customValues: { ...markup.customValues, [columnId]: roomCellValue(label, proposal.id) },
        } as PdfMarkup
      }),
      { now: options.now },
    )(candidate, base)
  }
  return { mutate, report }
}
