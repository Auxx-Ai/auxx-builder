/**
 * Registers the PDF app's Getting started catalog and tutorials once, when the PDF app's module
 * loads. The tutorial dialogs load on demand.
 */
import { lazy } from 'react'
import { registerTutorials, type TutorialDefinition } from '../../shell/getting-started/tutorials'
import { registerPdfGettingStarted } from './catalog'
import { PDF_TUTORIALS, type PdfTutorialId } from './ids'

const dialogs = () => import('./tutorial-dialogs')

const COMPONENTS: Record<PdfTutorialId, TutorialDefinition['component']> = {
  'pdf.basics': lazy(() => dialogs().then((m) => ({ default: m.PdfBasicsTutorial }))),
  'pdf.measuring': lazy(() => dialogs().then((m) => ({ default: m.PdfMeasuringTutorial }))),
  'pdf.takeoff': lazy(() => dialogs().then((m) => ({ default: m.PdfTakeoffTutorial }))),
  'pdf.sets-and-links': lazy(() => dialogs().then((m) => ({ default: m.PdfSetsAndLinksTutorial }))),
}

let registered = false

/** Registers the catalog and the tutorials of the PDF app (once per page). */
export function registerPdfGettingStartedOnce(): void {
  if (registered) return
  registered = true
  registerPdfGettingStarted()
  registerTutorials(
    PDF_TUTORIALS.map(({ id, title }) => ({ id, app: 'pdf', title, component: COMPONENTS[id] })),
  )
}
