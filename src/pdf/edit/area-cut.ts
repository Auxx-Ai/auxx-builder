/**
 * The Knife on markups: which markup kinds a drawn cut separates (`PDF_AREA_CUT_KINDS`, parallel to
 * the line-kind table `PDF_LINE_KINDS`), the cut of one page's markups by a polyline with
 * `cutLoopsByPolyline` (exact: arcs stay arcs), and the pieces written back as one edit.
 *
 * - **Kinds:** areas (`measure-area`), perimeters (`measure-perimeter`) and zones, which may have
 *   several parts and holes; polygons, clouds, rectangles and ellipses (one loop). A cloud's pieces
 *   stay clouds; a rectangle's piece square to it stays a rectangle; any other piece of a rectangle
 *   or ellipse becomes a polygon with exact arcs (a cloudy one's a cloud). A locked markup is
 *   refused (`LOCKED_MARKUP_MESSAGE`, as Split refuses it). A markup the cut does not reach
 *   (`misses`) takes no part.
 * - **Pieces (K3):** the largest piece keeps the markup (its id, selection, estimator link); each
 *   other piece is a copy (`copiedMarkup` through `addMarkupCopiesMutation`: condition, overrides,
 *   categories, input values, layer, status, subject, custom values and comments, new ids; a zone
 *   piece takes the next free name, K9). An imported markup's pieces are no longer imported.
 * - **Data by vertex:** each edge keeps the edge tags of the edge it is part of (a cut edge has
 *   none); an area's hole values follow the hole they came from, per piece.
 * - **Scale:** a measurement piece whose first point lies in another scale than the original's
 *   takes the original's scale as its own (`ownScale`) when the original had none, so no piece
 *   changes scale by the cut.
 *
 * Pure; page mm. The cut's loops are read and written through the line-kind converters
 * (`bulgeChain`, `chainBulges`): bulges as sketch arcs, exact both ways.
 */
import {
  type CutPiece,
  type CutPoint,
  cutLoopsByPolyline,
  type RegionCutRefusalKey,
  type SketchChain,
} from '../../geometry/sketch'
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  addMarkupCopiesMutation,
  copiedMarkup,
  LOCKED_MARKUP_MESSAGE,
  markupExtentPoints,
  type MarkupCommandOptions,
  replaceMarkupsMutation,
} from '../commands/markups'
import type { PdfDocument } from '../model/document'
import { withoutImported } from '../model/imported'
import type { PdfMarkup, PdfMarkupKind, Point2 } from '../model/markup'
import {
  markupRegionInput,
  markupRegionLoops,
  type PdfRegionMarkup,
  pieceHoleFields,
  pieceLoops,
  pointBounds,
  withOriginalScale,
  writeRegionResult,
} from './region-markups'

/** The Knife's words (the bar, its refusals). */
export const PDF_KNIFE_TEXTS = Object.freeze({
  prompt:
    'Draw the cut through areas, perimeters, zones, polygons, clouds, rectangles and ellipses: click its points, then press Enter or double-click to cut.',
  drawing: 'Click the next point of the cut; Enter or a double-click cuts, Escape drops a point.',
  nothing: 'The cut separates no area, zone or shape. Draw it through the whole item.',
  needsTwo: 'Click at least two points for the cut.',
  locked: LOCKED_MARKUP_MESSAGE,
  refusals: {
    'invalid-loops': 'Its outline crosses or touches itself, so it cannot be cut.',
    misses: 'The cut does not reach it.',
    'open-end': 'The cut must go through the whole item: start and end it outside.',
    'along-edge': 'The cut runs along an edge.',
    'half-ellipse': 'Convert the ellipse to arcs first.',
    'no-separation': 'The cut leaves it in one piece.',
    'too-small': 'A piece would be too small.',
    'invalid-result': 'A piece would touch itself at a point. Move the cut.',
  } satisfies Record<RegionCutRefusalKey, string>,
})

/** One kind of the table (the plan's `resolve`, `eligible`, `loopsOf`, `writePieces`). */
export interface PdfAreaCutKind {
  /** Why the markup cannot be cut (null: it can). */
  eligible(markup: PdfMarkup): string | null
  /** Its loops as closed sketch chains: loop `i` is chain `k<i>`, vertex `k`'s `j` is `k<i>v<j>`. */
  loopsOf(markup: PdfMarkup): SketchChain[]
  /** The markup with `piece` as its geometry (the original's data carried by provenance). */
  withPiece(markup: PdfMarkup, piece: CutPiece): PdfMarkup
}

/**
 * A kind read and written through the shared region helpers (`region-markups.ts`): an area's hole
 * values follow their holes when it saves any.
 */
const regionCutKind: PdfAreaCutKind = {
  eligible: (markup) => (markup.locked ? PDF_KNIFE_TEXTS.locked : null),
  loopsOf: (markup) => markupRegionInput(markup as PdfRegionMarkup),
  withPiece(markup, piece) {
    const region = markup as PdfRegionMarkup
    const loops = pieceLoops(piece, markupRegionLoops(region))
    const values =
      region.kind === 'measure-area' && region.geometry.holeFields
        ? pieceHoleFields(piece, region.geometry.holeFields)
        : undefined
    return writeRegionResult(region, loops, values)
  },
}

/** The Knife's table by markup kind; kinds not listed take no part. */
export const PDF_AREA_CUT_KINDS: Partial<Record<PdfMarkupKind, PdfAreaCutKind>> = {
  'measure-area': regionCutKind,
  'measure-perimeter': regionCutKind,
  zone: regionCutKind,
  polygon: regionCutKind,
  rectangle: regionCutKind,
  ellipse: regionCutKind,
  cloud: regionCutKind,
}

export const isPdfAreaCutKind = (kind: string): boolean => Object.hasOwn(PDF_AREA_CUT_KINDS, kind)

/** One markup the cut reaches: its pieces (largest first), or its refusal. */
export type PdfKnifeItem =
  | { markup: PdfMarkup; ok: true; pieces: CutPiece[] }
  | { markup: PdfMarkup; ok: false; message: string; points: Point2[] }

/** The cut of one page: every markup it reaches. */
export interface PdfKnifeResult {
  items: PdfKnifeItem[]
  /** The number of pieces the cut items make. */
  pieceCount: number
}

export interface PdfKnifeQuery {
  document: PdfDocument
  pageId: string
  cut: readonly CutPoint[]
  /** Only these markups (the selection before the tool); empty: every markup of a cut kind. */
  targetIds?: readonly string[]
  hiddenLayerIds?: ReadonlySet<string>
}

/**
 * The markups of the page a cut may reach, in document order: the targets when any of them is of
 * a cut kind, else every markup of a cut kind on a shown layer.
 */
export function knifeCandidates(query: Omit<PdfKnifeQuery, 'cut'>): PdfMarkup[] {
  const onPage = query.document.records.markups.filter(
    (markup) =>
      markup.pageId === query.pageId &&
      isPdfAreaCutKind(markup.kind) &&
      !query.hiddenLayerIds?.has(markup.layerId),
  )
  const wanted = new Set(query.targetIds ?? [])
  const targeted = onPage.filter((markup) => wanted.has(markup.id))
  return targeted.length ? targeted : onPage
}

/** The cut of `query.cut` through the page's markups (`knifeCandidates`). */
export function knifeCut(query: PdfKnifeQuery): PdfKnifeResult {
  const items: PdfKnifeItem[] = []
  if (query.cut.length < 2) return { items, pieceCount: 0 }
  const cutBox = pointBounds(query.cut)
  for (const markup of knifeCandidates(query)) {
    const box = pointBounds(markupExtentPoints(markup))
    // Arcs may bulge past their points: a margin of the box's size keeps them in.
    const pad = Math.max(box.maxX - box.minX, box.maxY - box.minY) * 0.5
    if (
      cutBox.maxX < box.minX - pad ||
      cutBox.minX > box.maxX + pad ||
      cutBox.maxY < box.minY - pad ||
      cutBox.minY > box.maxY + pad
    )
      continue
    const kind = PDF_AREA_CUT_KINDS[markup.kind]!
    const outcome = cutLoopsByPolyline(kind.loopsOf(markup), query.cut)
    if (!outcome.ok && outcome.key === 'misses') continue
    const refusal = kind.eligible(markup)
    if (refusal) {
      items.push({ markup, ok: false, message: refusal, points: outcome.ok ? [] : outcome.points })
      continue
    }
    if (!outcome.ok) {
      items.push({
        markup,
        ok: false,
        message: PDF_KNIFE_TEXTS.refusals[outcome.key],
        points: outcome.points,
      })
      continue
    }
    items.push({ markup, ok: true, pieces: outcome.pieces })
  }
  const pieceCount = items.reduce((sum, item) => sum + (item.ok ? item.pieces.length : 0), 0)
  return { items, pieceCount }
}

/** The first refusal of a cut, as the bar's message (empty: none). */
export function knifeRefusal(result: PdfKnifeResult): string {
  const refused = result.items.find((item) => !item.ok)
  return refused && !refused.ok ? refused.message : ''
}

/** The cut as one edit of the document. */
export interface PdfKnifeEdit {
  mutation: HistoryMutation<PdfDocument>
  /** The markups as the edit leaves them: each cut markup, then its new pieces. */
  markups: PdfMarkup[]
  /** The cut markups' ids (each keeps its largest piece), then the new pieces' ids. */
  selectIds: string[]
}

/**
 * The edit of a cut (`knifeCut`): each cut markup takes its largest piece, its other pieces are
 * copies of it; one undo step. Refused items are left as they are. Null when nothing is cut.
 */
export function knifeEdit(
  document: PdfDocument,
  result: PdfKnifeResult,
  options?: MarkupCommandOptions,
): PdfKnifeEdit | null {
  const cut = result.items.filter((item) => item.ok)
  if (!cut.length) return null
  const kept: PdfMarkup[] = []
  const added: { source: PdfMarkup; copies: PdfMarkup[] }[] = []
  for (const item of cut) {
    const { markup } = item
    const kind = PDF_AREA_CUT_KINDS[markup.kind]!
    const write = (base: PdfMarkup, piece: CutPiece) =>
      withOriginalScale(document, markup, kind.withPiece(base, piece))
    const [largest, ...rest] = item.pieces
    // An edit: the imported annotation no longer matches (as the line commands drop it).
    const plain = withoutImported(structuredClone(markup))
    delete plain.autoSetup
    kept.push(write(plain, largest))
    added.push({
      source: markup,
      copies: rest.map((piece) => write(copiedMarkup(markup, options), piece)),
    })
  }
  const mutation: HistoryMutation<PdfDocument> = (candidate, base) => {
    replaceMarkupsMutation(kept, options)(candidate, base)
    for (const { source, copies } of added)
      if (copies.length)
        addMarkupCopiesMutation(
          copies.map(() => source),
          copies,
          options,
        )(candidate, base)
  }
  const copies = added.flatMap((entry) => entry.copies)
  return {
    mutation,
    markups: [...kept, ...copies],
    selectIds: [...kept.map((markup) => markup.id), ...copies.map((markup) => markup.id)],
  }
}
