/**
 * Which app this build is. Auxx PDF as its own app is built with `VITE_AUXX_APP=pdf`
 * (`vite.pdf.config.ts`): it has PDFs, detail boards and projects, and no designs, estimates or
 * cloud, so shared screens leave their entries out. Every other build, and Node, is the full app.
 */
function builtApp(): unknown {
  // Typed loosely: the server build (no Vite client types) compiles this file too.
  return (import.meta as { env?: Record<string, unknown> }).env?.VITE_AUXX_APP
}

/** The build is Auxx PDF alone. */
export const PDF_ONLY: boolean = builtApp() === 'pdf'

/** The app's name as its windows, dialogs and messages say it. */
export const APP_NAME: string = PDF_ONLY ? 'Auxx PDF' : 'Auxx Builder'

/** Part of a longer text about designs, estimates or the cloud: left out of Auxx PDF alone. */
export const fullAppText = (text: string): string => (PDF_ONLY ? '' : text)

/** A takeoff guide of the library, which a project's changes lie on; Auxx PDF alone has no workspaces. */
export const LIBRARY_GUIDE: string = PDF_ONLY ? 'library guide' : 'workspace guide'

/** `LIBRARY_GUIDE` as a label begins. */
export const LIBRARY_GUIDE_LABEL: string = PDF_ONLY ? 'Library guide' : 'Workspace guide'
