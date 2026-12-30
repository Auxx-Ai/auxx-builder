/**
 * Markups on the builder's line-tool table: which markup kinds Trim/Extend, Split, Offset and Align
 * take, how a markup reads as sketch chains (its straight and arc segments, one chain per loop) and
 * how chains are written back, and the line-tool store the builder's drivers (`trimPair`,
 * `trimSingle`, `offsetPlacementEdit` in `src/editor/line-kinds/tools/drivers.ts`) run over.
 *
 * The store is a draft of the picked markups as sketch chains (`PdfLineDraft`, a `SessionDraft`),
 * so the hooks are the sketch session's (`sessionChainLineTools`): Trim/Extend moves chain
 * vertices, Split and the cut make new chains, Offset moves or copies a chain. `lineDraftEdit`
 * turns the draft back into one markup edit: moved geometry, new markups (split pieces, offset
 * copies, copies of their source with new ids) and removed ones. Measurement values are never saved
 * (`measureValue` reads the geometry on every draw), so they follow at once.
 *
 * Chain ids: the markup id for its first loop, `<id>~c<i>` for an area's or perimeter's loop `i + 1`.
 * Vertex ids: `v<k>` by index. Arcs are the measurement's bulges as sketch arc curves (the same DXF
 * convention, exact both ways).
 */
import { type FixedBoundaryPick, SketchEditError, type SketchChain } from '../../geometry/sketch'
import type { SketchVertex } from '../../model/sketch'
import type { LineToolStore } from '../../editor/line-kinds/tools/drivers'
import {
  type SessionChainLineTools,
  type SessionChainPick,
  type SessionDraft,
  sessionChainLineTools,
} from '../../editor/line-kinds/tools/session-chain'
import type { FixedTrimPick } from '../../editor/line-kinds/tools/contracts'
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  addMarkupCopiesMutation,
  copiedMarkup,
  deleteMarkupsMutation,
  LOCKED_MARKUP_MESSAGE,
  type MarkupCommandOptions,
  setMarkupGeometriesMutation,
} from '../commands/markups'
import { boxCorners } from '../markups/geometry/box'
import { bandVertex } from '../measure/band-sides'
import { edgeValuesOf, withEdgeValues } from '../model/edge-tags'
import type { PdfDocument } from '../model/document'
import {
  lineEndSizesOf,
  type PdfLineEnd,
  type PdfLineEnds,
  type PdfMarkup,
  type PdfMarkupBox,
  type PdfMarkupKind,
  type PdfMarkupOfKind,
  type Point2,
  savedLineEndSizes,
} from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'

/** What a markup kind offers the line tools (the plan's table, "Which markups each tool takes"). */
export interface PdfLineRoles {
  /** Trim/Extend moves its ends (open, straight segments only). */
  trim: boolean
  /** Split at a point and Cut piece. */
  split: boolean
  /**
   * Offset: the whole chain, or an outer loop only (A5: a loop bounding a filled part from outside;
   * areas and perimeters keep their other loops).
   */
  offset: false | 'chain' | 'outer'
  /** Align moves it (rigidly, or a free end of an open chain onto the reference). */
  align: boolean
  /** Its edges are Trim/Extend boundaries and Align references. */
  boundary: boolean
}

/** One kind of the table: its roles, its chains, and the markup with its chains replaced. */
export interface PdfMarkupLineKind<K extends PdfMarkupKind = PdfMarkupKind> {
  roles: PdfLineRoles
  chains(markup: PdfMarkupOfKind<K>): SketchChain[]
  /**
   * The markup with `chains` (same order and loop count as `chains`) as its geometry; absent for
   * kinds whose geometry the tools never rewrite from chains (frames: Align moves them rigidly).
   * `piece`: the chains are a piece of the markup's own (Split), so a line end stays only on an end
   * that is still the original end.
   */
  withChains?(
    markup: PdfMarkupOfKind<K>,
    chains: readonly SketchChain[],
    piece: boolean,
  ): PdfMarkupOfKind<K>
}

const vertexId = (index: number) => `v${index}`

/** The chain id of loop `loop` of markup `markupId` (0: the markup's id). */
export const lineChainId = (markupId: string, loop = 0): string =>
  loop === 0 ? markupId : `${markupId}~c${loop - 1}`

/** The markup a chain id belongs to and the loop it is. */
export function lineChainOwner(chainId: string): { markupId: string; loop: number } {
  const at = chainId.lastIndexOf('~c')
  if (at < 0) return { markupId: chainId, loop: 0 }
  return { markupId: chainId.slice(0, at), loop: Number(chainId.slice(at + 2)) + 1 }
}

const pointsChain = (id: string, points: readonly Point2[], closed: boolean): SketchChain => ({
  id,
  closed,
  vertices: points.map((point, index) => ({ id: vertexId(index), x: point.x, y: point.y })),
})

/** Saved vertices (bulges) as a sketch chain (`v<k>` ids; arcs as sketch arcs, exact). */
export const bulgeChain = (
  id: string,
  points: readonly PdfMeasureVertex[],
  closed: boolean,
): SketchChain => ({
  id,
  closed,
  vertices: points.map((point, index): SketchVertex => {
    const last = !closed && index === points.length - 1
    return {
      id: vertexId(index),
      x: point.x,
      y: point.y,
      ...(point.bulge && !last ? { curve: { kind: 'arc', bulge: point.bulge } } : {}),
    }
  }),
})

const chainPoints = (chain: SketchChain): Point2[] =>
  chain.vertices.map((vertex) => ({ x: vertex.x, y: vertex.y }))

/** A sketch chain as saved vertices (arcs as bulges; the inverse of `bulgeChain`). */
export const chainBulges = (chain: SketchChain): PdfMeasureVertex[] =>
  chain.vertices.map((vertex, index) => {
    const last = !chain.closed && index === chain.vertices.length - 1
    const bulge = !last && vertex.curve?.kind === 'arc' ? vertex.curve.bulge : 0
    return bulge ? { x: vertex.x, y: vertex.y, bulge } : { x: vertex.x, y: vertex.y }
  })

/** A box's corners as a closed chain (counter-clockwise from its own lower-left). */
const boxChain = (id: string, box: PdfMarkupBox) => pointsChain(id, boxCorners(box), true)

/** The box through four corners in `boxCorners` order, turned as `box` (its rotation kept). */
function boxOf(box: PdfMarkupBox, chain: SketchChain): PdfMarkupBox {
  const [a, b, , d] = chain.vertices
  const center = {
    x: chain.vertices.reduce((sum, v) => sum + v.x, 0) / 4,
    y: chain.vertices.reduce((sum, v) => sum + v.y, 0) / 4,
  }
  return {
    ...box,
    center,
    widthMm: Math.hypot(b.x - a.x, b.y - a.y),
    heightMm: Math.hypot(d.x - a.x, d.y - a.y),
  }
}

const SAME_END_MM = 1e-6
const same = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y) <= SAME_END_MM

/** A piece's line end: the original end where the piece still ends there, else none. */
const keptEnd = (end: PdfLineEnd, original: Point2, now: Point2): PdfLineEnd =>
  same(original, now) ? end : 'none'

const NONE: PdfLineRoles = Object.freeze({
  trim: false,
  split: false,
  offset: false,
  align: false,
  boundary: false,
})
const FRAME: PdfLineRoles = Object.freeze({ ...NONE, align: true, boundary: true })

const lineKind: PdfMarkupLineKind<'line' | 'arrow'> = {
  roles: { trim: true, split: true, offset: 'chain', align: true, boundary: true },
  chains: (markup) => [pointsChain(markup.id, [markup.geometry.start, markup.geometry.end], false)],
  withChains(markup, [chain], piece) {
    const [start, end] = chainPoints(chain)
    const { lineEnds } = markup.geometry
    if (!piece) return { ...markup, geometry: { ...markup.geometry, start, end } }
    const ends: PdfLineEnds = [
      keptEnd(lineEnds[0], markup.geometry.start, start),
      keptEnd(lineEnds[1], markup.geometry.end, end),
    ]
    // A size goes with its end: an end the piece loses loses its size.
    const sizes = lineEndSizesOf(markup.geometry)
    const endSizesMm = savedLineEndSizes([
      ends[0] === 'none' ? null : sizes[0],
      ends[1] === 'none' ? null : sizes[1],
    ])
    const { endSizesMm: _sizes, ...rest } = markup.geometry
    return {
      ...markup,
      geometry: { ...rest, start, end, lineEnds: ends, ...(endSizesMm ? { endSizesMm } : {}) },
    }
  },
}

/** Polylines and polygons: their points with arcs (bulges, PSM-4 Fillet). */
const pointsKind = (
  closed: boolean,
  roles: PdfLineRoles,
): PdfMarkupLineKind<'polyline' | 'polygon'> => ({
  roles,
  chains: (markup) => [bulgeChain(markup.id, markup.geometry.points, closed)],
  withChains: (markup, [chain]) =>
    ({ ...markup, geometry: { ...markup.geometry, points: chainBulges(chain) } }) as typeof markup,
})

/** A cloud: straight points (its scallops are drawn, never saved). */
const cloudKind: PdfMarkupLineKind<'cloud'> = {
  roles: { ...FRAME, offset: 'chain' },
  chains: (markup) => [pointsChain(markup.id, markup.geometry.points, true)],
  withChains: (markup, [chain]) => ({
    ...markup,
    geometry: { ...markup.geometry, points: chainPoints(chain) },
  }),
}

const boxKind: PdfMarkupLineKind<
  'rectangle' | 'ellipse' | 'text-box' | 'callout' | 'stamp' | 'image'
> = {
  roles: FRAME,
  chains: (markup) => [boxChain(markup.id, markup.geometry.box)],
}

const loopKind: PdfMarkupLineKind<'measure-area' | 'measure-perimeter'> = {
  roles: { trim: false, split: false, offset: 'outer', align: true, boundary: true },
  chains: (markup) =>
    markup.geometry.loops.map((loop, index) =>
      bulgeChain(lineChainId(markup.id, index), loop, true),
    ),
  // The loops are replaced one for one, so an area's hole values (HF6) stay by index: an Offset
  // copy keeps its source's. Each edge keeps its tags and field values, read back from its source
  // edge (`sourceSegments`).
  withChains: (markup, chains) => ({
    ...markup,
    geometry: {
      ...markup.geometry,
      loops: chains.map((chain, loop) => {
        const source = markup.geometry.loops[loop] ?? []
        const from = sourceSegments(chain, source.length)
        return chainBulges(chain).map((vertex, index) =>
          withEdgeValues(vertex, edgeValuesOf(source[from[index] ?? -1])),
        )
      }),
    },
  }),
}

const rectangleKind: PdfMarkupLineKind<'rectangle'> = {
  roles: { ...FRAME, offset: 'chain' },
  chains: (markup) => [boxChain(markup.id, markup.geometry.box)],
  // An offset rectangle stays a rectangle: the grown or shrunk corners, its rotation kept.
  withChains: (markup, [chain]) => ({
    ...markup,
    geometry: { ...markup.geometry, box: boxOf(markup.geometry.box, chain) },
  }),
}

/** An ellipse is no boundary (no straight edge); Align moves it by its frame's sides. */
const ellipseKind: PdfMarkupLineKind<'ellipse'> = {
  roles: { ...FRAME, boundary: false },
  chains: (markup) => [boxChain(markup.id, markup.geometry.box)],
}

const lengthKind: PdfMarkupLineKind<'measure-length'> = {
  roles: { trim: true, split: false, offset: false, align: true, boundary: true },
  // The measured segment, not the dimension line.
  chains: (markup) => [pointsChain(markup.id, [markup.geometry.a, markup.geometry.b], false)],
  withChains: (markup, [chain]) => {
    const [a, b] = chainPoints(chain)
    return { ...markup, geometry: { ...markup.geometry, a, b } }
  },
}

/**
 * The source segment each segment of `chain` is (a piece of), by its index in the path the chain
 * was read from (`bulgeChain`: vertex `v<k>` starts segment `k`), or -1. The tools move vertices
 * and cut chains but never turn one around, so a segment that starts at `v<k>` is segment `k`, one
 * that starts at a new vertex (a split or cut point) and ends at `v<k>` is segment `k - 1`, and a
 * chain of new vertices only (an offset copy) has its source's segments in order.
 */
function sourceSegments(chain: SketchChain, sourceCount: number): number[] {
  const indexOf = (vertex: SketchVertex | undefined): number => {
    const match = vertex ? /^v(\d+)$/.exec(vertex.id) : null
    return match ? Number(match[1]) : -1
  }
  const vertices = chain.vertices
  const copy = vertices.length === sourceCount && vertices.every((v) => indexOf(v) < 0)
  // A closed chain's last vertex starts the closing segment (a loop's segment `k - 1` wraps).
  const starts = chain.closed ? vertices : vertices.slice(0, -1)
  return starts.map((vertex, index) => {
    if (copy) return index
    const start = indexOf(vertex)
    if (start >= 0) return start
    const end = indexOf(vertices[(index + 1) % vertices.length])
    return end < 0 ? -1 : chain.closed ? (end - 1 + sourceCount) % sourceCount : end - 1
  })
}

const polylengthKind: PdfMarkupLineKind<'measure-polylength'> = {
  roles: { trim: true, split: true, offset: 'chain', align: true, boundary: true },
  chains: (markup) => [bulgeChain(markup.id, markup.geometry.points, false)],
  // Each segment keeps its own band justification, its edge tags (ET6), its field values (F10) and
  // its segment values, which a sketch vertex has no place for: they are read back from the source
  // segment (`sourceSegments`).
  withChains: (markup, [chain]) => {
    const source = markup.geometry.points
    const from = sourceSegments(chain, source.length)
    return {
      ...markup,
      geometry: {
        points: chainBulges(chain).map((vertex, index) => {
          const segment = source[from[index] ?? -1]
          return bandVertex(
            vertex,
            segment?.justification,
            segment?.edgeTags ?? null,
            segment?.fields ?? null,
            segment?.segment ?? null,
          )
        }),
      },
    }
  },
}

/**
 * The line-tool table by markup kind; kinds not listed take no part (angles, radii, arc lengths,
 * counts, notes, ink and text markups).
 */
// biome-ignore lint/suspicious/noExplicitAny: an entry may serve several kinds (line and arrow)
export const PDF_LINE_KINDS: Partial<Record<PdfMarkupKind, PdfMarkupLineKind<any>>> = {
  line: lineKind,
  arrow: lineKind,
  polyline: pointsKind(false, {
    trim: true,
    split: true,
    offset: 'chain',
    align: true,
    boundary: true,
  }),
  polygon: pointsKind(true, { ...FRAME, offset: 'chain' }),
  cloud: cloudKind,
  rectangle: rectangleKind,
  ellipse: ellipseKind,
  'text-box': boxKind,
  callout: boxKind,
  stamp: boxKind,
  image: boxKind,
  'measure-length': lengthKind,
  'measure-polylength': polylengthKind,
  'measure-area': loopKind,
  'measure-perimeter': loopKind,
}

/** The table's entry of `markup`'s kind, or null. */
export function pdfLineKind(markup: PdfMarkup): PdfMarkupLineKind | null {
  return (PDF_LINE_KINDS[markup.kind] as PdfMarkupLineKind | undefined) ?? null
}

/** The roles of `markup` (none for a kind outside the table). */
export const pdfLineRoles = (markup: PdfMarkup): PdfLineRoles => pdfLineKind(markup)?.roles ?? NONE

/** The markup's chains (none for a kind outside the table). */
export const markupLineChains = (markup: PdfMarkup): SketchChain[] =>
  (pdfLineKind(markup) as PdfMarkupLineKind<PdfMarkupKind> | null)?.chains(markup as never) ?? []

// ── The store ───────────────────────────────────────────────────────────────────────────────

/** The refusals of the tools on markups (the session's texts, in the PDF's words). */
export const PDF_LINE_TEXTS = Object.freeze({
  trimLine: 'The markup is no longer on the page.',
  offsetLine: 'The markup is no longer on the page.',
  splitLine: 'The markup is no longer on the page.',
  splitSecond:
    'Pick a second point on the same markup, or press Enter to split at the first point.',
  splitHasPoint: 'Pick a point between the markup’s points.',
})

/**
 * The picked markups as a line-tool store: their chains, the markups by id (for the item lock and
 * the write back) and the ids of chains this edit made, by the chain they came from.
 */
export interface PdfLineDraft extends SessionDraft {
  chains: readonly SketchChain[]
  markups: ReadonlyMap<string, PdfMarkup>
  /** A new chain's source chain (split pieces, offset copies). */
  sources: Map<string, string>
  /** The chain an edit works on now: the source of the chains it makes. */
  current: string
  /** The chains as the draft began, by id (what changed is told by identity). */
  initial: ReadonlyMap<string, SketchChain>
}

/** A refusal is a `SketchEditError`; a locked markup refuses a change (`LOCKED_MARKUP_MESSAGE`). */
export const PDF_LINE_STORE: LineToolStore<PdfLineDraft> = {
  error: (message) => new SketchEditError(message),
  locked: (draft, ids) =>
    ids.some((id) => draft.markups.get(lineChainOwner(id).markupId)?.locked)
      ? LOCKED_MARKUP_MESSAGE
      : '',
}

/** The draft of the markups `ids` (their chains, in document order). */
export function lineDraft(
  document: PdfDocument,
  ids: readonly string[],
  newId: () => string,
): PdfLineDraft {
  const wanted = new Set(ids)
  const markups = new Map(
    document.records.markups
      .filter((markup) => wanted.has(markup.id))
      .map((markup) => [markup.id, markup]),
  )
  const sources = new Map<string, string>()
  let vertex = 0
  const chains = [...markups.values()].flatMap(markupLineChains)
  const draft: PdfLineDraft = {
    chains,
    initial: new Map(chains.map((chain) => [chain.id, chain])),
    markups,
    sources,
    current: '',
    newVertexId: () => `n${vertex++}`,
    newChainId: () => {
      const id = newId()
      sources.set(id, draft.current)
      return id
    },
  }
  return draft
}

/** A markup pick as the session line kind's pick. */
export const sessionPick = (pick: {
  chainId: string
  startVertexId: string
  start: Point2
  end: Point2
  point: Point2
  curve?: SessionChainPick['curve']
}): SessionChainPick => ({
  kind: 'session',
  chainId: pick.chainId,
  startVertexId: pick.startVertexId,
  start: pick.start,
  end: pick.end,
  point: pick.point,
  ...(pick.curve ? { curve: pick.curve } : {}),
})

/** A straight line as a fixed Trim/Extend boundary (linework, a page edge, a frame side). */
export const fixedBoundary = (line: FixedBoundaryPick): FixedTrimPick => ({
  kind: 'fixed',
  physical: false,
  resolve: () => ({ start: { ...line.start }, end: { ...line.end } }),
})

const SESSION_TOOLS: SessionChainLineTools = sessionChainLineTools(PDF_LINE_TEXTS, {
  // Split takes open chains only: a closed loop would open (never reached).
  splitClosedLoop: () => 'open',
})

/**
 * The markup line kind: the session's hooks over `PdfLineDraft`, with the markup's own item lock
 * (`lockIds`), the source of new chains recorded (`current`), and a markup picked second that moves
 * too (Trim/Extend to Corner after a drawing line: the markup is the one trimmed).
 */
export const PDF_LINE_KIND: SessionChainLineTools = {
  ...SESSION_TOOLS,
  id: 'session',
  traits: { ...SESSION_TOOLS.traits, movesAsSecond: true },
  lockIds: (target) => [target.chainId],
  offset: (draft, target, distanceMm, side, copy) => {
    ;(draft as PdfLineDraft).current = target.chainId
    return SESSION_TOOLS.offset(draft, target, distanceMm, side, copy)
  },
  split: (draft, pick) => {
    ;(draft as PdfLineDraft).current = pick.chainId
    SESSION_TOOLS.split(draft, pick)
  },
  cut: (draft, a, b, first, second) => {
    ;(draft as PdfLineDraft).current = a.chainId
    return SESSION_TOOLS.cut(draft, a, b, first, second)
  },
}

/** One edit of the markups: the mutation, the markups it leaves (for the preview), the new ids. */
export interface PdfLineEdit {
  mutation: HistoryMutation<PdfDocument>
  /** The changed and new markups as the edit leaves them. */
  markups: PdfMarkup[]
  /** The changed markups' ids that remain, then the new ones. */
  changedIds: string[]
  newIds: string[]
}

/**
 * The draft back as one edit of the document: a markup whose chains changed takes them as its
 * geometry, one left without its first chain is removed (a cut that took all of it), and each new
 * chain becomes a copy of its source markup (`copiedMarkup`: new id, unlocked) with that chain in
 * place of the source chain (an area's copy keeps the source's other loops). `pieces`: the new chains
 * are pieces of their source (Split), so line ends stay only on the original ends.
 */
export function lineDraftEdit(
  draft: PdfLineDraft,
  pieces: boolean,
  options?: MarkupCommandOptions,
): PdfLineEdit {
  const before = draft.initial
  const after = new Map(draft.chains.map((chain) => [chain.id, chain]))
  const write = (markup: PdfMarkup, chains: readonly SketchChain[]) => {
    const kind = pdfLineKind(markup) as PdfMarkupLineKind<PdfMarkupKind> | null
    if (!kind?.withChains) throw new SketchEditError('This markup cannot be changed this way.')
    return kind.withChains(markup as never, chains, pieces) as PdfMarkup
  }
  const changed: PdfMarkup[] = []
  const removed: string[] = []
  for (const markup of draft.markups.values()) {
    const own = markupLineChains(markup)
    if (own.every((chain) => after.get(chain.id) === before.get(chain.id))) continue
    if (!after.has(markup.id)) {
      removed.push(markup.id)
      continue
    }
    changed.push(
      write(
        markup,
        own.map((chain) => after.get(chain.id) ?? chain),
      ),
    )
  }
  const added: { source: PdfMarkup; copy: PdfMarkup }[] = []
  for (const chain of draft.chains) {
    if (before.has(chain.id)) continue
    const sourceChain = draft.sources.get(chain.id)
    const owner = sourceChain ? lineChainOwner(sourceChain) : null
    const source = owner ? draft.markups.get(owner.markupId) : undefined
    if (!owner || !source) throw new SketchEditError('The markup is no longer on the page.')
    const own = markupLineChains(source)
    const chains = own.map((existing, loop) => (loop === owner.loop ? chain : existing))
    // A piece of a split follows the copy rules: `copiedMarkup` carries the comments (new ids).
    const copy = copiedMarkup(source, options)
    added.push({ source, copy: write(copy, chains) })
  }
  const mutation: HistoryMutation<PdfDocument> = (candidate, base) => {
    if (changed.length)
      setMarkupGeometriesMutation(
        changed.map((markup) => ({ id: markup.id, geometry: markup.geometry })),
        options,
      )(candidate, base)
    if (removed.length) deleteMarkupsMutation(removed, { alone: true })(candidate, base)
    for (const { source, copy } of added)
      addMarkupCopiesMutation([source], [copy], options)(candidate, base)
  }
  return {
    mutation,
    markups: [...changed, ...added.map((item) => item.copy)],
    changedIds: changed.map((markup) => markup.id),
    newIds: added.map((item) => item.copy.id),
  }
}
