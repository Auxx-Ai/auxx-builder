/**
 * The values of an area's holes kept with their loops (F10's pattern), as pure functions over
 * `PdfMeasureAreaGeometry.holeFields`: one entry per loop, `null` for none.
 *
 * - **Normal form:** a loop bounding a filled part keeps `null`; with no hole holding a value the
 *   field is absent, so an area that never had one saves as before.
 * - **Loop edits carry values** (`carriedHoleFields`): a command that keeps the loops one for one
 *   keeps the values by index; one that changes the loops gives each new hole the values of the old
 *   hole it overlaps, when they agree. A new hole holds none. The PDF history's reconcile step applies
 *   it (`carryHoleFields`), so no edit command needs its own rule.
 */
import type { PdfDocument } from './document'
import type { PdfFieldValues } from './field'
import type { PdfMarkup } from './markup'
import type { PdfMeasureAreaGeometry, PdfMeasureVertex } from './measurement'
import { flattenVertices, pointInPolygon } from './polygon'
import { regionDepths } from './region'

type Loops = readonly (readonly PdfMeasureVertex[])[]

/** Whether loop `index` of `loops` is a hole (odd depth, A5). */
export const isHoleLoop = (loops: Loops, index: number): boolean =>
  (regionDepths(loops)[index] ?? 0) % 2 === 1

/** The hole loops of `loops`, by index. */
export const holeLoopIndexes = (loops: Loops): number[] =>
  regionDepths(loops).flatMap((depth, index) => (depth % 2 === 1 ? [index] : []))

/** A point of a loop's inside for matching: the centroid of its outline as a polygon. */
function loopPoint(loop: readonly PdfMeasureVertex[]) {
  let twice = 0
  let cx = 0
  let cy = 0
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i]
    const b = loop[(i + 1) % loop.length]
    const cross = a.x * b.y - b.x * a.y
    twice += cross
    cx += (a.x + b.x) * cross
    cy += (a.y + b.y) * cross
  }
  return Math.abs(twice) > 1e-12 ? { x: cx / (3 * twice), y: cy / (3 * twice) } : loop[0]
}

/** Whether two loops overlap as far as matching goes: either one's inner point is inside the other. */
export function loopsMatch(
  a: readonly PdfMeasureVertex[],
  b: readonly PdfMeasureVertex[],
): boolean {
  if (!a.length || !b.length) return false
  const inside = (point: { x: number; y: number }, loop: readonly PdfMeasureVertex[]) =>
    pointInPolygon(point, flattenVertices(loop, true)) !== 'outside'
  return inside(loopPoint(a), b) || inside(loopPoint(b), a)
}

const hasValues = (values: PdfFieldValues | null | undefined): values is PdfFieldValues =>
  !!values && Object.keys(values).length > 0

/**
 * `values` in normal form for `loops`: one entry per loop, `null` on loops that are no hole and on
 * holes with none; absent (undefined) when no hole holds a value.
 */
export function normalHoleFields(
  loops: Loops,
  values: readonly (PdfFieldValues | null | undefined)[] | undefined,
): (PdfFieldValues | null)[] | undefined {
  if (!values) return undefined
  const depths = regionDepths(loops)
  const out = loops.map((_, index) => {
    const held = values[index]
    return depths[index] % 2 === 1 && hasValues(held) ? held : null
  })
  return out.some((entry) => entry !== null) ? out : undefined
}

/** An area's geometry with `values` in normal form (the field dropped when no hole holds one). */
export function withHoleFields<G extends PdfMeasureAreaGeometry>(
  geometry: G,
  values: readonly (PdfFieldValues | null | undefined)[] | undefined,
): G {
  const { holeFields: _, ...rest } = geometry
  const normal = normalHoleFields(geometry.loops, values)
  return (normal ? { ...rest, holeFields: normal } : rest) as G
}

/**
 * The hole values of an area whose loops changed from `before` to `loops`: by index when the loops
 * still correspond one for one (as `carriedHoleKinds`), else each new hole takes the values of the
 * old holes holding values that it overlaps, when they agree. Normal form (`normalHoleFields`).
 */
export function carriedHoleFields(
  before: PdfMeasureAreaGeometry,
  loops: Loops,
): (PdfFieldValues | null)[] | undefined {
  const values = before.holeFields
  if (!values?.some(hasValues)) return undefined
  const oldHoles = holeLoopIndexes(before.loops)
  const newHoles = holeLoopIndexes(loops)
  const byIndex =
    loops.length === before.loops.length &&
    newHoles.every((index) => oldHoles.includes(index)) &&
    newHoles.every(
      (index) =>
        loopsMatch(loops[index], before.loops[index]) ||
        !oldHoles.some((old) => loopsMatch(loops[index], before.loops[old])),
    )
  if (byIndex) return normalHoleFields(loops, values)
  const out = loops.map((): PdfFieldValues | null => null)
  for (const index of newHoles) {
    const found = new Map<string, PdfFieldValues | null>()
    for (const old of oldHoles)
      if (loopsMatch(loops[index], before.loops[old])) {
        const held = values[old] ?? null
        found.set(JSON.stringify(held), held)
      }
    if (found.size === 1) out[index] = structuredClone([...found.values()][0])
  }
  return normalHoleFields(loops, out)
}

const isArea = (
  markup: PdfMarkup | undefined,
): markup is Extract<PdfMarkup, { kind: 'measure-area' }> => markup?.kind === 'measure-area'

/**
 * The PDF history's reconcile step for hole values (HF6): an area whose `holeFields` no longer fit its
 * loops (absent, or of another length) takes `carriedHoleFields` from its saved self; values that fit
 * are the command's own and are kept. Either way they end in normal form (`withHoleFields`).
 */
export function carryHoleFields(base: PdfDocument, candidate: PdfDocument): void {
  let before: Map<string, PdfMarkup> | null = null
  const markups = candidate.records.markups
  for (let i = 0; i < markups.length; i++) {
    const markup = markups[i]
    if (!isArea(markup)) continue
    const geometry = markup.geometry
    const fits = !!geometry.holeFields && geometry.holeFields.length === geometry.loops.length
    let values: (PdfFieldValues | null)[] | undefined
    if (fits) values = geometry.holeFields
    else {
      before ??= new Map(base.records.markups.map((item) => [item.id, item]))
      const old = before.get(markup.id)
      if (!geometry.holeFields && (!isArea(old) || !old.geometry.holeFields)) continue
      values = isArea(old) ? carriedHoleFields(old.geometry, geometry.loops) : undefined
    }
    const next = withHoleFields(geometry, values)
    if (JSON.stringify(next.holeFields) !== JSON.stringify(geometry.holeFields))
      markups[i] = { ...markup, geometry: next }
  }
}
