/** Markup drawing (PDF-2 brief, P2-f; batched in PDF-3, P3-a): the page layer and its parts. */
export {
  BATCH_RANK,
  BATCH_RANKS_PER_LEVEL,
  type BatchBlend,
  type BatchHalo,
  type BatchItem,
  type BatchItemWriter,
  type BatchOutlinePath,
  type BatchPaint,
  type BatchPen,
  type BatchTextPlacement,
  buildPageBatches,
  collectBatchItem,
  haloBatches,
  MARKUP_BATCH,
  type PageBatch,
  PageBatchCache,
  type PageBatches,
} from './batch-model'
export { PageBatchMesh } from './batch-meshes'
export { dashSegments } from './dash-segments'
export {
  drawMarkupBatch,
  type MarkupBatchDrawer,
  markupBatchItem,
} from './markup-batch-drawing'
export {
  createMeasurementDrawer,
  drawMeasurementBatch,
  MEASURE_DRAWING,
  type MeasurementLook,
  measurementDrawer,
  measurementLook,
} from './measurements'
export {
  MARKUP_LAYER_RENDER_ORDER,
  MARKUP_LAYER_Z,
  MarkupLayer,
  type MarkupHaloColors,
  type MarkupLayerProps,
} from './markup-layer'
export {
  MarkupPictures,
  type MarkupPicturesProps,
  markupPicture,
  PICTURES,
  type PdfMarkupPictureSource,
  PdfMarkupPicturesProvider,
  pictureTexture,
} from './markup-pictures'
export {
  MarkupFill,
  type MarkupFillProps,
  MarkupLine,
  type MarkupLineProps,
} from './markup-primitives'
export { affineMatrixElements, pageToStackAffine } from './page-transform'
