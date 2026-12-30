/**
 * Files the operating system asks the app to open (desktop app plan, D5, "Open"): a double-click
 * in Finder or Explorer (the file associations), Open With, a drop on the Dock icon, or a second
 * launch with a file. macOS sends `open-file` events (also before the window exists); Windows and
 * Linux pass the paths as arguments, to the first launch and through `second-instance`. Requests
 * that arrive before the renderer listens are queued.
 */
import { PDF_ONLY } from './app-edition.ts'
import { extname, isAbsolute, resolve } from 'node:path'

/** The app's own documents and PDFs (a PDF opens as a new PDF document). */
export const DOCUMENT_EXTENSIONS: readonly string[] = ['.auxx', '.pdf']

/**
 * The extensions the system may hand the app: its documents and PDFs; Revit projects and families,
 * which the renderer sends to the Revit route, which asks (a project: Import as a new design; a
 * family: Open as family; each or Save for older Revit…); and AutoCAD drawings, which it sends to
 * the DWG route, which asks what to do with the drawing.
 */
export const OPENABLE_EXTENSIONS: readonly string[] = PDF_ONLY
  ? DOCUMENT_EXTENSIONS
  : [...DOCUMENT_EXTENSIONS, '.rvt', '.rte', '.rfa', '.dwg']

export const isOpenablePath = (path: string): boolean =>
  OPENABLE_EXTENSIONS.includes(extname(path).toLowerCase())

/** Whether `path` is one of the app's documents or a PDF (not a file it only imports). */
export const isDocumentPath = (path: string): boolean =>
  DOCUMENT_EXTENSIONS.includes(extname(path).toLowerCase())

/**
 * The file paths in a command line: arguments that are not switches and name an openable file,
 * made absolute against `cwd` (a second instance's working folder). The executable and, in a dev
 * run, the app folder are not files to open.
 */
export function filePathsFromArgv(argv: readonly string[], cwd: string): string[] {
  return argv
    .slice(1)
    .filter((argument) => !argument.startsWith('-') && isOpenablePath(argument))
    .map((argument) => (isAbsolute(argument) ? argument : resolve(cwd, argument)))
}

/** Holds open requests until a listener is attached, then delivers them as they come. */
export class OpenRequestQueue {
  private pending: string[] = []
  private listener: ((paths: string[]) => void) | null = null

  push(paths: readonly string[]): void {
    if (!paths.length) return
    if (this.listener) this.listener([...paths])
    else this.pending.push(...paths)
  }
  /** Attaches the listener and hands it what waited; null detaches (a reload of the renderer). */
  listen(listener: ((paths: string[]) => void) | null): void {
    this.listener = listener
    if (listener && this.pending.length) {
      const paths = this.pending
      this.pending = []
      listener(paths)
    }
  }
}
