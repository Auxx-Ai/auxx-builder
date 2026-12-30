/** The Calibrate and Scales dialogs (`P3-f`); `P3-o` mounts them from the Measure menu. */
export { PdfCalibrateDialog, type PdfCalibrateDialogProps } from './calibrate-dialog'
export {
  type CalibrateDialogSetup,
  type CalibrateDialogTarget,
  type CalibrateDialogValues,
  type CalibrateMethod,
  calibrateDialogMutation,
  calibrateDialogSetup,
  changeUnitsMutation,
  formatWithUnits,
  type PdfCalibrateDialogRequest,
  scalesTableRows,
  type ScalesTableRow,
} from './calibrate-model'
export { PdfScalesDialog, type PdfScalesDialogProps } from './scales-dialog'
export {
  copySourceOptions,
  PdfCopyScaleDialog,
  type PdfCopyScaleDialogProps,
  type PdfCopyScaleRequest,
} from './copy-scale-dialog'
export {
  openDetectScales,
  PdfDetectScalesDialog,
  type PdfDetectScalesDialogProps,
  type PdfDetectScalesRequest,
  useDetectScalesOpener,
} from './detect-scales-dialog'
