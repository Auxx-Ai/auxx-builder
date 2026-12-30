/**
 * FieldPanel props shared per surface. Panels with the same `resizeId` keep one label column
 * width: dragging the divider of any of them resizes all, and the width persists in localStorage.
 * The dialogs are wider than the inspector, so their label columns start wider.
 */

/** Every inspector panel (the inspector opens 320px wide). */
export const inspectorFieldPanel = {
  orientation: 'horizontal',
  defaultLabelWidth: 154,
  markSlot: 'always',
  resizeId: 'inspector',
} as const

/** The Types dialog and its edit and delete pages (42rem wide). */
export const typeDialogFieldPanel = {
  orientation: 'horizontal',
  defaultLabelWidth: 200,
  resizeId: 'type-dialog',
} as const

/** The Materials dialog (36rem wide). */
export const materialsDialogFieldPanel = {
  orientation: 'horizontal',
  defaultLabelWidth: 168,
  resizeId: 'materials-dialog',
} as const

/**
 * Every page of the one settings dialog (the project's, the design's, the PDF's and the estimate's
 * pages): one shared label column. `grow-0`: a page is a full-height flex column, and a panel takes
 * only the height of its rows.
 */
export const settingsDialogFieldPanel = {
  orientation: 'horizontal',
  defaultLabelWidth: 140,
  resizeId: 'settings-dialog',
  className: 'grow-0',
} as const

/**
 * Every Estimator dialog (estimate and cost book): one label column for all of them, in place of
 * the 110, 120 and 140 passed inline (the estimate's pages of the one settings dialog use
 * `settingsDialogFieldPanel`, as every page there does). The Estimator's inspector uses
 * `inspectorFieldPanel`, as Builder's and PDF's do.
 */
export const estimatorDialogFieldPanel = {
  orientation: 'horizontal',
  defaultLabelWidth: 140,
  resizeId: 'estimator-dialog',
} as const
