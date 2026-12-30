/**
 * Sheet furniture: the ink a drawing set repeats on its sheets, as the frame, the title strip, a
 * logo and the engineer's seal. Pure and worker-safe.
 *
 * Ink that repeats is not enough: stacked floor plans share their walls and grids too. So what the
 * sheets draw differently marks the drawing (`PDF_SHEET_FURNITURE.cellMm` cells), a flood from the
 * page's edge finds what lies outside it, and only repeated ink out there is furniture: a plan's
 * interior is walled off by the tags and dimensions that change around it.
 *
 * Segments compare by a hash of their rounded ends, whatever their order on the page or their index,
 * so what is read here applies to any reading of a page.
 */
import { PDF_SHEET_FURNITURE } from '../../config/pdf-policy'
import type { PageLinework } from '../../integrations/pdf/linework'

export interface SheetFurniture {
  /** The hashes of the furniture's segments, ascending. */
  keys: Uint32Array
  /** Names this furniture, for classes kept against it. */
  basis: string
}

/** A hash of segment `s`'s ends, the same whichever way it was drawn. */
function keyOf(c: Float64Array, s: number): number {
  const q = PDF_SHEET_FURNITURE.keyMm
  let ax = Math.round(c[4 * s] / q)
  let ay = Math.round(c[4 * s + 1] / q)
  let bx = Math.round(c[4 * s + 2] / q)
  let by = Math.round(c[4 * s + 3] / q)
  if (ax > bx || (ax === bx && ay > by)) [ax, ay, bx, by] = [bx, by, ax, ay]
  let hash = 0x811c9dc5
  for (const v of [ax, ay, bx, by]) hash = Math.imul(hash ^ v, 0x01000193)
  return hash >>> 0
}

/** The furniture of `pages`, sheets of one set; null with too few sheets or nothing repeated. */
export function readSheetFurniture(pages: readonly PageLinework[]): SheetFurniture | null {
  const P = PDF_SHEET_FURNITURE
  if (pages.length < P.minSheets) return null
  const seen = new Map<number, number>()
  for (const page of pages) {
    const keys = new Set<number>()
    for (let s = 0; s < page.segmentCount; s++) keys.add(keyOf(page.coords, s))
    for (const key of keys) seen.set(key, (seen.get(key) ?? 0) + 1)
  }
  const need = Math.ceil(pages.length * P.share)
  let maxX = 0
  let maxY = 0
  for (const page of pages)
    for (let s = 0; s < page.segmentCount; s++) {
      maxX = Math.max(maxX, page.coords[4 * s], page.coords[4 * s + 2])
      maxY = Math.max(maxY, page.coords[4 * s + 1], page.coords[4 * s + 3])
    }
  const nx = Math.ceil(maxX / P.cellMm) + 2
  const ny = Math.ceil(maxY / P.cellMm) + 2
  const cellOf = (c: Float64Array, s: number) => {
    const x = Math.floor((c[4 * s] + c[4 * s + 2]) / 2 / P.cellMm)
    const y = Math.floor((c[4 * s + 1] + c[4 * s + 3]) / 2 / P.cellMm)
    return (Math.min(ny - 1, Math.max(0, y)) * nx + Math.min(nx - 1, Math.max(0, x))) | 0
  }
  // What differs marks the drawing; the flood from the page's edge finds what lies outside it.
  const drawing = new Uint8Array(nx * ny)
  for (const page of pages)
    for (let s = 0; s < page.segmentCount; s++)
      if ((seen.get(keyOf(page.coords, s)) ?? 0) < need) drawing[cellOf(page.coords, s)] = 1
  const outside = new Uint8Array(nx * ny)
  const stack: number[] = []
  for (let x = 0; x < nx; x++) stack.push(x, (ny - 1) * nx + x)
  for (let y = 0; y < ny; y++) stack.push(y * nx, y * nx + nx - 1)
  while (stack.length) {
    const i = stack.pop()!
    if (outside[i] || drawing[i]) continue
    outside[i] = 1
    const x = i % nx
    if (x > 0) stack.push(i - 1)
    if (x < nx - 1) stack.push(i + 1)
    if (i >= nx) stack.push(i - nx)
    if (i < (ny - 1) * nx) stack.push(i + nx)
  }
  const kept = new Set<number>()
  for (const page of pages)
    for (let s = 0; s < page.segmentCount; s++) {
      const key = keyOf(page.coords, s)
      if ((seen.get(key) ?? 0) >= need && outside[cellOf(page.coords, s)]) kept.add(key)
    }
  if (!kept.size) return null
  const keys = Uint32Array.from(kept).sort()
  let hash = keys.length
  for (let i = 0; i < keys.length; i++) hash = Math.imul(hash ^ keys[i], 0x01000193)
  return { keys, basis: `${keys.length}.${(hash >>> 0).toString(36)}` }
}

/** 1 per segment of `linework` that is furniture. */
export function furnitureMask(linework: PageLinework, keys: Uint32Array): Uint8Array {
  const known = new Set(keys)
  const out = new Uint8Array(linework.segmentCount)
  for (let s = 0; s < linework.segmentCount; s++)
    if (known.has(keyOf(linework.coords, s))) out[s] = 1
  return out
}
