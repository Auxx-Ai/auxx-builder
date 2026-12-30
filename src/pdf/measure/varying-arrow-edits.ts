/**
 * What drawing and removing a slope arrow does to an area: an arrow and point values are one or the
 * other per field, as Design's arrow and sloped edges are. Shared by Edit sketch's Finish and the
 * commands. Pure.
 */
import type {
  PdfMeasureAreaGeometry,
  PdfMeasureVertex,
  PdfVaryingArrow,
} from '../model/measurement'
import { varyingNeedsFold, varyingValueReader } from './varying-surface-input'

type Geometry = PdfMeasureAreaGeometry

const withoutPointValues = (
  loops: Geometry['loops'],
  fieldId: string,
): { loops: Geometry['loops']; cleared: boolean } => {
  let cleared = false
  const next = loops.map((loop) =>
    loop.map((vertex): PdfMeasureVertex => {
      if (vertex.varying?.[fieldId] === undefined) return vertex
      cleared = true
      const { [fieldId]: _gone, ...others } = vertex.varying
      const { varying: _old, ...rest } = vertex
      return Object.keys(others).length ? { ...rest, varying: others } : rest
    }),
  )
  return { loops: next, cleared }
}

/**
 * `geometry` with `arrow` on `fieldId`, which then varies: its point values go, and on a first arrow
 * so do the folds, unless a field still on point values needs them (a fold answers every field of the
 * object). `cleared` says something went, for the note. A later arrow replaces the first and touches
 * no fold.
 */
export function withVaryingArrow(
  geometry: Geometry,
  fieldId: string,
  arrow: PdfVaryingArrow,
): { geometry: Geometry; cleared: boolean } {
  const first = !geometry.varyingArrows?.[fieldId]
  const stripped = withoutPointValues(geometry.loops, fieldId)
  const varyingArrows = { ...geometry.varyingArrows, [fieldId]: arrow }
  const next: Geometry = {
    ...geometry,
    loops: stripped.loops,
    varyingFieldIds: geometry.varyingFieldIds?.includes(fieldId)
      ? geometry.varyingFieldIds
      : [...(geometry.varyingFieldIds ?? []), fieldId],
    varyingArrows,
  }
  if (!first || !geometry.folds?.length) return { geometry: next, cleared: stripped.cleared }
  const kept = (next.varyingFieldIds ?? []).some(
    (id) => !varyingArrows[id] && varyingNeedsFold({ loops: next.loops, varyingArrows }, id),
  )
  if (kept) return { geometry: next, cleared: stripped.cleared }
  const { folds: _gone, ...rest } = next
  return { geometry: rest, cleared: true }
}

/**
 * `geometry` without `fieldId`'s arrow, its calculated values written onto the points, so nothing is
 * lost and the object looks as it did; a value that reads 0 is saved as exactly 0. An arrow that reads
 * blank (VF29, VF36) writes nothing, as a value below zero is never saved on a point.
 */
export function withoutVaryingArrow(geometry: Geometry, fieldId: string): Geometry {
  if (!geometry.varyingArrows?.[fieldId]) return geometry
  const valueAt = varyingValueReader(geometry, fieldId)
  const { [fieldId]: _gone, ...others } = geometry.varyingArrows
  const { varyingArrows: _old, ...rest } = geometry
  return {
    ...rest,
    ...(Object.keys(others).length ? { varyingArrows: others } : {}),
    loops: valueAt
      ? geometry.loops.map((loop) =>
          loop.map((vertex) => ({
            ...vertex,
            varying: { ...vertex.varying, [fieldId]: valueAt(vertex) },
          })),
        )
      : geometry.loops,
  }
}
