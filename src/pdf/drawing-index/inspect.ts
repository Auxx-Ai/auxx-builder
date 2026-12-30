/** Read-only, source-backed PDF inspection. Paper coordinates are never silently treated as real sizes. */
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf'
import { pageGeometry } from '../drawing/geometry'
import { foldMark } from '../drawing/schedule'
import { readColumnSchedule } from '../drawing/column-schedule'
import { readWallPairs } from '../drawing/wall-pairs'
import type { DrawingElement } from './elements'
import { isBeamElement } from './beams'
import { beamOutline, inspectBeams, wallOfBeam } from './inspect-beams'
import type { IndexedPageShape } from './index-view'
import { lineworkGridMm } from '../measure/coordinate-grid'
import { scheduleSizeOf, segmentSizeOf } from './schedule-size'
import type {
  InspectComparison,
  InspectEvidence,
  InspectItem,
  InspectRegionInput,
  InspectResult,
  InspectSummary,
  InspectValue,
} from './inspect-types'
export type * from './inspect-types'

export const INSPECT = Object.freeze({
  reachMm: 2,
  toleranceMm: 6.35,
  maxItems: 200,
  maxGeometry: 500,
})
const center = (b: PdfBox): Point2 => ({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 })
type Occurrence = DrawingElement['occurrences'][number]
/** What a tag marks on the sheet: its shape, else the tag; the card's evidence box is the same. */
const tagBox = (occ: Occurrence) => occ.shape?.boxMm ?? occ.boxMm
const area = (b: PdfBox) => (b.maxX - b.minX) * (b.maxY - b.minY)
const holds = (b: PdfBox, p: Point2) =>
  p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY
const meets = (a: PdfBox, b: PdfBox) =>
  a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY
export const inspectOutlineBox = (ps: readonly Point2[]): PdfBox => ({
  minX: Math.min(...ps.map((p) => p.x)),
  minY: Math.min(...ps.map((p) => p.y)),
  maxX: Math.max(...ps.map((p) => p.x)),
  maxY: Math.max(...ps.map((p) => p.y)),
})
export const inspectBoxOutline = (b: PdfBox): Point2[] => [
  { x: b.minX, y: b.minY },
  { x: b.maxX, y: b.minY },
  { x: b.maxX, y: b.maxY },
  { x: b.minX, y: b.maxY },
]
/** The index stores the long-side direction, so dimensions must follow those axes. */
function shapeOutline(shape: IndexedPageShape): Point2[] {
  const c = center(shape.boxMm),
    angle = (shape.rotationDeg * Math.PI) / 180
  const u = { x: (Math.cos(angle) * shape.lengthMm) / 2, y: (Math.sin(angle) * shape.lengthMm) / 2 }
  const n = { x: (-Math.sin(angle) * shape.widthMm) / 2, y: (Math.cos(angle) * shape.widthMm) / 2 }
  return [
    { x: c.x - u.x - n.x, y: c.y - u.y - n.y },
    { x: c.x + u.x - n.x, y: c.y + u.y - n.y },
    { x: c.x + u.x + n.x, y: c.y + u.y + n.y },
    { x: c.x - u.x + n.x, y: c.y - u.y + n.y },
  ]
}
function inPolygon(p: Point2, ps: readonly Point2[]) {
  let hit = false
  for (let i = 0, j = ps.length - 1; i < ps.length; j = i++) {
    const a = ps[i],
      b = ps[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit
  }
  return hit
}
/** Segment clipped to the inspection rectangle, including lines crossing with both ends outside. */
function clippedLine(a: Point2, b: Point2, box: PdfBox): { a: Point2; b: Point2 } | null {
  const dx = b.x - a.x,
    dy = b.y - a.y
  let lo = 0,
    hi = 1
  const ps = [-dx, dx, -dy, dy],
    qs = [a.x - box.minX, box.maxX - a.x, a.y - box.minY, box.maxY - a.y]
  for (let i = 0; i < 4; i++) {
    if (Math.abs(ps[i]) < 1e-12) {
      if (qs[i] < 0) return null
      continue
    }
    const t = qs[i] / ps[i]
    if (ps[i] < 0) lo = Math.max(lo, t)
    else hi = Math.min(hi, t)
    if (lo > hi) return null
  }
  return { a: { x: a.x + lo * dx, y: a.y + lo * dy }, b: { x: a.x + hi * dx, y: a.y + hi * dy } }
}
function polygonMeetsBox(ps: readonly Point2[], box: PdfBox): boolean {
  if (ps.some((p) => holds(box, p)) || inspectBoxOutline(box).some((p) => inPolygon(p, ps)))
    return true
  return ps.some((p, i) => clippedLine(p, ps[(i + 1) % ps.length], box) !== null)
}
const number = (n: number) => Number(n.toFixed(2)).toLocaleString('en-US')
const millimeters = (n: number) => `${number(n)} mm`
const squareMeters = (n: number) => `${number(n / 1_000_000)} m²`

export function inspectRegion(input: InspectRegionInput): InspectResult {
  const { documentId, pageId } = input
  const mm = input.formatLength ?? millimeters
  const area2 = input.formatArea ?? squareMeters
  const point = input.outline?.length ? undefined : input.point
  const reach = input.reachMm ?? INSPECT.reachMm
  const box =
    (input.outline?.length ? inspectOutlineBox(input.outline) : input.box) ??
    (point
      ? {
          minX: point.x - reach,
          minY: point.y - reach,
          maxX: point.x + reach,
          maxY: point.y + reach,
        }
      : null)
  if (
    !box ||
    ![box.minX, box.minY, box.maxX, box.maxY].every(Number.isFinite) ||
    box.minX > box.maxX ||
    box.minY > box.maxY
  )
    throw new Error('Inspect requires a finite point or ordered box.')
  const index = input.index ?? input.indexes?.find((i) => i.documentId === documentId)
  const sheet = index?.sheets?.find((s) => s.pageId === pageId)
  const at = point ?? center(box)
  const views = (sheet?.views ?? [])
    .filter((v) => holds(v.boxMm, at))
    .sort((a, b) => area(a.boxMm) - area(b.boxMm))
  const view = input.viewId ? sheet?.views?.find((v) => v.entryId === input.viewId) : views[0]
  const ratio =
    Number.isFinite(input.realMmPerPaperMm) && input.realMmPerPaperMm! > 0
      ? input.realMmPerPaperMm!
      : null
  const result: InspectResult = {
    place: {
      documentId,
      pageId,
      sheet: sheet?.sheetNumber ?? null,
      view: view?.title ?? null,
      level: view?.level ?? null,
      scale: view?.scale ?? sheet?.scale ?? null,
      grid: view?.grids?.range ? `View grid range ${view.grids.range}` : null,
    },
    boxMm: box,
    items: [],
    summary: [],
    notices: [],
    truncated: false,
  }
  if (input.indexing && (!index || index.state !== 'current'))
    result.notices.push(
      'This sheet is still being indexed: schedules, tags and recognized items come when it is done.',
    )
  else if (!index || index.state === 'none')
    result.notices.push(
      'This sheet is not indexed. Analyze it for schedules, tags and recognized items.',
    )
  if (!ratio)
    result.notices.push(
      'Scale missing: drawn sizes are paper measurements. Choose a calibration before creating measured quantities.',
    )
  if (views.length > 1 && !input.viewId)
    result.notices.push(
      `${views.length} overlapping views: using the smallest containing view; choose another view to refine the reading.`,
    )
  const evidence = (
    boxMm: PdfBox,
    label: string,
    entryId?: string,
    outline?: readonly Point2[],
  ): InspectEvidence => ({
    documentId,
    pageId,
    boxMm,
    label,
    ...(entryId ? { entryId } : {}),
    ...(outline ? { outline } : {}),
  })
  const included = (b: PdfBox, outline?: readonly Point2[]) => {
    if (point)
      return outline?.length
        ? inPolygon(point, outline) ||
            outline.some((p, i) => {
              const next = outline[(i + 1) % outline.length]
              const dx = next.x - p.x,
                dy = next.y - p.y
              const t = Math.max(
                0,
                Math.min(
                  1,
                  ((point.x - p.x) * dx + (point.y - p.y) * dy) / (dx * dx + dy * dy || 1),
                ),
              )
              return Math.hypot(point.x - p.x - t * dx, point.y - p.y - t * dy) <= reach
            })
        : holds(
            {
              minX: b.minX - reach,
              minY: b.minY - reach,
              maxX: b.maxX + reach,
              maxY: b.maxY + reach,
            },
            point,
          )
    return input.crossing
      ? meets(box, b) && (!outline?.length || polygonMeetsBox(outline, box))
      : holds(box, { x: b.minX, y: b.minY }) && holds(box, { x: b.maxX, y: b.maxY })
  }
  const value = (
    id: string,
    label: string,
    text: string,
    source: InspectValue['source'],
    ev: InspectEvidence,
    certainty: InspectValue['certainty'] = 'specified',
  ): InspectValue => ({ id, label, value: text, source, certainty, evidence: ev })
  // A drawn length no finer than the page can hold ("Rounding to the sheet's grid").
  const grid = input.linework && input.roundDrawnLength ? lineworkGridMm(input.linework) : null
  const shownReal = (real: number) =>
    grid && ratio && input.roundDrawnLength ? input.roundDrawnLength(real, grid, ratio) : real
  const measure = (
    id: string,
    label: string,
    n: number,
    ev: InspectEvidence,
    dimension?: InspectValue['dimension'],
  ): InspectValue => ({
    ...value(
      id,
      label,
      ratio ? mm(shownReal(n * ratio)) : `${number(n)} mm on paper`,
      'drawn',
      ev,
      'measured',
    ),
    ...(ratio ? { numberMm: n * ratio, shownMm: shownReal(n * ratio) } : {}),
    ...(dimension ? { dimension } : {}),
  })
  const items: InspectItem[] = []
  const furnitureIn = (linework: NonNullable<InspectRegionInput['linework']>) => {
    const c = linework.coords
    for (let s = 0; s < linework.segmentCount; s++)
      if (
        input.furniture![s] &&
        holds(box, { x: (c[4 * s] + c[4 * s + 2]) / 2, y: (c[4 * s + 1] + c[4 * s + 3]) / 2 })
      )
        return true
    return false
  }
  const make = (
    id: string,
    kind: InspectItem['kind'],
    label: string,
    ev: InspectEvidence,
  ): InspectItem => ({
    id,
    kind,
    label,
    evidence: ev,
    values: [],
    warnings: [],
    related: [],
    ...(ratio ? { scaleRatio: ratio } : {}),
  })
  const byTag = new Map<string, DrawingElement[]>()
  for (const el of input.elements ?? [])
    for (const occ of el.occurrences)
      if (occ.documentId === documentId && occ.pageId === pageId && occ.tagId)
        byTag.set(occ.tagId, [...(byTag.get(occ.tagId) ?? []), el])
  const matching = (tagId: string, text: string) =>
    byTag.get(tagId) ?? (input.elements ?? []).filter((el) => foldMark(el.mark) === foldMark(text))
  const schedule = (item: InspectItem, el: DrawingElement) => {
    const s = el.schedule
    if (!s) {
      item.warnings.push(`No schedule row found for ${el.mark}.`)
      return
    }
    const si =
      input.indexes?.find((i) => i.documentId === s.documentId) ??
      (s.documentId === documentId ? index : undefined)
    const table = si?.tables.find((t) => t.entryId === s.tableEntryId)
    const rowCells = s.row ? table?.cells?.filter((cell) => cell.row === s.row!.index) : undefined
    const rowBox = rowCells?.length
      ? inspectOutlineBox(rowCells.flatMap((cell) => inspectBoxOutline(cell.boxMm)))
      : undefined
    const ev: InspectEvidence = {
      documentId: s.documentId,
      pageId: s.pageId,
      boxMm: rowBox ?? table?.boxMm ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 },
      entryId: s.tableEntryId,
      label: s.title ?? 'Schedule',
      ...(s.row ? { rowIndex: s.row.index } : {}),
    }
    if (s.row && !rowBox)
      item.warnings.push(
        'Exact schedule row bounds unavailable; navigation opens the source table.',
      )
    for (const [key, text] of Object.entries(s.row?.values ?? {}))
      if (text) item.values.push(value(`schedule:${key}`, key, text, 'schedule', ev))
    const segs = s.segments ?? []
    const order = view?.level ? input.levelOrder?.(view.level) : null
    const lowest = (seg: (typeof segs)[number]) =>
      Math.min(input.levelOrder!(seg.fromLevel)!, input.levelOrder!(seg.toLevel)!)
    const covering = segs.filter((seg) => {
      if (order == null || !input.levelOrder) return false
      const a = input.levelOrder(seg.fromLevel),
        b = input.levelOrder(seg.toLevel)
      return a != null && b != null && order >= Math.min(a, b) && order <= Math.max(a, b)
    })
    // A splice level ends one segment and starts the next: a plan cuts the column going up.
    const starting = covering.filter((seg) => lowest(seg) === order)
    const matches = covering.length > 1 && starting.length === 1 ? starting : covering
    const columnSources = table ? readColumnSchedule(table.rows, true) : null
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i]
      const source = columnSources?.marks
        .find((m) => foldMark(m.mark) === foldMark(el.mark))
        ?.segments.find(
          (source) =>
            source.from === seg.fromLevel && source.to === seg.toLevel && source.size === seg.size,
        )?.sourceCell
      const cell = source
        ? table?.cells?.find((cell) => cell.row === source.row && cell.column === source.column)
        : undefined
      const segmentEvidence = cell ? { ...ev, boxMm: cell.boxMm, rowIndex: cell.row } : ev
      if (
        !cell &&
        !item.warnings.includes(
          'Exact schedule segment bounds unavailable; navigation opens the source table.',
        )
      )
        item.warnings.push(
          'Exact schedule segment bounds unavailable; navigation opens the source table.',
        )
      item.related.push({
        id: `segment:${i}`,
        label: `${seg.fromLevel} → ${seg.toLevel}`,
        value: [seg.size, seg.reinf].filter(Boolean).join(' · '),
        current: matches.includes(seg),
        evidence: segmentEvidence,
        segment: {
          from: seg.fromLevel,
          to: seg.toLevel,
          fromOrder: input.levelOrder?.(seg.fromLevel) ?? null,
          toOrder: input.levelOrder?.(seg.toLevel) ?? null,
        },
      })
    }
    if (segs.length && order == null)
      item.warnings.push('Current level is unknown; no schedule segment has been selected.')
    if (matches.length > 1)
      item.warnings.push('Several schedule segments cover this level; review the schedule.')
    const size = matches.length === 1 ? matches[0] : segs.length ? null : s.row
    // This level's size, or none where the level does not pick one: never the first segment's.
    const read = segs.length
      ? matches.length === 1
        ? segmentSizeOf(el, matches[0])
        : null
      : scheduleSizeOf(el)
    if (read && item.takeoffMark) {
      item.takeoffMark.sides = read.sides
      if (read.heightMm) item.takeoffMark.heightMm = read.heightMm
    }
    if (size) {
      const dims = [
        size.diameterMm ?? size.widthMm,
        'diameterMm' in size && size.diameterMm ? size.diameterMm : size.depthMm,
      ]
      if (item.kind === 'column' && dims.every((n) => n != null)) dims.sort((a, b) => a! - b!)
      for (let k = 0; k < 2; k++) {
        const n = dims[k]
        if (n == null) continue
        const label = k ? 'Depth' : 'Width'
        const sourceEvidence =
          matches.length === 1 ? (item.related.find((r) => r.current)?.evidence ?? ev) : ev
        const v = value(`schedule:${label}`, label, mm(n), 'schedule', sourceEvidence)
        v.numberMm = n
        const drawn = item.values.find((v) => v.id === `drawn:${label}`)
        if (drawn?.numberMm != null && Math.abs(drawn.numberMm - n) > INSPECT.toleranceMm) {
          v.warning = `Drawn ${drawn.value}; schedule ${v.value}.`
          drawn.warning = v.warning
          item.warnings.push(v.warning)
        }
        item.values.push(v)
      }
    }
    // Other occurrences are navigable evidence, never assumed to be stacked at the same place.
    for (const occ of el.occurrences)
      if (occ.documentId !== documentId || occ.pageId !== pageId) {
        const oi = input.indexes?.find((i) => i.documentId === occ.documentId)
        const os = oi?.sheets?.find((s) => s.pageId === occ.pageId)
        const ov = os?.views
          ?.filter((v) => holds(v.boxMm, occ.atMm))
          .sort((a, b) => area(a.boxMm) - area(b.boxMm))[0]
        item.related.push({
          id: `occurrence:${occ.documentId}:${occ.pageId}:${occ.tagId ?? occ.atMm.x}`,
          label: [os?.sheetNumber ?? occ.pageId, ov?.level].filter(Boolean).join(' · '),
          value: 'Alignment not established',
          ...(os?.sheetNumber ? { sheet: os.sheetNumber } : {}),
          ...(ov?.level ? { level: ov.level } : {}),
          evidence: {
            documentId: occ.documentId,
            pageId: occ.pageId,
            boxMm: occ.shape?.boxMm ??
              occ.boxMm ?? {
                minX: occ.atMm.x - 2,
                minY: occ.atMm.y - 2,
                maxX: occ.atMm.x + 2,
                maxY: occ.atMm.y + 2,
              },
            label: el.mark,
            ...(occ.tagId ? { entryId: occ.tagId } : {}),
          },
        })
      }
  }
  const corrected = (entryId: string, field: string): string | number | undefined => {
    const reading = (input.findings ?? [])
      .filter(
        (f) =>
          f.kind === 'correction' &&
          f.entry.documentId === documentId &&
          f.entry.entryId === entryId &&
          f.field === field,
      )
      .at(-1)
    return reading?.kind === 'correction' && reading.value !== null ? reading.value : undefined
  }
  const rejected = new Set(
    (input.findings ?? [])
      .filter(
        (f) =>
          f.kind === 'correction' &&
          f.entry.documentId === documentId &&
          f.field === 'entry' &&
          f.value === null,
      )
      .flatMap((f) => (f.kind === 'correction' ? [f.entry.entryId] : [])),
  )
  for (const callout of index?.callouts ?? []) {
    if (callout.pageId !== pageId || rejected.has(callout.entryId) || !included(callout.boxMm))
      continue
    const ev = evidence(callout.boxMm, callout.text, callout.entryId),
      item = make(`callout:${callout.entryId}`, 'tag', `Reference ${callout.text}`, ev)
    item.values.push(value('reference', 'Reference', callout.text, 'callout', ev))
    const targets = (input.indexes ?? (index ? [index] : [])).flatMap((i) =>
      (i.sheets ?? [])
        .filter((s) => foldMark(s.sheetNumber ?? '') === foldMark(callout.sheet))
        .map((sheet) => ({ index: i, sheet })),
    )
    for (const { index: targetIndex, sheet: target } of targets) {
      // Only choose a view when its explicit number is the callout's exact leading reference.
      const number = /^\s*([A-Z0-9.-]+)\s*[/\n]/i.exec(callout.text)?.[1]
      const views = number
        ? (target.views ?? []).filter((v) => foldMark(v.number ?? '') === foldMark(number))
        : []
      const view = views.length === 1 ? views[0] : undefined
      const boxMm =
        view?.boxMm ??
        (target.views?.length
          ? inspectOutlineBox(target.views.flatMap((v) => inspectBoxOutline(v.boxMm)))
          : target.titleBlockMm)
      if (boxMm)
        item.related.push({
          id: `reference:${targetIndex.documentId}:${target.pageId}`,
          label: view
            ? `${view.number} · ${view.title ?? 'Referenced view'}`
            : `Referenced sheet ${target.sheetNumber}`,
          value: target.title ?? callout.sheet,
          evidence: {
            documentId: targetIndex.documentId,
            pageId: target.pageId,
            boxMm,
            entryId: view?.entryId ?? target.entryId,
            label: target.sheetNumber ?? callout.sheet,
          },
        })
      else
        item.warnings.push(
          `Referenced sheet ${target.sheetNumber} is indexed but its navigation bounds are unavailable.`,
        )
    }
    if (!targets.length)
      item.warnings.push(`Referenced sheet ${callout.sheet} is not available in this drawing set.`)
    if (targets.length > 1)
      item.warnings.push('Several sheets match this reference; choose the intended source.')
    items.push(item)
  }
  const takeoffMarkOf = (mark: string, el: DrawingElement | undefined) => {
    const at = el && isBeamElement(el) ? (occ: Occurrence) => occ.boxMm : tagBox
    return {
      mark,
      elementKind: el?.elementKind ?? 'tag',
      sides: [],
      occurrences: (el?.occurrences ?? []).flatMap((occ) =>
        occ.from === 'tag'
          ? [
              {
                documentId: occ.documentId,
                pageId: occ.pageId,
                atMm: at(occ) ? center(at(occ)!) : occ.atMm,
                ...(occ.scale ? { scale: occ.scale } : {}),
              },
            ]
          : [],
      ),
    }
  }
  /** A tag on another level names this column: inferred, and its schedule read at this level. */
  const assumeMark = (item: InspectItem) => {
    const assumed = input.assumedMarks?.[item.id]
    if (!assumed) return
    const els = (input.elements ?? []).filter(
      (el) => el.elementKind === 'column' && foldMark(el.mark) === foldMark(assumed.mark),
    )
    if (els.length !== 1) return
    item.label = `Column ${assumed.mark}`
    item.kind = 'column'
    item.warnings = [assumed.note]
    item.values.push(value('mark', 'Mark', assumed.mark, 'callout', assumed.evidence, 'inferred'))
    item.takeoffMark = takeoffMarkOf(assumed.mark, els[0])
    schedule(item, els[0])
  }
  const claimed = new Set<string>()
  for (const tag of index?.tags ?? []) {
    if (tag.pageId !== pageId || rejected.has(tag.entryId)) continue
    const tagText = String(corrected(tag.entryId, 'text') ?? tag.text)
    const els =
      tagText === tag.text
        ? matching(tag.entryId, tagText)
        : (input.elements ?? []).filter((el) => foldMark(el.mark) === foldMark(tagText))
    const el = els.length === 1 ? els[0] : undefined
    // A beam has no filled shape: the tag's nearest fill is something else, not its section.
    const beamTag = !!el && isBeamElement(el)
    const shapeId = beamTag ? null : index?.tagLinks[tag.entryId]?.shapeId
    const shape = shapeId
      ? index?.shapes.find((s) => s.entryId === shapeId && s.pageId === pageId)
      : undefined
    if (
      !included(tag.boxMm) &&
      !(shape && included(shape.boxMm, shapeOutline(shape))) &&
      input.tagId !== tag.entryId
    )
      continue
    const kind =
      el?.elementKind === 'column' ? 'column' : el?.elementKind === 'beam' ? 'beam' : 'tag'
    const ev = evidence(
      shape?.boxMm ?? tag.boxMm,
      tag.text,
      shape?.entryId ?? tag.entryId,
      shape ? shapeOutline(shape) : undefined,
    )
    const item = make(
      `tag:${tag.entryId}`,
      kind,
      `${kind === 'tag' ? 'Tag' : kind === 'column' ? 'Column' : 'Beam'} ${tagText}`,
      ev,
    )
    item.values.push(
      value('mark', 'Mark', tagText, 'callout', evidence(tag.boxMm, tagText, tag.entryId)),
    )
    item.correction = {
      evidence: evidence(tag.boxMm, tagText, tag.entryId),
      field: 'text',
      label: 'Mark',
      value: tagText,
    }
    if (tagText !== tag.text)
      item.values.push(
        value(
          'original:mark',
          'Original mark',
          tag.text,
          'callout',
          evidence(tag.boxMm, tag.text, tag.entryId),
        ),
      )
    if (shape) {
      claimed.add(shape.entryId)
      const outline = shapeOutline(shape)
      item.values.push(
        measure('drawn:Width', 'Width', shape.widthMm, ev, {
          a: outline[0],
          b: outline[3],
        }),
        measure('drawn:Depth', 'Depth', shape.lengthMm, ev, {
          a: outline[0],
          b: outline[1],
        }),
      )
    }
    if ((!beamTag && index?.tagLinks[tag.entryId]?.ambiguous) || els.length > 1)
      item.warnings.push('Ambiguous tag association: confirm the outline or choose another tag.')
    item.takeoffMark = takeoffMarkOf(tagText, el)
    if (el) schedule(item, el)
    else item.warnings.push(`No unique schedule match for ${tag.text}.`)
    items.push(item)
  }
  for (const shape of index?.shapes ?? []) {
    if (shape.pageId !== pageId || claimed.has(shape.entryId) || !included(shape.boxMm)) continue
    const ev = evidence(shape.boxMm, 'Recognized filled shape', shape.entryId, shapeOutline(shape))
    const column =
      ratio &&
      shape.widthMm * ratio >= 150 &&
      shape.lengthMm * ratio <= 2000 &&
      shape.lengthMm <= shape.widthMm * 3
    const item = make(
      `shape:${shape.entryId}`,
      column ? 'column' : 'unknown',
      column ? 'Possible column' : 'Filled shape',
      ev,
    )
    item.values.push(
      measure('drawn:Width', 'Width', shape.widthMm, ev, {
        a: shapeOutline(shape)[0],
        b: shapeOutline(shape)[3],
      }),
      measure('drawn:Depth', 'Depth', shape.lengthMm, ev, {
        a: shapeOutline(shape)[0],
        b: shapeOutline(shape)[1],
      }),
    )
    item.warnings.push('Shape has no confirmed tag; its element kind is inferred.')
    assumeMark(item)
    items.push(item)
  }
  for (const r of index?.regions ?? []) {
    if (r.pageId !== pageId || r.role === 'ignore' || rejected.has(r.id)) continue
    const outline = r.candidates[0]?.outline
    const b = outline?.length ? inspectOutlineBox(outline) : r.boxMm
    if (!included(b, outline)) continue
    const ev = evidence(b, r.text, r.id, outline)
    const item = make(`region:${r.id}`, 'slab', 'Slab region', ev)
    item.values.push(
      value('callout', 'Callout', r.text, 'callout', evidence(r.boxMm, r.text, r.id)),
    )
    const thicknessCorrection = corrected(r.id, 'thicknessMm')
    const thickness =
      thicknessCorrection !== undefined &&
      Number.isFinite(Number(thicknessCorrection)) &&
      Number(thicknessCorrection) > 0
        ? Number(thicknessCorrection)
        : r.thicknessMm
    if (thickness != null)
      item.correction = {
        evidence: evidence(r.boxMm, r.text, r.id),
        field: 'thicknessMm',
        label: 'Thickness (mm)',
        value: thickness,
      }
    if (thickness != null) {
      const v = value(
        'thickness',
        'Thickness',
        mm(thickness),
        'callout',
        evidence(r.boxMm, r.text, r.id),
        r.fromStep && thicknessCorrection === undefined ? 'inferred' : 'specified',
      )
      v.numberMm = thickness
      if (thicknessCorrection !== undefined)
        v.warning = `User correction; original callout thickness ${r.thicknessMm == null ? 'not read' : mm(r.thicknessMm)}.`
      item.values.push(v)
    }
    if (outline?.length && ratio) {
      const paperArea =
        Math.abs(
          outline.reduce((sum, p, i) => {
            const q = outline[(i + 1) % outline.length]
            return sum + p.x * q.y - q.x * p.y
          }, 0),
        ) / 2
      item.values.push({
        ...value(
          'area',
          'Outline area',
          `${area2(paperArea * ratio * ratio)} (gross outline)`,
          'drawn',
          ev,
          'measured',
        ),
        numberMm2: paperArea * ratio * ratio,
      })
    }
    if (r.candidates.length > 1)
      item.warnings.push(
        `${r.candidates.length} possible region outlines; choose the correct outline.`,
      )
    if (r.confidence < 0.8)
      item.warnings.push(
        'Region association is uncertain; review the highlighted callout and outline.',
      )
    items.push(item)
  }
  for (const opening of index?.openings ?? []) {
    if (opening.pageId !== pageId || !opening.outline.length) continue
    const b = inspectOutlineBox(opening.outline)
    if (!included(b, opening.outline)) continue
    const ev = evidence(b, opening.text ?? 'Opening', opening.id, opening.outline),
      item = make(`opening:${opening.id}`, 'opening', 'Opening', ev)
    item.values.push(
      value(
        'kind',
        'Kind',
        opening.text ?? opening.kind,
        'callout',
        ev,
        opening.text ? 'specified' : 'inferred',
      ),
    )
    items.push(item)
  }
  for (const [i, step] of (index?.steps ?? []).entries()) {
    if (step.pageId !== pageId) continue
    const b = inspectOutlineBox([step.a, step.b])
    if (!included(b)) continue
    const ev = evidence(b, 'Step'),
      item = make(`step:${i}`, 'step', 'Slab step', ev)
    if (step.depthMm != null) {
      const v = value('depth', 'Depth', mm(step.depthMm), 'callout', ev)
      v.numberMm = step.depthMm
      item.values.push(v)
    } else item.warnings.push('Step depth is not specified.')
    items.push(item)
  }
  if (input.linework && !input.linework.tooDense) {
    // Limited to the window, so the limit counts this window's fills, not the whole page's.
    const geometry = pageGeometry({
      linework: input.linework,
      meets: box,
      limit: INSPECT.maxGeometry,
      group: 'fill',
      openings: false,
      ...(input.furniture ? { skip: input.furniture } : {}),
    })
    if (geometry.truncated) {
      result.truncated = true
      result.notices.push('Geometry reading reached its limit; inspect a smaller window.')
    }
    for (const group of geometry.fills)
      for (const shape of group.shapes) {
        const r = shape.rectangle
        if (!included(shape.box, shape.points)) continue
        const isWall =
          !!r &&
          r.lengthMm >= r.widthMm * 3 &&
          !!ratio &&
          r.widthMm * ratio >= 75 &&
          r.widthMm * ratio <= 1500
        if (!isWall) {
          if (
            items.some(
              (item) =>
                item.kind !== 'text' &&
                item.kind !== 'tag' &&
                holds(item.evidence.boxMm, center(shape.box)) &&
                Math.abs(area(item.evidence.boxMm) - area(shape.box)) < 1,
            )
          )
            continue
          const width = r?.widthMm ?? shape.box.maxX - shape.box.minX,
            depth = r?.lengthMm ?? shape.box.maxY - shape.box.minY
          const column =
            !!r && !!ratio && width * ratio >= 150 && depth * ratio <= 2000 && depth <= width * 3
          const ev = evidence(shape.box, 'Unrecognized filled outline', undefined, shape.points),
            item = make(
              `fill:${shape.box.minX}:${shape.box.minY}`,
              column ? 'column' : 'unknown',
              column ? 'Possible column' : 'Unrecognized filled outline',
              ev,
            )
          const c = center(shape.box),
            angle = r?.directionRad ?? 0,
            u = { x: Math.cos(angle), y: Math.sin(angle) },
            n = { x: -Math.sin(angle), y: Math.cos(angle) }
          const wd = r
            ? {
                a: { x: c.x - (n.x * width) / 2, y: c.y - (n.y * width) / 2 },
                b: { x: c.x + (n.x * width) / 2, y: c.y + (n.y * width) / 2 },
              }
            : {
                a: { x: shape.box.minX, y: shape.box.minY },
                b: { x: shape.box.maxX, y: shape.box.minY },
              }
          const dd = r
            ? {
                a: { x: c.x - (u.x * depth) / 2, y: c.y - (u.y * depth) / 2 },
                b: { x: c.x + (u.x * depth) / 2, y: c.y + (u.y * depth) / 2 },
              }
            : {
                a: { x: shape.box.minX, y: shape.box.minY },
                b: { x: shape.box.minX, y: shape.box.maxY },
              }
          item.values.push(
            measure('drawn:Width', 'Width', width, ev, wd),
            measure('drawn:Depth', 'Depth', depth, ev, dd),
          )
          item.warnings.push(
            'No indexed element identity established; review the outline and choose a nearby tag.',
          )
          assumeMark(item)
          items.push(item)
          continue
        }
        if (!r) continue
        const ev = evidence(shape.box, 'Filled wall', undefined, shape.points),
          item = make(`wall:fill:${shape.box.minX}:${shape.box.minY}`, 'wall', 'Filled wall', ev)
        const mid = center(shape.box),
          u = { x: Math.cos(r.directionRad), y: Math.sin(r.directionRad) }
        const full = {
          a: { x: mid.x - (u.x * r.lengthMm) / 2, y: mid.y - (u.y * r.lengthMm) / 2 },
          b: { x: mid.x + (u.x * r.lengthMm) / 2, y: mid.y + (u.y * r.lengthMm) / 2 },
        }
        const run = point ? full : clippedLine(full.a, full.b, box)
        item.values.push(measure('thickness', 'Thickness', r.widthMm, ev))
        if (run)
          item.values.push(
            measure(
              'length',
              point ? 'Length' : 'Length in window',
              Math.hypot(run.b.x - run.a.x, run.b.y - run.a.y),
              ev,
              run,
            ),
          )
        else
          item.warnings.push(
            'Window touches the wall face but misses its centerline; no run length reported.',
          )
        items.push(item)
      }
    if (ratio) {
      const beams = inspectBeams(input.linework, ratio, input.runs ?? []).filter(({ beam }) => {
        const outline = beamOutline(beam)
        return included(inspectOutlineBox(outline), outline)
      })
      for (const { beam, run, tags } of beams) {
        const outline = beamOutline(beam)
        const ev = evidence(inspectOutlineBox(outline), `Beam ${beam.mark}`, undefined, outline)
        const id = `beam:${beam.mark}:${number(beam.from.x)}:${number(beam.from.y)}`
        const item = make(id, 'beam', `Beam ${beam.mark}`, ev)
        const drawn = point ? { a: beam.from, b: beam.to } : clippedLine(beam.from, beam.to, box)
        item.values.push(
          value('size', 'Size', run.text, 'callout', evidence(run.boxMm, run.text)),
          measure('thickness', 'Width', beam.widthPaperMm, ev, { a: outline[0], b: outline[3] }),
        )
        if (drawn)
          item.values.push(
            measure(
              'length',
              point ? 'Length' : 'Length in window',
              Math.hypot(drawn.b.x - drawn.a.x, drawn.b.y - drawn.a.y),
              ev,
              drawn,
            ),
          )
        item.takeoffMark = {
          mark: beam.mark,
          elementKind: 'beam',
          sides: [beam.widthMm, beam.depthMm].filter((side): side is number => side != null),
          occurrences: tags.map((tag) => ({ documentId, pageId, atMm: center(tag.boxMm) })),
        }
        items.push(item)
      }
      const pairs = readWallPairs(input.linework, ratio, input.runs, box)
      if (pairs.truncated)
        result.notices.push(
          'Two-line walls not read: this sheet has too much linework. A smaller window will not change this.',
        )
      for (const [i, w] of pairs.walls.entries()) {
        const outline = [w.faces[0].a, w.faces[0].b, w.faces[1].b, w.faces[1].a],
          b = inspectOutlineBox(outline)
        if (
          !included(b, outline) ||
          beams.some(({ beam }) => wallOfBeam(w, beam)) ||
          items.some(
            (it) =>
              it.kind === 'wall' &&
              Math.abs(area(it.evidence.boxMm) - area(b)) < 1 &&
              holds(it.evidence.boxMm, center(b)),
          )
        )
          continue
        const ev = evidence(b, 'Parallel wall faces', undefined, outline),
          item = make(`wall:pair:${i}`, 'wall', 'Two-line wall', ev)
        item.values.push(
          measure('thickness', 'Thickness', w.thicknessMm, ev, {
            a: w.faces[0].a,
            b: w.faces[1].a,
          }),
        )
        const run = point
          ? { a: w.centerline[0], b: w.centerline[1] }
          : clippedLine(w.centerline[0], w.centerline[1], box)
        if (run)
          item.values.push(
            measure(
              'length',
              point ? 'Length' : 'Length in window',
              Math.hypot(run.b.x - run.a.x, run.b.y - run.a.y),
              ev,
              run,
            ),
          )
        else
          item.warnings.push(
            'Window touches the wall face but misses its centerline; no run length reported.',
          )
        item.warnings.push('Wall identity is inferred from parallel faces.')
        items.push(item)
      }
    }
    // Outline candidates allow inspecting untagged, unrecognized geometry without inventing a kind.
    if (!items.length || input.outline) {
      const candidates = input.outline
        ? [{ points: input.outline, box: inspectOutlineBox(input.outline) }]
        : pageGeometry({
            linework: input.linework,
            meets: box,
            limit: INSPECT.maxGeometry,
            group: 'style',
            openings: false,
            ...(input.furniture ? { skip: input.furniture } : {}),
          }).outlines
      for (const [i, s] of candidates.entries())
        if (included(s.box, s.points)) {
          const ev = evidence(s.box, 'Unrecognized outline', undefined, s.points),
            item = make(
              `outline:${i}`,
              'unknown',
              input.outline ? 'Picked outline' : 'Unrecognized outline',
              ev,
            )
          item.values.push(
            measure('drawn:Width', 'Width', s.box.maxX - s.box.minX, ev, {
              a: { x: s.box.minX, y: s.box.minY },
              b: { x: s.box.maxX, y: s.box.minY },
            }),
            measure('drawn:Depth', 'Depth', s.box.maxY - s.box.minY, ev, {
              a: { x: s.box.minX, y: s.box.minY },
              b: { x: s.box.minX, y: s.box.maxY },
            }),
          )
          item.warnings.push('Outline measured; no element identity established.')
          items.push(item)
        }
    }
  } else if (input.linework?.tooDense) {
    result.notices.push(
      'Linework is too dense to measure safely; index and text readings remain available.',
    )
  }
  for (const [i, run] of (input.runs ?? []).entries())
    if (run.text.trim() && included(run.boxMm)) {
      const ev = evidence(run.boxMm, run.text),
        item = make(`text:${i}`, 'text', run.text, ev)
      item.values.push(value('text', 'Text', run.text, 'callout', ev))
      items.push(item)
    }
  for (const item of input.extraItems ?? [])
    if (
      item.evidence.documentId === documentId &&
      item.evidence.pageId === pageId &&
      included(item.evidence.boxMm, item.evidence.outline)
    )
      items.push({
        ...item,
        values: item.values.map((v) => ({ ...v })),
        warnings: [...item.warnings],
        related: [...item.related],
      })
  // What a sheet carries and what is too fine to read say so, instead of an unrecognized area.
  const onlyText = items.every((item) => item.kind === 'text')
  const onFurniture =
    !!input.furniture?.length && !!input.linework && onlyText && furnitureIn(input.linework)
  if (onFurniture) {
    const ev = evidence(box, 'Title block or seal', undefined, inspectBoxOutline(box))
    items.push(make('furniture', 'unknown', 'Title block or seal', ev))
  }
  for (const [i, ink] of (input.denseInk ?? []).entries()) {
    if (onFurniture || !holds(ink.boxMm, at)) continue
    const ev = evidence(ink.boxMm, 'Dense graphic', undefined, inspectBoxOutline(ink.boxMm)),
      item = make(`dense:${i}`, 'unknown', 'Dense graphic', ev)
    item.values.push(
      value('segments', 'Fine strokes', number(ink.segments), 'drawn', ev, 'measured'),
    )
    item.warnings.push('Too many fine strokes here to read them as separate items.')
    items.push(item)
  }
  // Compare independent model facts only with an unambiguous overlapping item of the same kind.
  // A spatial association remains inferred; neither source silently overwrites the other.
  for (const drawn of items.filter(
    (i) => i.kind === 'wall' || i.kind === 'column' || i.kind === 'slab',
  )) {
    const matches = items.filter((model) => {
      if (model.kind !== 'record' || model.modelKind !== drawn.kind) return false
      const a = drawn.evidence.boxMm,
        b = model.evidence.boxMm
      const overlap =
        Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)) *
        Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY))
      return overlap > 0 && overlap / Math.min(area(a), area(b)) > 0.5
    })
    if (matches.length > 1) {
      drawn.warnings.push(
        'Several model records overlap this item; choose the intended record before comparing.',
      )
      continue
    }
    const model = matches[0]
    if (!model) continue
    for (const v of drawn.values.filter((v) => v.source === 'drawn' && v.numberMm != null)) {
      const columnSides = model.values
        .filter((m) => m.numberMm != null && ['width', 'depth'].includes(m.label.toLowerCase()))
        .sort((a, b) => a.numberMm! - b.numberMm!)
      const modelValue =
        drawn.kind === 'column' && columnSides.length === 2 && ['Width', 'Depth'].includes(v.label)
          ? columnSides[v.label === 'Width' ? 0 : 1]
          : model.values.find(
              (m) => m.numberMm != null && m.label.toLowerCase() === v.label.toLowerCase(),
            )
      if (!modelValue) continue
      const copied = { ...modelValue, id: `model:${modelValue.id}`, certainty: 'inferred' as const }
      if (Math.abs(modelValue.numberMm! - v.numberMm!) > INSPECT.toleranceMm) {
        const warning = `Drawn ${v.label.toLowerCase()} ${v.value}; overlapping model ${modelValue.value}. Verify the spatial match.`
        v.warning = warning
        copied.warning = warning
        drawn.warnings.push(warning)
        model.warnings.push(warning)
      }
      drawn.values.push(copied)
    }
  }
  if (!items.length) {
    const ev = evidence(box, 'Inspection window', undefined, inspectBoxOutline(box)),
      item = make('window', 'unknown', 'Unrecognized area', ev)
    item.warnings.push(
      'No recognized item here. Pick an outline or choose a nearby tag to refine the inspection.',
    )
    items.push(item)
  }
  const nearby = (index?.tags ?? [])
    .filter((t) => t.pageId === pageId)
    .map((t) => ({ tag: t, d: Math.hypot(center(t.boxMm).x - at.x, center(t.boxMm).y - at.y) }))
    .filter((x) => x.d <= 30)
    .sort((a, b) => a.d - b.d)
    .slice(0, 8)
  for (const item of items)
    if (item.kind === 'unknown' || item.warnings.some((w) => w.includes('tag')))
      item.candidateTags = nearby.map(({ tag }) => ({
        id: tag.entryId,
        label: tag.text,
        evidence: evidence(tag.boxMm, tag.text, tag.entryId),
      }))
  const excluded = new Set(input.excludedIds ?? [])
  const unique = [
    ...new Map(items.filter((i) => !excluded.has(i.id)).map((i) => [i.id, i])).values(),
  ]
  const priority: Record<InspectItem['kind'], number> = {
    tag: 0,
    column: 1,
    beam: 2,
    wall: 3,
    markup: 4,
    record: 5,
    opening: 6,
    step: 7,
    slab: 8,
    text: 9,
    unknown: 10,
  }
  unique.sort(
    (a, b) =>
      priority[a.kind] - priority[b.kind] || area(a.evidence.boxMm) - area(b.evidence.boxMm),
  )
  const max = Math.max(1, Math.min(1000, input.maxItems ?? INSPECT.maxItems))
  result.items = unique.slice(0, max)
  result.truncated ||= unique.length > max
  if (unique.length > max)
    result.notices.push(
      `Showing ${max} of ${unique.length} items. Narrow the window for complete results.`,
    )
  result.summary = summarizeInspection(result.items)
  return result
}

export function summarizeInspection(items: readonly InspectItem[]): InspectSummary[] {
  const groups = new Map<InspectItem['kind'], InspectSummary>()
  for (const item of items) {
    const s = groups.get(item.kind) ?? { kind: item.kind, count: 0 }
    s.count++
    const length = item.values.find((v) => v.id === 'length' && v.source === 'drawn')?.numberMm
    if (length != null) s.lengthMm = (s.lengthMm ?? 0) + length
    const measuredArea = item.values.find(
      (v) => v.source === 'drawn' && v.numberMm2 != null,
    )?.numberMm2
    if (measuredArea != null) s.areaMm2 = (s.areaMm2 ?? 0) + measuredArea
    groups.set(item.kind, s)
  }
  return [...groups.values()]
}
export function compareInspectItems(left: InspectItem, right: InspectItem): InspectComparison[] {
  const fields = new Map<string, { label: string; left?: InspectValue; right?: InspectValue }>()
  for (const [side, item] of [
    ['left', left],
    ['right', right],
  ] as const)
    for (const v of item.values) {
      const key = `${v.source}:${v.label}`,
        r = fields.get(key) ?? { label: `${v.source} · ${v.label}` }
      r[side] = v
      fields.set(key, r)
    }
  return [...fields.values()].map((r) => ({
    label: r.label,
    left: r.left?.value ?? null,
    right: r.right?.value ?? null,
    different:
      r.left?.numberMm != null && r.right?.numberMm != null
        ? Math.abs(r.left.numberMm - r.right.numberMm) > INSPECT.toleranceMm
        : r.left?.value !== r.right?.value,
  }))
}
export function inspectionReport(result: InspectResult): string {
  return [
    [result.place.sheet, result.place.view, result.place.level, result.place.scale]
      .filter(Boolean)
      .join(' · '),
    ...result.notices,
    ...result.items.flatMap((item) => [
      item.label,
      ...item.values.map(
        (v) =>
          `  ${v.source} (${v.certainty}) · ${v.label}: ${v.value}${v.warning ? ` ⚠ ${v.warning}` : ''} [${v.evidence.documentId}/${v.evidence.pageId}${v.evidence.entryId ? `/${v.evidence.entryId}` : ''}${v.evidence.rowIndex != null ? ` row ${v.evidence.rowIndex}` : ''}]`,
      ),
      ...item.warnings.map((w) => `  ⚠ ${w}`),
      ...item.related.map((r) => `  ${r.current ? '▶ ' : ''}${r.label}: ${r.value}`),
    ]),
  ].join('\n')
}
