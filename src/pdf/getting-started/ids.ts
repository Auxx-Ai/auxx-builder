/**
 * Ids of the PDF app's Getting started commands and tutorials: pure, so the action table
 * (`src/pdf/app/actions.ts`) reads them without the tutorial components.
 */
import type { TutorialId } from '../../shell/getting-started/catalog'

/** The PDF app's tutorials in Help › Tutorials order (G9). */
export const PDF_TUTORIALS = [
  { id: 'pdf.basics', title: 'PDF basics' },
  { id: 'pdf.measuring', title: 'Measuring' },
  { id: 'pdf.takeoff', title: 'Takeoff' },
  { id: 'pdf.sets-and-links', title: 'Projects and links' },
] as const satisfies readonly { id: TutorialId; title: string }[]

export type PdfTutorialId = (typeof PDF_TUTORIALS)[number]['id']

/** Help › Getting started: shows the list again and opens the status bar chip's popover. */
export const PDF_GETTING_STARTED_ACTION_ID = 'getting-started'
/** Help › Open sample: the sample plan set (G3, G8). */
export const PDF_OPEN_SAMPLE_ACTION_ID = 'open-sample'
/** The Help › Tutorials entry of a tutorial. */
export const pdfTutorialActionId = (id: PdfTutorialId) => `tutorial-${id}`
/** The labels of the Help › Tutorials entries carry this prefix; the submenu cuts it. */
export const PDF_TUTORIAL_PREFIX = 'Tutorial: '
/** The sample's name in the library. */
export const PDF_SAMPLE_NAME = 'Sample garage plans'
