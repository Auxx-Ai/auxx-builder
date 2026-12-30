/**
 * The ids of the PDF markup tools a detail board runs, in the strip's order: the PDF app's action
 * and tool ids. Kept apart from `board-pdf-tools.ts` (the rows and the hosted tools) with no
 * imports, so the app's key routes (`src/pdf/app/board-actions.ts`) read it without loading the
 * tools.
 */
export const BOARD_PDF_TOOL_IDS = [
  'pdf-text-box',
  'pdf-callout',
  'pdf-note',
  'pdf-cloud',
  'pdf-rectangle',
  'pdf-ellipse',
  'pdf-line',
  'pdf-arrow',
  'pdf-polyline',
  'pdf-polygon',
  'pdf-pen',
] as const

export type BoardPdfToolId = (typeof BOARD_PDF_TOOL_IDS)[number]

export const isBoardPdfToolId = (id: string): id is BoardPdfToolId =>
  (BOARD_PDF_TOOL_IDS as readonly string[]).includes(id)
