/**
 * The arrow-key nudge and the arrow page steps in the PDF app runtime. At rest (no tool, modify
 * tool or painter), the arrows move the selected markups by a step from the zoom, in the direction
 * they point on screen; in a sketch session its selected points; in Edit form resting in Select the
 * selected field boxes (FA21). A run of presses on one selection is one undo step (the session's
 * own undo in a sketch): the run and its tags are this module's. With nothing selected and no tool,
 * the arrows go through the pages.
 */
import type { FeatureInstance } from '../../../../../runtime/feature'
import {
  type NudgeDirection,
  type NudgeRun,
  nextNudgeRun,
  nudgeStep,
} from '../../../../../shell/tools/selection-nudge'
import { PDF_PAGE_VIEW } from '../../../../../config/pdf-policy'
import { nudgeSelectedMarkups, pdfMmPerPixel, pdfNudgeDelta } from '../../../../edit/nudge'
import type { EditFormState } from '../../../../forms/authoring/edit-form-tool'
import type { PdfDocumentForm } from '../../../../forms/document-form'
import { pdfCommandRefusal } from '../../../../inspector'
import {
  pdfSketchNudgeKeys,
  pdfSketchNudgeValue,
  pdfSketchTakesNudge,
  type PdfSketchState,
  SKETCH_NUDGE_FIELD,
} from '../../../../measure/sketch'
import type { PdfDocument } from '../../../../model/document'
import type { PdfToolEvent } from '../../../../tools/common'
import type { PdfPageViewController } from '../../../../view'
import { pdfLiveCameras } from '../../../../workspace/camera-store'
import { isPagedMode } from '../../../../view/page-layout'
import type { PdfPresentation } from '../../../../workspace/contracts'
import { refuseOr, typed } from '../../../app-helpers'
import { formSessionRests } from '../../../form-session-wiring'
import type { SheetStores } from '../../../use-sheet-stores'
import { definePdfAppFeature } from '../feature'

/** What the nudge reads from the root's render. */
export interface NudgeDeps {
  activePresentation: PdfPresentation | null
  activeId: string | null
  session: unknown
  activeDocument: PdfDocument | null
  /** Edit form runs (declared below the hook: a getter). */
  formRuns: boolean
  formState: EditFormState | null
  formSessionForm: () => PdfDocumentForm | null
  formWiring: { nudge(delta: { x: number; y: number }): void }
  sketchRuns: boolean
  toolSketch: unknown
  toolHost: { readonly toolId: string | null; send(event: PdfToolEvent): void }
  modifyState: { readonly session: unknown }
  painter: { readonly active: boolean }
  selected: { readonly ids: readonly string[] }
  activeView: () => PdfDocument | null
  sheetStores: Pick<SheetStores, 'run'>
  activeController: () => Pick<PdfPageViewController, 'scrollBy' | 'stepPage'> | undefined
  /** The time of a press (`performance.now`). */
  now?: () => number
}

export interface NudgeApi extends FeatureInstance {
  /** Moves the selection by an arrow press; false: the key is left to its other uses. */
  nudgeSelection: (direction: NudgeDirection, large: boolean) => boolean
  /** Steps or scrolls the pages by an arrow press; false: no page view. */
  arrowPage: (direction: NudgeDirection, large: boolean) => boolean
}

export const nudgeFeature = definePdfAppFeature<NudgeDeps, NudgeApi>(
  'selection-editing.nudge',
  ({ deps }) => {
    let nudgeRun: NudgeRun | null = null
    let nudgeTags = 0
    const newNudgeTag = () => `pdf-nudge-${++nudgeTags}`
    const now = () => (deps().now ?? (() => performance.now()))()

    const nudgeSelection = (direction: NudgeDirection, large: boolean): boolean => {
      const {
        activePresentation,
        activeId,
        session,
        activeDocument,
        sketchRuns,
        toolSketch,
        toolHost,
        modifyState,
        painter,
        selected,
        activeView,
        sheetStores,
      } = deps()
      if (!activePresentation || !activeId || !session) return false
      const camera = pdfLiveCameras.get(activePresentation.id) ?? activePresentation.camera
      const step = nudgeStep(pdfMmPerPixel(camera.zoom), large)
      // Edit form resting in Select: the selected field boxes (FA21).
      if (deps().formRuns) {
        const { formState, formSessionForm, formWiring } = deps()
        if (!formSessionRests(formState) || !formState?.selection.length || !(step > 0))
          return false
        const form = formSessionForm()
        const pageId = form?.widgetById(formState.selection[0])?.widget.pageId
        const page = activeDocument?.pages.find((candidate) => candidate.id === pageId)
        formWiring.nudge(
          pdfNudgeDelta(direction, step, (page?.rotation ?? 0) + activePresentation.rotation),
        )
        return true
      }
      if (sketchRuns) {
        const sketch =
          typeof toolSketch === 'object' && toolSketch !== null && 'machine' in toolSketch
            ? (toolSketch as PdfSketchState)
            : null
        if (!sketch || !sketch.pageId || !pdfSketchTakesNudge(sketch) || !(step > 0)) return false
        const page = activeDocument?.pages.find((candidate) => candidate.id === sketch.pageId)
        const delta = pdfNudgeDelta(
          direction,
          step,
          (page?.rotation ?? 0) + activePresentation.rotation,
        )
        const run = nextNudgeRun(nudgeRun, pdfSketchNudgeKeys(sketch), now(), newNudgeTag)
        nudgeRun = run
        toolHost.send(typed(SKETCH_NUDGE_FIELD, pdfSketchNudgeValue(delta, run.tag)))
        return true
      }
      if (toolHost.toolId || modifyState.session || painter.active) return false
      if (!selected.ids.length) return arrowPage(direction, large)
      const document = activeView()
      if (!document) return false
      const documentId = activeId
      const result = nudgeSelectedMarkups({
        document,
        ids: selected.ids,
        direction,
        large,
        zoom: camera.zoom,
        viewRotation: activePresentation.rotation,
        previous: nudgeRun,
        now: now(),
        newTag: newNudgeTag,
        run: (mutate, options) => pdfCommandRefusal(sheetStores.run(documentId, mutate, options)),
      })
      nudgeRun = result.run
      refuseOr(result.refusal)
      return true
    }

    // Screen up is +y: → and ↓ go forward. ← and → step a page (a spread side by side), ↑ and ↓
    // too in the paged modes and scroll in the continuous ones (⇧: further). A step shows the page
    // reached for a moment.
    const arrowPage = (direction: NudgeDirection, large: boolean): boolean => {
      const { activeController, activePresentation } = deps()
      const controller = activeController()
      if (!controller || !activePresentation) return false
      const forward = direction.x > 0 || direction.y < 0
      if (direction.y !== 0 && !isPagedMode(activePresentation.pageMode)) {
        const share = large ? PDF_PAGE_VIEW.arrowScrollLargeShare : PDF_PAGE_VIEW.arrowScrollShare
        controller.scrollBy(forward ? share : -share)
      } else controller.stepPage(forward ? 1 : -1, { flash: true })
      return true
    }

    return { nudgeSelection, arrowPage }
  },
)
