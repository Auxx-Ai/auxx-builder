/**
 * The Edges overlay: a page's lines drawn in the color of their class
 * (`../drawing/edge-overlay.ts`), with the chords dashed and the extensions dotted, and doors' jamb
 * lines solid in the door tint, as drawing index overlay items (`./overlay-layer.tsx`). Shown by
 * the slab region review's Edges toggle and Fill area's Edges switch; never picked, never printed.
 *
 * The colors are the review palette's (`REGION_TINTS`, the match line and opening tints), drawn on
 * the paper as every review overlay is.
 */
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import type { EdgeClassName } from '../drawing/edge-classes'
import { type EdgeOverlayLine, edgeOverlayLines } from '../drawing/edge-overlay'
import type { RegionPage } from '../drawing/regions'
import type { OverlayItem } from './panel-model'
import { REGION_TINTS } from './region-review'

/** Each class's color (none is not drawn). */
export const EDGE_CLASS_TINTS: Readonly<Record<Exclude<EdgeClassName, 'none'>, string>> =
  Object.freeze({
    line: REGION_TINTS[0],
    wall: REGION_TINTS[5],
    step: REGION_TINTS[2],
    // The match line tint of the review (`MATCH_LINE_TINT`).
    match: '#7048e8',
    dashed: '#495057',
    structuralDashed: REGION_TINTS[7],
    annotation: REGION_TINTS[4],
    symbol: REGION_TINTS[3],
    hatch: '#868e96',
    ignored: REGION_TINTS[6],
    // Doors in teal-green, their jamb lines solid in the same tint.
    door: '#099268',
  })

/** Chords and extensions: the drawing index's review orange. */
export const EDGE_GAP_TINT = REGION_TINTS[1]

/** Each class in words, in the legend's order. */
export const EDGE_CLASS_LABELS: readonly [Exclude<EdgeClassName, 'none'>, string][] = [
  ['line', 'Structure'],
  ['wall', 'Wall'],
  ['step', 'Step'],
  ['match', 'Match line'],
  ['dashed', 'Dashed'],
  ['structuralDashed', 'Structural dashed'],
  ['annotation', 'Annotation'],
  ['symbol', 'Symbol'],
  ['hatch', 'Hatch'],
  ['door', 'Door'],
  ['ignored', 'Ignored'],
]

/** The overlay items of a page read for regions (see the file comment). */
export function edgesOverlayItems(
  read: Pick<RegionPage, 'edges' | 'excluded' | 'input'>,
  options: {
    /** Only lines meeting this box (the view, Fill area's window); null: the page. */
    window?: PdfBox | null
    chords?: readonly EdgeOverlayLine[]
    extensions?: readonly EdgeOverlayLine[]
  } = {},
): OverlayItem[] {
  const items: OverlayItem[] = []
  const base = { tab: 'issues' as const, boxMm: null, atMm: null, rejected: false }
  for (const [name, lines] of edgeOverlayLines(read, options.window ?? null)) {
    if (name === 'none') continue
    items.push({
      ...base,
      id: `edges:${name}`,
      kind: 'edges',
      label: name,
      linesMm: lines,
      tint: EDGE_CLASS_TINTS[name],
    })
  }
  // The jamb lines that close the doors' openings.
  const window = options.window ?? null
  const jambs = read.edges.doors
    .map((door) => door.jamb)
    .filter(
      (line) =>
        !window ||
        (Math.max(line.a.x, line.b.x) >= window.minX &&
          Math.min(line.a.x, line.b.x) <= window.maxX &&
          Math.max(line.a.y, line.b.y) >= window.minY &&
          Math.min(line.a.y, line.b.y) <= window.maxY),
    )
  if (jambs.length)
    items.push({
      ...base,
      id: 'edges:jambs',
      kind: 'edges',
      label: 'jambs',
      linesMm: jambs.map((line) => ({ a: line.a, b: line.b })),
      tint: EDGE_CLASS_TINTS.door,
    })
  if (options.chords?.length)
    items.push({
      ...base,
      id: 'edges:chords',
      kind: 'edges',
      label: 'chords',
      linesMm: options.chords.map((line) => ({ a: line.a, b: line.b })),
      linePattern: 'dashed',
      tint: EDGE_GAP_TINT,
    })
  if (options.extensions?.length)
    items.push({
      ...base,
      id: 'edges:extensions',
      kind: 'edges',
      label: 'extensions',
      linesMm: options.extensions.map((line) => ({ a: line.a, b: line.b })),
      linePattern: 'dotted',
      tint: EDGE_GAP_TINT,
    })
  return items
}
