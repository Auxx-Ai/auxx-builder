/**
 * The markups of one page, drawn in page mm over its tiles (PDF-2 brief, P2-f; batched in PDF-3,
 * P3-a). Mounted by the page view inside its canvas, once per shown page, and by the grip and
 * modify previews.
 *
 * - One group per page carries page mm → stack mm (`pageToStackAffine`), so the page's own and the
 *   view's rotation turn markups with the paper.
 * - Render order is the saved order (`markupsInDrawOrder`); hidden layers are skipped.
 * - The page's markups are drawn in a few shared geometries per style class (`batch-model.ts`),
 *   rebuilt when this page's markups change, in the order PDF-2 drew them one by one: each
 *   markup's fills, then its strokes, then its text (SDF); highlighter pens and text highlights
 *   multiply.
 * - Hover and selection halos (decision 15): every outline path again under the markup, pen width +
 *   3 px, in the pane's `selection` (opacity 0.45) or `hover` (0.3) color, as small batches of
 *   their own (a hover never rebuilds the page's batches). A link's halo is its thin hotspot
 *   outline; its hover follows its `hover`: none, the outline, or Invert, the hotspot filled in the
 *   hover color. View › Show links (LK12, `showLinks`) outlines every link of the page in the
 *   selection color at `PDF_LINKS.showLinksOpacity`, whatever its look.
 * - Text boxes and callouts draw their rich text layout: glyph runs into the text batch of their
 *   family face, highlights, rules and bullets into the fill and line batches, a Fixed box clipped
 *   with its overflow marker over the page's batches. The markup the inline editor edits is drawn
 *   without its text (its item rebuilt once when editing starts and ends). A markup laid out in
 *   Inter while its family's metrics load is drawn again when they arrive.
 * - Other kinds draw through `drawMarkup` (see `markup-batch-drawing.ts`).
 * - On a Dim or Dark page the batches take display colors (`display-items.ts`): the items stay as
 *   drawn from saved colors, and Original passes them through untouched.
 * - Pictures of stamps and images are textured quads (`markup-pictures.tsx`) at their place in the
 *   creation order: each takes the render order its `picture` primitive got among the batches
 *   (`PageBatches.pictures`).
 */
import { useMemo, useRef } from 'react'
import { Matrix4 } from 'three'
import { PDF_LINKS } from '../../../config/pdf-policy'
import { PAGE_INTERACTION_COLORS } from '../../appearance/page-overlay-colors'
import {
  usePageAppearance,
  usePageAppearancesProvided,
} from '../../appearance/page-appearance-context'
import type { PdfMarkup } from '../../model/markup'
import type { PageSlot } from '../../view/page-layout'
import { useFontMetricsVersion } from '../../view/use-font-metrics-version'
import { markupsInDrawOrder } from '../geometry/hits'
import { MARKUP_HALO } from '../geometry/policy'
import { linkHotspotRing } from '../geometry/link-look'
import {
  BATCH_RANKS_PER_LEVEL,
  type BatchHalo,
  type BatchItem,
  buildPageBatches,
  collectBatchItem,
  haloBatches,
  type PageBatches,
  sameItems,
} from './batch-model'
import { OverflowMarkers, PageBatchMesh } from './batch-meshes'
import { displayBatchItems } from './display-items'
import { drawMarkupBatch, type MarkupBatchDrawer, markupBatchItem } from './markup-batch-drawing'
import { MarkupPictures } from './markup-pictures'
import { affineMatrixElements, pageToStackAffine } from './page-transform'

/** Halo colors, from the pane's copy of the scene theme (`selection`, `hover`). */
export interface MarkupHaloColors {
  hover: string
  selection: string
}

export interface MarkupLayerProps {
  /** The page as the stack places it. */
  slot: PageSlot
  /** The document's markups; those of other pages are ignored. */
  markups: readonly PdfMarkup[]
  /** Markup layers switched off (decision 11). */
  hiddenLayerIds?: ReadonlySet<string>
  hoveredId?: string | null
  /** A whole Linear string under a Tab candidate: every segment hovered (DS1). */
  hoveredStringIds?: readonly string[] | null
  selectedIds?: ReadonlySet<string>
  /** A markup whose text the inline editor shows instead (its glyphs are hidden). */
  editingTextId?: string | null
  colors: MarkupHaloColors
  /** Height of the layer in the stack scene (above the tiles and search hits). */
  z?: number
  /** First render order; the batches take `level × BATCH_RANKS_PER_LEVEL + rank` after it. */
  renderOrder?: number
  /** View › Show links (LK12): every link's outline, hidden ones included. */
  showLinks?: boolean
  /**
   * Writes each markup's primitives; default `drawMarkupBatch` (the PDF-2 drawing). Pass a new
   * function when what it reads besides the markup changes (its output is cached per drawer).
   */
  drawMarkup?: MarkupBatchDrawer
}

export const MARKUP_LAYER_Z = 5
export const MARKUP_LAYER_RENDER_ORDER = 10

/**
 * How a hovered markup shows (LK10): the halo (every markup but a link whose hover is not
 * `outline`), the link's Invert fill, or nothing (hover `none`).
 */
export function linkHoverHalo(link: PdfMarkup | undefined): 'halo' | 'invert' | 'none' {
  if (link?.kind !== 'link') return 'halo'
  return link.geometry.hover === 'outline' ? 'halo' : link.geometry.hover
}

/** The page's batches, rebuilt only when its items change (by identity and order). */
function usePageBatches(items: readonly BatchItem[]): PageBatches {
  const kept = useRef<{ items: readonly BatchItem[]; batches: PageBatches } | null>(null)
  if (!kept.current || !sameItems(kept.current.items, items))
    kept.current = { items, batches: buildPageBatches(items) }
  return kept.current.batches
}

export function MarkupLayer(props: MarkupLayerProps) {
  const { slot, markups, hiddenLayerIds, selectedIds, hoveredId, hoveredStringIds } = props
  // Dim and Dark: the page's own look, for its halos and through the display seam.
  const appearance = usePageAppearance(slot.pageId)
  const colors = usePageAppearancesProvided() ? PAGE_INTERACTION_COLORS[appearance] : props.colors
  const editingTextId = props.editingTextId ?? null
  const metricsVersion = useFontMetricsVersion()
  const z = props.z ?? MARKUP_LAYER_Z
  const base = props.renderOrder ?? MARKUP_LAYER_RENDER_ORDER
  const draw = props.drawMarkup ?? drawMarkupBatch
  const matrix = useMemo(
    () => new Matrix4().fromArray(affineMatrixElements(pageToStackAffine(slot), z)),
    [slot, z],
  )
  const drawn = useMemo(
    () => markupsInDrawOrder({ id: slot.pageId, markups, hiddenLayerIds }),
    [slot.pageId, markups, hiddenLayerIds],
  )
  // `metricsVersion`: a loaded family redraws text that waited for it.
  const items = useMemo(
    () =>
      drawn.map((markup) =>
        markupBatchItem(markup, draw, { withoutText: markup.id === editingTextId }),
      ),
    [drawn, draw, editingTextId, metricsVersion],
  )
  const shownItems = useMemo(() => displayBatchItems(items, appearance), [items, appearance])
  const page = usePageBatches(shownItems)
  // A link's hover and selection show as a thin opaque outline of its hotspot (its hover by its
  // `hover`, LK10).
  const links = useMemo(
    () =>
      new Map(
        drawn.flatMap((markup) => (markup.kind === 'link' ? [[markup.id, markup] as const] : [])),
      ),
    [drawn],
  )
  const showLinks = !!props.showLinks
  const halos = useMemo(() => {
    const wanted: BatchHalo[] = []
    const linkHalos: BatchHalo[] = []
    const want = (id: string, color: string, opacity: number) =>
      links.has(id)
        ? linkHalos.push({ itemId: id, color, opacity: 1 })
        : wanted.push({ itemId: id, color, opacity })
    for (const id of selectedIds ?? [])
      if (page.items.has(id)) want(id, colors.selection, MARKUP_HALO.selectionOpacity)
    const hovered =
      hoveredId && !selectedIds?.has(hoveredId) && page.items.has(hoveredId) ? hoveredId : null
    const hoverLook = hovered ? linkHoverHalo(links.get(hovered)) : null
    if (hovered && hoverLook === 'halo') want(hovered, colors.hover, MARKUP_HALO.hoverOpacity)
    for (const id of hoveredStringIds ?? [])
      if (id !== hovered && !selectedIds?.has(id) && page.items.has(id))
        want(id, colors.hover, MARKUP_HALO.hoverOpacity)
    // Show links (LK12): the links not already outlined, in the selection blue at half opacity.
    const shown: BatchHalo[] = []
    if (showLinks)
      for (const id of links.keys())
        if (page.items.has(id) && !selectedIds?.has(id) && id !== hovered)
          shown.push({ itemId: id, color: colors.selection, opacity: PDF_LINKS.showLinksOpacity })
    const thin = { extraPx: 0, minPx: PDF_LINKS.outlineWidthPx }
    return [
      ...(wanted.length
        ? haloBatches(page, wanted, { extraPx: MARKUP_HALO.widenPx, minPx: 1 })
        : []),
      ...(linkHalos.length
        ? haloBatches(page, linkHalos, thin).map((batch) => ({
            ...batch,
            key: `link-${batch.key}`,
          }))
        : []),
      ...(shown.length
        ? haloBatches(page, shown, thin).map((batch) => ({
            ...batch,
            key: `shown-link-${batch.key}`,
          }))
        : []),
    ]
  }, [
    page,
    selectedIds,
    hoveredId,
    hoveredStringIds,
    colors.selection,
    colors.hover,
    links,
    showLinks,
  ])
  // Hover Invert (LK10): the hovered link's hotspot filled in the hover color.
  const inverted = useMemo(() => {
    const link = hoveredId && !selectedIds?.has(hoveredId) ? links.get(hoveredId) : undefined
    if (!link || linkHoverHalo(link) !== 'invert') return []
    const ring = linkHotspotRing(link.geometry)
    const item = collectBatchItem(`invert:${link.id}`, (out) =>
      out.fill([ring], { color: colors.hover, opacity: PDF_LINKS.invertHoverOpacity }),
    )
    const { batches } = buildPageBatches([item])
    const top = page.levelCount * BATCH_RANKS_PER_LEVEL
    return batches.map((batch) => ({ ...batch, key: `invert-${batch.key}`, order: top }))
  }, [hoveredId, selectedIds, links, colors.hover, page])
  return (
    <group matrix={matrix} matrixAutoUpdate={false} name={`pdf-markups:${slot.pageId}`}>
      <MarkupPictures markups={drawn} orders={page.pictures} renderOrder={base} />
      {halos.map((batch) => (
        <PageBatchMesh key={batch.key} batch={batch} renderOrder={base + batch.order} />
      ))}
      {inverted.map((batch) => (
        <PageBatchMesh key={batch.key} batch={batch} renderOrder={base + batch.order} />
      ))}
      {page.batches.map((batch) => (
        <PageBatchMesh
          key={`${batch.level}|${batch.key}`}
          batch={batch}
          renderOrder={base + batch.order}
        />
      ))}
      {page.overflow.length > 0 && (
        <OverflowMarkers
          markers={page.overflow}
          renderOrder={base + page.levelCount * BATCH_RANKS_PER_LEVEL}
        />
      )}
    </group>
  )
}
