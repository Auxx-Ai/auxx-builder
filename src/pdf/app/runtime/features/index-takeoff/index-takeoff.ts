/**
 * The drawing index and takeoff on the PDF app runtime: the one "one review at a time" rule over
 * the review strips, and the page reads Pick region, the Edges overlay and Not an edge share
 * (`regionPageOf`, read with the set's edge rules of the latest render, `deps()`).
 * `facePageDataWith` is the loader Fill area and Detect rooms and walls read.
 *
 * Plain TypeScript, no React. The React side is `use-*.ts(x)` next to it.
 */
import type { PdfReadTarget } from '../../../../agent/document-reader-core'
import type { SetRegionEdges } from '../../../../../persistence/set-region-edges'
import type { RegionPage } from '../../../../drawing/regions'
import { ratioAt } from '../../../../drawing-index/passes'
import {
  type RegionEdgeInput,
  regionEdgeInputFor,
  regionEdgesBasis,
} from '../../../../drawing-index/region-edges'
import type { DrawingIndexService } from '../../../../drawing-index/service'
import type { DocumentIndex } from '../../../../drawing-index/index-view'
import { indexOfPage } from '../../../../drawing-index/view-index'
import type { DetectRoomsJobInput } from '../../../../jobs/detect-rooms'
import { pageDocumentOf } from '../../../../store/store-index'
import type { SheetStores } from '../../../use-sheet-stores'
import type { FeatureInstance } from '../../../../../runtime/feature'
import { definePdfAppFeature } from '../feature'
import { createRegionPageCache } from './index-takeoff-model'
import { closeOtherReviews, type ExclusiveReview, type ReviewHandle } from './review-rule'

/** What the feature reads of the latest render. */
export interface IndexTakeoffDeps {
  sheetStores: SheetStores
  indexService: DrawingIndexService | null
  /** The index's documents (`indexData.documents`). */
  indexDocuments: readonly DocumentIndex[]
  /** The set's edge rules (`indexData.set?.regionEdges`). */
  regionEdgeRules: SetRegionEdges | undefined
  /** The review strips under the one-review rule. */
  reviews: Readonly<Record<ExclusiveReview, ReviewHandle>>
}

export interface IndexTakeoffFeature extends FeatureInstance {
  /** One review strip at a time at the top of the pages: closes the others `opening` excludes. */
  showReview(opening: ExclusiveReview): void
  /**
   * A page's edge rules with its file's layer names (S8), as the readers take them; SG-6: keyed by
   * the page's own document (`pageDocument`, a project tab's sheet file), the layers read from the
   * page's file through the store's content (a project tab has no reader of its own).
   */
  edgeInputOf(
    target: PdfReadTarget,
    pageDocument: string,
    pageId: string,
    rules: SetRegionEdges | undefined,
  ): Promise<RegionEdgeInput>
  /** Pick region's read of a page (R6, R7), read again when its edge rules change. */
  regionPageOf(documentId: string, pageId: string): Promise<RegionPage | null>
}

export const indexTakeoffFeature = definePdfAppFeature<IndexTakeoffDeps, IndexTakeoffFeature>(
  'indexTakeoff',
  ({ deps }) => {
    // Each page read once for picking (its edges as the regions pass draws them).
    const regionPages = createRegionPageCache<RegionPage>()
    const edgeInputOf: IndexTakeoffFeature['edgeInputOf'] = async (
      target,
      pageDocument,
      pageId,
      rules,
    ) => {
      const layers = await target
        .contentOf(pageId)
        .then((content) => content.reader.layers())
        .catch(() => [])
      return regionEdgeInputFor(
        rules,
        pageDocument,
        pageId,
        Object.fromEntries(layers.map((layer) => [layer.id, layer.name])),
      )
    }
    const regionPageOf: IndexTakeoffFeature['regionPageOf'] = (documentId, pageId) => {
      const { regionEdgeRules: rules, sheetStores, indexDocuments } = deps()
      // Read again when the set's edge rules for the page change.
      const store = sheetStores.storeFor(documentId)
      const pageDocument = pageDocumentOf(store, pageId) ?? documentId
      const basis = regionEdgesBasis(regionEdgeInputFor(rules, pageDocument, pageId))
      // Bounded (latent bug 2): the reads of closed documents and of the page's old edge rules go.
      regionPages.prune(
        (document, page, kept) =>
          !!sheetStores.storeFor(document) &&
          (document !== documentId || page !== pageId || kept === basis),
      )
      return regionPages.get(documentId, pageId, basis, () => {
        const sheet =
          indexOfPage(indexDocuments, store, documentId, pageId)?.sheets?.find(
            (item) => item.pageId === pageId,
          ) ?? null
        return (async () => {
          const service = deps().indexService
          if (!service) return null
          const target = await service.target(documentId)
          if ('refusal' in target) return null
          const [{ drawingSource }, { regionPage }, { scaleOfText }] = await Promise.all([
            import('../../../../agent/drawing-source'),
            import('../../../../drawing/regions'),
            import('../../../../drawing/title-block'),
          ])
          const source = drawingSource(target)
          const [linework, runs, edges] = await Promise.all([
            source.linework(pageId, true),
            source.text(pageId),
            edgeInputOf(target, pageDocument, pageId, rules),
          ])
          const views = sheet?.views ?? []
          const scales = {
            views: views.map((view) => ({
              boxMm: view.boxMm,
              ratio: view.scale ? (scaleOfText(view.scale)?.ratio ?? null) : null,
            })),
            sheet: sheet?.scale ? (scaleOfText(sheet.scale)?.ratio ?? null) : null,
          }
          return regionPage({
            runs,
            linework,
            titleBlockMm: sheet?.titleBlockMm ?? null,
            views,
            ratioAt: (p) => ratioAt(scales, p),
            ...(edges.ignore ? { ignore: edges.ignore } : {}),
            ...(edges.annotationLayers ? { annotationLayers: edges.annotationLayers } : {}),
            ...(edges.layerNames ? { layerNames: edges.layerNames } : {}),
          })
        })()
      })
    }
    return {
      showReview: (opening) => closeOtherReviews(opening, deps().reviews),
      edgeInputOf,
      regionPageOf,
    }
  },
)

/** What `facePageDataWith` reads: one render's values, as the root's closure had them. */
export interface FacePageDataInput {
  indexService: DrawingIndexService | null
  sheetStores: SheetStores
  regionEdgeRules: SetRegionEdges | undefined
}

/**
 * A page's data as the face map and the rooms pass read it (Fill area, Detect rooms and walls):
 * the loader the agent's `detect_rooms` uses too (`loadRoomPage`: text, linework, the set's edge
 * rules, and the drawing index's stored views, title block, tables and gridlines; the document's
 * calibrations first). Null when the page cannot be read. Made per render from that render's
 * values, so a run keeps the edge rules it started with.
 */
export const facePageDataWith =
  ({ indexService, sheetStores, regionEdgeRules }: FacePageDataInput) =>
  async (documentId: string, pageId: string): Promise<DetectRoomsJobInput['page'] | null> => {
    const service = indexService
    if (!service) return null
    const target = await service.target(documentId)
    if ('refusal' in target) return null
    const { loadRoomPage } = await import('../../../../agent/room-page')
    // The index and edge rules of the page's own document (a project tab's sheet file).
    const indexDocument = sheetStores.storeFor(documentId)?.indexDocumentOf({ documentId, pageId })
    const page = await loadRoomPage(target, pageId, {
      rules: regionEdgeRules ?? null,
      ...(indexDocument && { indexDocument }),
    })
    return typeof page === 'string' ? null : page
  }
