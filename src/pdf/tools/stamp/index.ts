/**
 * Stamps: the Stamp tool (standard stamps and custom stamps from files or snapshots), the picture
 * placement it shares with the Image tool, and custom stamp files.
 */
export {
  beginPicturePlacement,
  cascadedBoxes,
  clickedBox,
  draggedBox,
  fittedSize,
  PICTURE_PLACEMENT,
  type PicturePlacementState,
  type PictureSizeMm,
  previewBox,
  reducePicturePlacement,
} from './placement'
export {
  NOT_A_STAMP_MESSAGE,
  pdfFirstPageSizeMm,
  stampNameOf,
  storeStampFile,
} from './stamp-files'
export {
  beginStampTool,
  PDF_STAMP_CHORD,
  PDF_STAMP_TOOL,
  pdfStampTool,
  STAMP_STANDARD_FIELD,
  STANDARD_STAMP_OPTIONS,
  type StampToolSource,
  type StampToolState,
  stampDraft,
} from './stamp-tool'
