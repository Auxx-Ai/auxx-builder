/**
 * The PDF app's module side effects, evaluated where `pdf-app.tsx` used to run them: its Getting
 * started registration and the render count probe. `pdf-app.tsx` imports this after its other
 * imports, so the order of module evaluation is unchanged.
 */
import { registerPerfProbe } from '../../../integrations/pdf/perf-probes'
import { registerPdfGettingStartedOnce } from '../../getting-started/register'

// Getting started and the tutorials of the PDF app.
registerPdfGettingStartedOnce()

/**
 * The render count guard: renders of `PdfApp`, counted in `window.__auxxRenderCounts` (`{ PdfApp: n
 * }`). Always in development; in a production build when a page creates the object before the app
 * loads (the pan-zoom benchmark does), so a new state that renders the app per wheel step or
 * pointer move shows up as a count.
 */
type RenderCounts = { __auxxRenderCounts?: Record<string, number> }
if (import.meta.env.DEV) (globalThis as RenderCounts).__auxxRenderCounts ??= {}
let appRenders = 0
registerPerfProbe('pdfAppRenders', () => appRenders)
export function countPdfAppRender() {
  appRenders++
  const counts = (globalThis as RenderCounts).__auxxRenderCounts
  if (counts) counts.PdfApp = (counts.PdfApp ?? 0) + 1
}
