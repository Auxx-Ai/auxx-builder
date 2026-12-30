/**
 * Calibrate and Scale region (`P3-f`). WIRING for `P3-o`: Measure › Calibrate (`CA`) and Measure ›
 * Scale region (`SR`) start these tools through `withCalibrationRequests`; the request opens
 * `PdfCalibrateDialog` (`src/pdf/measure/ui`).
 */
export {
  beginCalibrate,
  CALIBRATE_APPLY_TO_FIELD,
  CALIBRATE_PAGES_FIELD,
  calibrateStatusRow,
  calibrationToolStyle,
  PDF_CALIBRATE_CHORD,
  PDF_CALIBRATE_TOOL,
  PDF_CALIBRATE_TOOL_ID,
  type PdfCalibrateToolState,
  reduceCalibrate,
  seedCalibrate,
} from './calibrate-tool'
export {
  type PdfCalibratePointsRequest,
  type PdfCalibrationRequest,
  type PdfCalibrationTool,
  type PdfCalibrationToolStep,
  type PdfScaleRegionRequest,
  withCalibrationRequests,
} from './requests'
export {
  beginScaleRegion,
  PDF_SCALE_REGION_CHORD,
  PDF_SCALE_REGION_TOOL,
  PDF_SCALE_REGION_TOOL_ID,
  type PdfScaleRegionToolState,
  reduceScaleRegion,
  regionOutlineOfDraft,
  SCALE_REGION_SHAPE_FIELD,
  type ScaleRegionShape,
  scaleRegionStatusRow,
} from './scale-region-tool'
