/**
 * What the Inspector's edge section shows during Edit sketch: the sketch's selected edges by
 * session ref (`{ chainId, startVertexId }`), which name an edge across a split or a repaired
 * region as `PdfEdgeRef` cannot. Pure, and from the session's committed chains;
 * `useSketchEdgeStates` works it out once per commit or change of selection.
 */
import { useMemo } from 'react'
import { MIXED_PLACEHOLDER } from '../../../ui/measurement-field'
import { NUMERIC_TOLERANCE_MM } from '../../../config/editor-policy'
import type { SketchChain } from '../../../geometry/sketch'
import type { Point2 } from '../../../geometry/vec2'
import { SIDE_SLOPE_FIELD_ID } from '../../../project-records/fixed-fields'
import type { PdfDocument } from '../../model/document'
import type { PdfEdgeRef } from '../../model/edge-tags'
import type { PdfMarkup, PdfMeasurementMarkup } from '../../model/markup'
import type { PdfMeasureAreaGeometry, PdfMeasureVertex } from '../../model/measurement'
import { type DisplayPreferences, formatDisplayLength } from '../../../units/display'
import { VARYING_TEXTS } from '../../commands/varying-fields'
import { runsBackward } from '../../edit/varying-badges'
import { fieldRowsLength } from '../../inspector/field-rows'
import { measuredEdges } from '../../takeoff/edge-lengths'
import { fieldContextOf, fieldsInContext } from '../../takeoff/field-list'
import type { PdfEdgeTagsStatusField } from '../../tools/common'
import { resolveMeasurementSettings } from '../chain'
import { formatMeasureLength, NOT_CALIBRATED } from '../format'
import { pdfLengthScaleAt } from '../length-scale'
import { bulgedSegmentLength, quantityApplies, slopeFactor } from '../quantities'
import { segmentMidpoint } from '../region-scale'
import { formatSideSlope, objectSideSlopeRun } from '../side-slope'
import { measurementScale } from '../scale'
import {
  arrowFieldIdsOf,
  type PdfVaryingRead,
  varyingFieldIdsOf,
  varyingIssueText,
  varyingRead,
} from '../varying-read'
import { varyingNumber, varyingValueReader } from '../varying-surface-input'
import {
  measureVerticesOfChain,
  pdfSketchSegmentEnds,
  pdfSketchSegmentFields,
  pdfSketchSegmentOnHole,
  pdfSketchSegmentPieces,
  type PdfSketchSegmentRef,
  withEllipsesAsChords,
} from './chains'
import type { EditSketchDraft } from './edit-sketch-draft'
import type { EditSketchState } from './edit-sketch-tool'
import { withSketchSurface } from './fold-tool'
import {
  type PdfSketchEdgeEnd,
  pdfSketchEdgeTagsField,
  pdfSketchSelectedSegments,
  type PdfSketchState,
} from './sketch-session'

/** The section's values; each row of `PdfSketchEdgeSection` reads what it needs from here. */
export interface PdfSketchEdgeStates {
  /** The selected edges now. A row writes through `useSketchEdgeRowTarget`, not to these directly. */
  refs: readonly PdfSketchSegmentRef[]
  /** One edge's length or the total of several, real ("Not calibrated" without a scale). */
  length: string
  /** The Edge tags row: the bar's chip, the same field. Null: no field applies to edges. */
  tags: PdfEdgeTagsStatusField | null
  /** The Side slope row. Null: not an area, or the field does not reach this object. */
  sideSlope: PdfSketchEdgeSideSlope | null
  /** The depth rows. Null: not an area whose fields can vary. */
  depths: PdfSketchEdgeDepths | null
}

/** What the depth rows show of the selected edges (SI7, SI8). */
export interface PdfSketchEdgeDepths {
  /** The fields that vary on the object. */
  fields: readonly PdfSketchEdgeDepthField[]
  /** The fields that can vary here and do not yet: the Inspector may turn them on (SI8). */
  offers: readonly { fieldId: string; name: string }[]
  /** How its lengths read and are typed. */
  length: DisplayPreferences
}

export interface PdfSketchEdgeDepthField {
  fieldId: string
  name: string
  /** The edges its rows write to: no seam's cut, which has no badge either (`varyingTargets`). */
  refs: readonly PdfSketchSegmentRef[]
  /** Why its rows are read only: a slope arrow holds the field; null: they are not. */
  held: string | null
  rows: readonly PdfSketchEdgeDepthRow[]
}

/** One row: Start or End of one edge, or the one value of several. */
export interface PdfSketchEdgeDepthRow {
  /** What it writes to, on each edge. */
  end: PdfSketchEdgeEnd
  title: string
  /** The value saved on its points (read only: the plane's); blank: unset, or Mixed. */
  value: string
  /** Blank's words: Mixed, or the value worked out from the other points. */
  placeholder: string
  /** A point with no value and none to work out: the field's issue (VF29). */
  flagged: string | null
}

/** What the Side slope row shows of the selected edges. */
export interface PdfSketchEdgeSideSlope {
  /** The edges that take one: no hole's or seam cut's. None: the row says why instead. */
  refs: readonly PdfSketchSegmentRef[]
  /** Their value as it reads (`formatSideSlope`); blank: they inherit, or Mixed. */
  value: string
  /** The edges go different ways, by the slope each has in the end, as the Inspector's rows read. */
  mixed: boolean
  /** The object's value, which a blank goes back to. */
  inherited: string
}

type Piece = readonly [PdfMeasureVertex, PdfMeasureVertex]

const near = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y) <= NUMERIC_TOLERANCE_MM

/** Whether saved edge `edge` is `piece`, run either way (an arc's bulge turns with its direction). */
const isPiece = (edge: Piece, piece: Piece): boolean => {
  const bulge = (vertex: PdfMeasureVertex) => vertex.bulge ?? 0
  const same = (a: number, b: number) => Math.abs(a - b) <= 1e-6
  return (
    (near(edge[0], piece[0]) && near(edge[1], piece[1]) && same(bulge(edge[0]), bulge(piece[0]))) ||
    (near(edge[0], piece[1]) && near(edge[1], piece[0]) && same(bulge(edge[0]), -bulge(piece[0])))
  )
}

/** The edges `geometry` saves, by `PdfEdgeRef`. */
function savedEdges(geometry: PdfMarkup['geometry']): (PdfEdgeRef & { piece: Piece })[] {
  if ('loops' in geometry)
    return geometry.loops.flatMap((loop, l) =>
      loop.map((vertex, index) => ({
        loop: l,
        index,
        piece: [vertex, loop[(index + 1) % loop.length]] as const,
      })),
    )
  if ('points' in geometry) {
    const points = geometry.points as readonly PdfMeasureVertex[]
    return points
      .slice(0, -1)
      .map((vertex, index) => ({ loop: 0, index, piece: [vertex, points[index + 1]] as const }))
  }
  return []
}

/**
 * The saved edges of `geometry` that session pieces `pieces` are, by place: Finish may reorder a
 * region's loops or join its chains, so a chain's index says nothing, while an edge drawn is where it
 * is. `missed`: the pieces it does not save as they are (a region it repairs).
 */
export function pdfSketchEdgesOnDraft(
  geometry: PdfMarkup['geometry'],
  pieces: readonly Piece[],
): { edges: (PdfEdgeRef & { piece: Piece })[]; missed: Piece[] } {
  const saved = savedEdges(geometry)
  const edges: (PdfEdgeRef & { piece: Piece })[] = []
  const missed: Piece[] = []
  for (const piece of pieces) {
    const at = saved.findIndex((edge) => isPiece(edge.piece, piece))
    if (at < 0) missed.push(piece)
    // Taken: two lines over one another are two edges.
    else edges.push(...saved.splice(at, 1))
  }
  return { edges, missed }
}

/** The real length of a piece, from the session: at the scale under its midpoint, with slope. */
function pieceLengthMm(document: PdfDocument, markup: PdfMeasurementMarkup, piece: Piece): number {
  const [a, b] = piece
  const scale = measurementScale(document, markup)
  const under = markup.ownScale
    ? null
    : pdfLengthScaleAt(document, markup.pageId, segmentMidpoint(a, b, a.bulge), 'mm').calibration
  const ratio = (under ?? scale)?.ratio ?? 1
  const slope = quantityApplies('slopeRad', markup.kind)
    ? slopeFactor(resolveMeasurementSettings(document, markup).quantities.slopeRad)
    : 1
  return bulgedSegmentLength(a, b, a.bulge) * ratio * slope
}

/**
 * The length of session edges `refs` in the draft: the Edges section's (`measuredEdges`: arcs, scale
 * regions, slope, a band's centerline) for what the draft saves. While the sketch is invalid the
 * draft holds the saved geometry, so the edges are measured from the session itself (SI5), as is a
 * piece Finish would repair or a seam's cut, which the takeoff does not count; a band then reads as
 * drawn.
 */
export function pdfSketchEdgesLength(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
  chains: readonly SketchChain[],
  refs: readonly PdfSketchSegmentRef[],
  invalid: boolean,
): string {
  const scale = measurementScale(document, markup)
  if (!scale) return NOT_CALIBRATED
  const pieces = refs.flatMap((ref) => pdfSketchSegmentPieces(chains, ref))
  const { edges, missed } = invalid
    ? { edges: [], missed: pieces }
    : pdfSketchEdgesOnDraft(markup.geometry, pieces)
  const measured = new Map(
    (edges.length ? (measuredEdges(document, markup) ?? []) : []).map((edge) => [
      `${edge.loop}:${edge.index}`,
      edge.lengthMm,
    ]),
  )
  let total = 0
  for (const piece of missed) total += pieceLengthMm(document, markup, piece)
  for (const edge of edges)
    total +=
      measured.get(`${edge.loop}:${edge.index}`) ?? pieceLengthMm(document, markup, edge.piece)
  return formatMeasureLength(total, scale.format)
}

/**
 * The Side slope row of session edges `refs`: as Finish would save each (the draft's vertex, found by
 * place; from the session itself while the sketch is invalid, or for a piece Finish repairs). A seam's
 * cut is known from the draft, which keeps the flag (`markupWithEditedGeometry`), and holds no slope.
 */
function pdfSketchEdgeSideSlope(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
  chains: readonly SketchChain[],
  sides: PdfSketchState['sides'],
  refs: readonly PdfSketchSegmentRef[],
  invalid: boolean,
): PdfSketchEdgeSideSlope | null {
  if (markup.kind !== 'measure-area') return null
  const field = fieldsInContext(document, fieldContextOf(document, [markup], 'edges')).find(
    (each) => each.id === SIDE_SLOPE_FIELD_ID,
  )
  if (!field || field.readOnly) return null
  const fallback = objectSideSlopeRun(
    document,
    markup,
    resolveMeasurementSettings(document, markup).type,
  )
  const taking: PdfSketchSegmentRef[] = []
  const owns: (number | undefined)[] = []
  for (const ref of refs) {
    if (pdfSketchSegmentOnHole(chains, ref)) continue
    const pieces = pdfSketchSegmentPieces(chains, ref)
    const saved = pdfSketchEdgesOnDraft(markup.geometry, pieces).edges[0]?.piece[0]
    if (saved?.seamEdge) continue
    const fields = !invalid && saved ? saved.fields : pdfSketchSegmentFields(sides, chains, ref)
    const own = fields?.[SIDE_SLOPE_FIELD_ID]
    taking.push(ref)
    owns.push(typeof own === 'number' ? own : undefined)
  }
  const runs = owns.map((own) => own ?? fallback ?? 0)
  const mixed = runs.some((run) => run !== runs[0])
  return {
    refs: taking,
    value: !mixed && owns.some((own) => own !== undefined) ? formatSideSlope(runs[0]) : '',
    mixed,
    inherited: formatSideSlope(fallback),
  }
}

/** The area as the session holds it now, valid or not (SI5): what `withSketchSurface` gives Finish. */
function sessionSurfaceGeometry(sketch: PdfSketchState, chains: readonly SketchChain[]) {
  return sketch.surface && sketch.original
    ? withSketchSurface(
        { loops: chains.map(measureVerticesOfChain) } as PdfMeasureAreaGeometry,
        sketch.original,
        chains,
        sketch.surface,
        sketch.folds,
        sketch.arrows,
      )
    : null
}

/** One row of `fieldId` over `points`, saved or worked out. */
function depthRow(
  end: PdfSketchEdgeEnd,
  title: string,
  points: readonly PdfMeasureVertex[],
  field: { id: string; name: string },
  geometry: PdfMeasureAreaGeometry,
  held: boolean,
  read: PdfVaryingRead,
  write: (mm: number) => string,
): PdfSketchEdgeDepthRow {
  const valueAt = varyingValueReader(geometry, field.id)
  const saved = points.map((point) => varyingNumber(point.varying?.[field.id]))
  // Too few values for a plane leave no reader (VF29), and a typed value still shows; an arrow's plane wins.
  const shown = points.map((point, at) =>
    held ? valueAt?.(point) : (saved[at] ?? valueAt?.(point)),
  )
  const texts = shown.map((mm) => (mm === undefined ? '' : write(mm)))
  const mixed = texts.some((text) => text !== texts[0])
  const allSaved = saved.every((mm) => mm !== undefined)
  return {
    end,
    title,
    value: !mixed && (held || allSaved) ? texts[0] : '',
    placeholder: mixed ? MIXED_PLACEHOLDER : texts[0],
    flagged: shown.includes(undefined) ? varyingIssueText(field.name, read.state) : null,
  }
}

/**
 * The depth rows of session edges `refs`: read from the session's own loops, so what they show is
 * what Finish saves, and they stay current while the sketch is invalid. One edge has a Start and an
 * End, in the order its badge reads on the sheet (`varyingTargetText`), each shared with the edge
 * that meets it; several edges take one value on all their points, as the sheet's badges do (SI7).
 */
function pdfSketchEdgeDepths(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
  sketch: PdfSketchState,
  chains: readonly SketchChain[],
  refs: readonly PdfSketchSegmentRef[],
): PdfSketchEdgeDepths | null {
  const geometry = markup.kind === 'measure-area' ? sessionSurfaceGeometry(sketch, chains) : null
  if (!geometry) return null
  const shape = { ...markup, geometry } as PdfMarkup
  const fields = document.records.fields ?? []
  const ids = varyingFieldIdsOf(shape, fields)
  const length = fieldRowsLength(document, { target: { kind: 'markups', ids: [markup.id] } })
  const write = (mm: number) => formatDisplayLength(mm, length)
  const taking = refs.filter(
    (ref) =>
      !pdfSketchEdgesOnDraft(markup.geometry, pdfSketchSegmentPieces(chains, ref)).edges[0]
        ?.piece[0].seamEdge,
  )
  const pointOf = (id: string) => {
    for (const [c, chain] of chains.entries()) {
      const at = withEllipsesAsChords(chain).findIndex((vertex) => vertex.id === id)
      if (at >= 0) return geometry.loops[c]?.[at]
    }
    return undefined
  }
  const endsOf = (ref: PdfSketchSegmentRef) => {
    const ends = pdfSketchSegmentEnds(chains, ref)
    const start = ends && pointOf(ends.start)
    const end = ends && pointOf(ends.end)
    return start && end ? { start, end } : null
  }
  return {
    length,
    offers: arrowFieldIdsOf(document, shape).flatMap((fieldId) =>
      ids.includes(fieldId)
        ? []
        : [{ fieldId, name: fields.find((field) => field.id === fieldId)?.name ?? fieldId }],
    ),
    fields: ids.flatMap((fieldId) => {
      const field = fields.find((each) => each.id === fieldId)
      if (!field || !taking.length) return []
      const held = !!geometry.varyingArrows?.[fieldId]
      const read = varyingRead(geometry, fieldId)
      const row = (end: PdfSketchEdgeEnd, title: string, points: readonly PdfMeasureVertex[]) =>
        depthRow(end, title, points, field, geometry, held, read, write)
      const pairs = taking.flatMap((ref) => endsOf(ref) ?? [])
      const [one] = pairs
      const rows =
        taking.length === 1 && one
          ? (runsBackward(one.start, one.end)
              ? ([
                  ['end', one.end],
                  ['start', one.start],
                ] as const)
              : ([
                  ['start', one.start],
                  ['end', one.end],
                ] as const)
            ).map(([end, point], at) =>
              row(end, `${field.name} ${at === 0 ? 'start' : 'end'}`, [point]),
            )
          : [
              row(
                'both',
                field.name,
                pairs.flatMap((pair) => [pair.start, pair.end]),
              ),
            ]
      return [
        {
          fieldId,
          name: field.name,
          refs: taking,
          held: held ? VARYING_TEXTS.arrowHolds(field.name) : null,
          rows,
        },
      ]
    }),
  }
}

/** The section's values for the session's selection; null: nothing to show, no edge selected. */
export function pdfSketchEdgeStates(
  draft: Pick<EditSketchDraft, 'document' | 'markupId' | 'invalid'>,
  sketch: PdfSketchState,
): PdfSketchEdgeStates | null {
  if (!sketch.tagsEdges) return null
  const refs = pdfSketchSelectedSegments(sketch)
  const markup = draft.document.records.markups.find((each) => each.id === draft.markupId)
  const chains = sketch.machine.session?.chains
  if (!refs.length || !markup || !chains) return null
  const [tags] = pdfSketchEdgeTagsField(sketch, draft.document)
  return {
    refs,
    length: pdfSketchEdgesLength(
      draft.document,
      markup as PdfMeasurementMarkup,
      chains,
      refs,
      draft.invalid,
    ),
    tags: tags?.kind === 'edge-tags' ? tags : null,
    sideSlope: pdfSketchEdgeSideSlope(
      draft.document,
      markup as PdfMeasurementMarkup,
      chains,
      sketch.sides,
      refs,
      draft.invalid,
    ),
    depths: pdfSketchEdgeDepths(
      draft.document,
      markup as PdfMeasurementMarkup,
      sketch,
      chains,
      refs,
    ),
  }
}

/** The section's values, the same object until the session commits or the selection changes. */
export function useSketchEdgeStates(
  draft: EditSketchDraft | null,
  state: EditSketchState | null,
): PdfSketchEdgeStates | null {
  const sketch = state?.sketch
  return useMemo(
    () => (draft && sketch ? pdfSketchEdgeStates(draft, sketch) : null),
    [
      draft,
      sketch?.machine.session,
      sketch?.machine.grip.selection,
      sketch?.sides,
      sketch?.surface,
      sketch?.folds,
      sketch?.arrows,
    ],
  )
}

/**
 * The edges a row of the section writes to (risk 1), React aside: those selected when it took the
 * focus, until it loses it, so a value committed on blur by a click on another edge cannot land on
 * that edge. While a row with no draft open keeps the focus and the selection changes, it follows,
 * as it then shows the new edges' values (`update`).
 */
export class SketchEdgeTarget {
  private held: readonly PdfSketchSegmentRef[] | null = null

  constructor(private now: readonly PdfSketchSegmentRef[]) {}

  update(now: readonly PdfSketchSegmentRef[], draftOpen: boolean): void {
    this.now = now
    if (this.held && !draftOpen) this.held = now
  }

  focused(): void {
    this.held ??= this.now
  }

  /** After the row's own blur: the commit of that blur has read `refs`. */
  blurred(): void {
    this.held = null
  }

  get refs(): readonly PdfSketchSegmentRef[] {
    return this.held ?? this.now
  }
}
