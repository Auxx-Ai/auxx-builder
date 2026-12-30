/**
 * Snapshot (Bluebeam's Snapshot): a region of a page cut into a one-page PDF at its paper size,
 * written with pdf-lib as the page's content embedded and clipped to the region (vector, as
 * Bluebeam's snapshot appearance), then stored and copied to the markup clipboard as a snapshot
 * stamp (`source.kind: 'snapshot'`) the size of the region; Paste places it (no longer placed over
 * the region at once).
 *
 * A polygon region is cut as its extent, clipped to its outline: the stamp is that extent's box and
 * shows nothing outside the outline.
 *
 * The region is in page mm of the unrotated page (`PdfPage` coordinates), so the cut ignores the
 * page's `/Rotate` and the stamp lies exactly over the region. What the cut holds is the content
 * of the page it is given: the app gives the page with its shown markups flattened into it
 * (`snapshotStampDraft`'s `pageBytes`), so they are part of the snapshot; annotations of the file
 * are not. A page without content (a blank page) gives an empty snapshot.
 */
import { PDFDocument } from 'pdf-lib'
import type { Point2 } from '../../../geometry/vec2'
import { MM_PER_POINT } from '../../../units/paper'
import { DEFAULT_PICTURE_COLORS, type PdfPictureColors } from '../../color-processing/colors'
import type { PdfDocument } from '../../model/document'
import type { PdfMarkupBox } from '../../model/markup'
import type { PdfStampGeometry } from '../../model/stamp'
import type { PdfMarkupDraft, PdfMarkupStyleDefaults } from '../common'
import type { PdfMarkupAssetPort } from '../image/image-file'
import { stampDraft } from '../stamp/stamp-tool'
import { beginRegionCut, endRegionCut, type RegionCut, type RegionCutTarget } from './region-cut'

/** A snapshot region: an axis-aligned rectangle in page mm. */
export interface PdfSnapshotRegion {
  pageId: string
  /** Lower-left corner, page mm. */
  x: number
  y: number
  widthMm: number
  heightMm: number
  /**
   * A polygon region's outline, page mm: the cut shows only what lies inside it, the rest of the
   * box empty; absent: the whole rectangle.
   */
  outline?: Point2[]
}

export const SNAPSHOT_MESSAGES = Object.freeze({
  unreadable: 'This PDF could not be read to take a snapshot.',
  encrypted: 'A snapshot cannot be taken of an encrypted PDF.',
  page: 'The snapshot’s page is not in this PDF.',
  empty: 'Drag a region with an area.',
})

/**
 * The region of page `sourceIndex` of `source` as a one-page PDF of the region's size. The page's
 * crop box gives the origin of page mm (as pdf.js's page view does).
 */
export async function cutSnapshotPdf(
  source: Uint8Array,
  sourceIndex: number,
  region: Pick<PdfSnapshotRegion, 'x' | 'y' | 'widthMm' | 'heightMm' | 'outline'>,
): Promise<Uint8Array> {
  if (!(region.widthMm > 0) || !(region.heightMm > 0)) throw new Error(SNAPSHOT_MESSAGES.empty)
  let pdf: PDFDocument
  try {
    pdf = await PDFDocument.load(source, { updateMetadata: false })
  } catch (error) {
    throw new Error(
      error instanceof Error && /encrypt/i.test(error.message)
        ? SNAPSHOT_MESSAGES.encrypted
        : SNAPSHOT_MESSAGES.unreadable,
    )
  }
  if (sourceIndex < 0 || sourceIndex >= pdf.getPageCount()) throw new Error(SNAPSHOT_MESSAGES.page)
  const page = pdf.getPage(sourceIndex)
  const crop = page.getCropBox()
  const left = crop.x + region.x / MM_PER_POINT
  const bottom = crop.y + region.y / MM_PER_POINT
  const width = region.widthMm / MM_PER_POINT
  const height = region.heightMm / MM_PER_POINT
  const out = await PDFDocument.create({ updateMetadata: false })
  const snapshot = out.addPage([width, height])
  // A blank page has no `/Contents`, which pdf-lib refuses to embed: its snapshot is empty, with
  // an empty content stream so that it can be embedded in turn (export).
  if (page.node.Contents()) {
    const embedded = await out.embedPage(page, {
      left,
      bottom,
      right: left + width,
      top: bottom + height,
    })
    // A polygon region clips the content to its outline, in the snapshot page's points (the
    // shared region cut, `./region-cut.ts`).
    const outline = region.outline?.length ? region.outline : null
    const cut: RegionCut | null = outline
      ? { loops: [{ kind: 'polyline', points: outline }], fillRule: 'nonzero' }
      : null
    const target: RegionCutTarget = {
      toTarget: (p) => ({ x: (p.x - region.x) / MM_PER_POINT, y: (p.y - region.y) / MM_PER_POINT }),
      unitsPerMm: 1 / MM_PER_POINT,
    }
    if (cut) snapshot.pushOperators(...beginRegionCut(cut, target))
    snapshot.drawPage(embedded, { x: 0, y: 0, width, height })
    if (cut) snapshot.pushOperators(...endRegionCut(cut, target))
  } else snapshot.pushOperators()
  return out.save()
}

/** The stamp box of a region (its center and size, not turned). */
export const regionBox = (region: PdfSnapshotRegion): PdfMarkupBox => ({
  center: { x: region.x + region.widthMm / 2, y: region.y + region.heightMm / 2 },
  widthMm: region.widthMm,
  heightMm: region.heightMm,
  rotationDeg: 0,
})

/**
 * A polygon region's outline in fractions of its box: 0 to 1 from the box's lower-left corner,
 * clamped to the box as the cut is to the page; null for a rectangle region.
 */
export function regionOutlineFractions(region: PdfSnapshotRegion): Point2[] | null {
  if (!region.outline || region.outline.length < 3) return null
  const fraction = (value: number) => Math.min(Math.max(value, 0), 1)
  return region.outline.map((point) => ({
    x: fraction((point.x - region.x) / region.widthMm),
    y: fraction((point.y - region.y) / region.heightMm),
  }))
}

/**
 * Takes a snapshot of `region` of `document`: cuts it from `sourceBytes` (the document's source
 * file), stores it through `port` and returns the snapshot stamp's draft over the region, for
 * `commitMarkupDrafts`. `pageBytes`: a one-page PDF of the region's page to cut from instead (the
 * page with its markups flattened). A polygon region's outline is saved on the stamp (schema 51);
 * `markupTypeId`: the stamp Type the Snapshot tool's bar names, whose style `styles` already reads.
 * `colors`: the snapshot's color mode, the Type's when it sets one; absent: the default, white
 * transparent (Q8). Rejects with one of `SNAPSHOT_MESSAGES` when it cannot.
 */
export async function snapshotStampDraft(input: {
  document: Pick<PdfDocument, 'pages'>
  sourceBytes: Uint8Array
  pageBytes?: Uint8Array
  region: PdfSnapshotRegion
  port: PdfMarkupAssetPort
  styles: PdfMarkupStyleDefaults
  markupTypeId?: string | null
  colors?: PdfPictureColors
}): Promise<PdfMarkupDraft> {
  const page = input.document.pages.find((each) => each.id === input.region.pageId)
  if (!page) throw new Error(SNAPSHOT_MESSAGES.page)
  const bytes = input.pageBytes
    ? await cutSnapshotPdf(input.pageBytes, 0, input.region)
    : await cutSnapshotPdf(input.sourceBytes, page.sourceIndex, input.region)
  const { id } = await input.port.putAsset(bytes, 'application/pdf')
  const draft = stampDraft(
    {
      source: { kind: 'snapshot', assetId: id, mediaType: 'application/pdf' },
      style: input.styles.read('stamp'),
    },
    page.id,
    regionBox(input.region),
  )
  const outline = regionOutlineFractions(input.region)
  const colors = structuredClone(input.colors ?? DEFAULT_PICTURE_COLORS)
  return {
    ...draft,
    geometry: { ...(draft.geometry as PdfStampGeometry), ...(outline ? { outline } : {}), colors },
    ...(input.markupTypeId ? { markupTypeId: input.markupTypeId } : {}),
  } as PdfMarkupDraft
}
