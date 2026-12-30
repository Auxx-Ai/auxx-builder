/**
 * Markup geometry (PDF-2 brief, P2-f): pure functions in page mm for drawing, picking, marquee,
 * bounds and export. No rendering and no design records.
 */
export {
  boxCorners,
  boxFromCorners,
  boxSideMidpoints,
  boxToPage,
  ellipsePieces,
  ellipseRing,
  pageToBox,
} from './box'
export {
  CLOUD_ARC_SWEEP_RAD,
  type CloudArc,
  type CubicPiece,
  cloudArcBeziers,
  cloudArcs,
  cloudRing,
  flattenCloudArc,
} from './cloud'
export { markupDashMm } from './dash'
export {
  type MarkupColorRole,
  type MarkupDrawing,
  type MarkupFillArea,
  type MarkupPath,
  type MarkupStrokePath,
  markupDrawing,
  markupRoleColor,
  markupRoleOpacity,
} from './drawing'
export {
  type MarkupCandidate,
  type MarkupHitKind,
  type MarkupPage,
  markupBounds,
  markupCrossesRect,
  markupHit,
  markupHitsAt,
  markupInsideRect,
  markupsInDrawOrder,
  markupsInMarquee,
  pathDistance,
  unionBounds,
} from './hits'
export {
  freehandStringPx,
  INK_MM_PER_PIXEL,
  inkDrawn,
  inkGeometry,
  inkGeometryWithSmoothing,
  mappedInkGeometry,
  simplifyStroke,
  smoothInk,
  smoothStroke,
} from './ink'
export {
  SIGNATURE_FALLBACK_COLOR,
  type SignatureArtDrawing,
  signatureArtDrawing,
  signatureDefaultSizeMm,
  vectorArtAspect,
} from './signature'
export { type LineEndShape, lineEndShape, lineEndSizeMm } from './line-ends'
export {
  boxSideFacing,
  boxSideMidpoint,
  boxSideNormal,
  branchOfLeader,
  firstLeaderLine,
  importedLeaderBranch,
  type LeaderLine,
  type LeaderRef,
  leaderAt,
  leaderBranchFor,
  leaderKnee,
  leaderLines,
  leaderPoints,
  leadersWithBox,
  mappedLeaders,
  nearestBoxSide,
  newLeaderBranch,
  withFrameBox,
  withLeaderBranchMoved,
  withLeaderTip,
  withoutLeaderTip,
} from './leaders'
export {
  NOTE_GLYPH_LINE,
  type NoteIconGlyphPart,
  type NoteIconPagePart,
  noteIconGlyph,
  noteIconGlyphOnPage,
  noteIconSvgParts,
} from './note-icons'
export { MARKUP_GEOMETRY, MARKUP_HALO, PDF_CALLOUT } from './policy'
export {
  boxRichTextLayout,
  boxRichTextPlacement,
  boxFittedToContent,
  boxFittedToText,
  type MarkupRichTextPlacement,
  type MarkupTextPlacement,
  noteIconRing,
  type PdfTextFrame,
  richTextBoxHeightMm,
  richTextToPage,
  textWrapWidthMm,
} from './text'
export {
  croppedImageGeometry,
  FULL_IMAGE_CROP,
  flippedImageGeometry,
  IMAGE_CROP,
  imageCornerUvs,
  imageCrop,
  imageEffectivePpi,
  imageIsStretched,
  imageKeptPixels,
  imagePartBox,
  imageRatio,
  isFullCrop,
  normalizedCrop,
  quarterTurnedBox,
  replacedImageGeometry,
  resizedImageGeometry,
  uncroppedImageBox,
  unstretchedImageGeometry,
} from './image'
