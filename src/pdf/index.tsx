/**
 * The PDF app's entry (PDF-1 brief, P1-h): the lazily loaded module the router mounts on
 * `/pdf/$id` and `/pdf/new` (P1-j; the routes are in `src/app/app-routes.tsx`). The design app never
 * imports anything else of `src/pdf` (`design-app-not-pdf`). `PdfApp` here comes with the left
 * panel's sections (P1-k) unless the caller passes its own `renderLeftPanel`.
 */
// The apps' own icons, which the shell does not hold.
import '../ui/colour-icons/app-icons'
import { PdfApp as PdfAppFrame, type PdfAppProps } from './app/pdf-app'
import { renderPdfLeftPanel } from './panel'
import { registerPdfTelemetryContext } from './app/telemetry-context'

// What the PDF app's interactions happened in, once its chunk has loaded.
registerPdfTelemetryContext()

export type { PdfAppProps } from './app/pdf-app'
export type { PdfLeftPanelProps, RenderLeftPanel } from './app/ports'
export { renderPdfLeftPanel } from './panel'
/**
 * The PDF document reader, for the desktop document host (desktop app plan, D5): the router hands
 * it over (`setPdfReader`) so a PDF document read from an `.auxx` file is checked, and a file from
 * a newer app refused, before it is stored.
 */
export { readPdfDocument } from './model/serialization'
/**
 * The PDF document's `.pdf` writer, for the desktop document host: the router lends it
 * (`setPdfFileWriter`) so a PDF document linked to a `.pdf` is written into it.
 */
export { writePdfFileBytes } from './export'
/**
 * A `.pdf` copied into the library with no PDF on screen, for the desktop document host's agent
 * import (improvement plan IM-7): the router lends it (`setPdfImporter`).
 */
export { importPdfIntoLibrary } from './session/library-import'
/**
 * Intake of received PDFs into a project's sheets: the router lends it (`lendProjectIntake`) to the
 * project's drop and Import PDFs….
 */
export { createProjectIntakeRunner } from './intake/runner'

export function PdfApp({ renderLeftPanel = renderPdfLeftPanel, ...props }: PdfAppProps) {
  return <PdfAppFrame {...props} renderLeftPanel={renderLeftPanel} />
}

export default PdfApp
export { createProjectMode } from './project/mode-ui'
/** The PDF app's actions, for the Keyboard page's rows. */
export { PDF_ACTION_DEFINITIONS } from './app/actions'

export { readTemplateDocument } from './template/model'
