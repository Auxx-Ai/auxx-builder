/**
 * The takeoff builder: a `TakeoffPackage` of any takeoff source (OST first) into PDF documents with
 * conditions, calibrated pages and markups, a template of the shared setup, and the reconciliation
 * against the source's stated totals. No user interface; the dialog, menus, file drop, job and
 * agent tool build on these:
 *
 * 1. `planTakeoffImport(pkg, matches, options)`: pure, no bytes.
 * 2. `assembleTakeoffImport(plan, sourceBytes)`: the PDF files, finished and validated documents.
 * 3. `reconcileTakeoffImport(pkg, assembly)`: OST's totals against ours (OI6).
 *
 * `planTakeoffTemplate(pkg)` makes the template of a package without takeoff (a template database).
 */
export {
  assembleTakeoffImport,
  type TakeoffAssembledDocument,
  TakeoffAssemblyError,
  type TakeoffAssembly,
  takeoffTemplateErrors,
} from './assemble'
export {
  OST_ANNOTATIONS_LAYER_NAME,
  type TakeoffConditionNote,
  type TakeoffConditionPrices,
  type TakeoffSetup,
  type TakeoffSetupIds,
  takeoffSetup,
} from './conditions'
export {
  PENDING_ASSET_ID,
  planTakeoffImport,
  planTakeoffTemplate,
  type TakeoffDroppedItem,
  type TakeoffImportIds,
  type TakeoffImportOptions,
  type TakeoffImportPlan,
  type TakeoffImportReport,
  type TakeoffMatches,
  type TakeoffPageMatch,
  type TakeoffPageSource,
  type TakeoffPlannedDocument,
  UNMATCHED_DOCUMENT_KEY,
} from './plan'
export {
  reconcileTakeoffImport,
  TAKEOFF_RECONCILE_TOLERANCE,
  type TakeoffBuilt,
  type TakeoffReconcileRow,
  type TakeoffReconcileStatus,
  type TakeoffReconciliation,
} from './reconcile'
export {
  calibrationRatio,
  TAKEOFF_ASPECT_TOLERANCE,
  type TakeoffPageGeometry,
  type TakeoffPageTransform,
  takeoffPageTransform,
} from './transform'
export {
  fileStem,
  matchDrawingGroup,
  numberedImage,
  preMatchTakeoffPages,
  sheetNumbers,
  TAKEOFF_MATCH_REASON_LABELS,
  type TakeoffDrawingGroup,
  takeoffDrawingGroups,
  type TakeoffMatchFile,
  type TakeoffMatchPage,
  type TakeoffMatchReason,
  takeoffMatchesOf,
  takeoffPageContent,
  type TakeoffPageChoice,
  type TakeoffPageChoices,
} from './match'
export {
  buildTakeoffImport,
  reconciliationCsv,
  saveTakeoffImport,
  sortReconcileRows,
  type TakeoffImportBuild,
  type TakeoffImportSaved,
  type TakeoffImportSaver,
} from './save'
