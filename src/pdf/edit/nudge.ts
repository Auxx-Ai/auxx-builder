/**
 * The arrow-key nudge of selected markups (owner decisions Q11 to Q13 of October 13), with the
 * builder's rule (`src/shell/tools/selection-nudge`): one step is `NUDGE.stepPx` screen pixels at
 * the current zoom rounded to 1, 2 or 5 × 10ⁿ page (paper) mm, Shift `NUDGE.largeFactor` times
 * that; presses less than `NUDGE.runGapMs` apart on the same selection are one undo step
 * (`CommitOptions.mergeTag`).
 *
 * An arrow moves the markups the way it points on screen, whatever the page's rotation and the
 * view's (Q12): the screen direction is turned into page mm through the page's rotation plus the
 * view rotation, as the page is laid out (`stackPages`). A selection across several pages moves
 * each markup on its own page (Q13), every page by its own delta; a locked markup refuses the
 * whole press. The move is `transformMarkupsMutation` with a translation, the move path of `MV` and
 * of a drag, so grouped markups, zones, callout leaders and measurement labels move as they do.
 *
 * Pure: the app (`pdf-app.tsx`) reads the keys, the zoom and the view rotation.
 */
import { type Transform2D, translation } from '../../editor/actions/transform'
import type { Point2 } from '../../geometry/vec2'
import { normalizeRotation, shownMmToPageMm } from '../../integrations/pdf'
import type { CommitOptions, HistoryMutation } from '../../shell/history/document-history'
import { type NudgeRun, nextNudgeRun, nudgeStep } from '../../shell/tools/selection-nudge'
import {
  LOCKED_MARKUP_MESSAGE,
  type MarkupCommandOptions,
  transformMarkupsMutation,
} from '../commands/markups'
import type { PdfDocument } from '../model/document'
import { cssPxPerMm } from '../view/page-layout'
import { selectedMarkups } from './modify-target'

/** Page (paper) mm per CSS pixel at `zoom` (1 = actual size): what `nudgeStep` scales. */
export const pdfMmPerPixel = (zoom: number): number => 1 / cssPxPerMm(zoom)

/**
 * The page-mm delta of a nudge `step` mm in screen `direction` (screen right +x, screen up +y) on
 * a page drawn turned by `rotationDeg` (its own rotation plus the view's, clockwise).
 */
export function pdfNudgeDelta(direction: Point2, step: number, rotationDeg: number): Point2 {
  const rotation = normalizeRotation(rotationDeg)
  // The shown page runs Y down from its top edge; the linear part of the shown-to-page map.
  const size = { widthMm: 0, heightMm: 0 }
  const origin = shownMmToPageMm(size, rotation, { x: 0, y: 0 })
  const moved = shownMmToPageMm(size, rotation, {
    x: direction.x * step,
    y: -direction.y * step,
  })
  // `+ 0` keeps a delta of -0 out of the saved coordinates.
  return { x: moved.x - origin.x + 0, y: moved.y - origin.y + 0 }
}

/**
 * Moves the markups with `ids`, each on its own page by `deltaOf(pageId)`, in one step: a locked
 * markup refuses the whole command (`LOCKED_MARKUP_MESSAGE`), as does a markup the move would
 * take off its page.
 */
export function nudgeMarkupsMutation(
  ids: readonly string[],
  deltaOf: (pageId: string) => Point2,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const byPage = new Map<string, string[]>()
    for (const markup of selectedMarkups(candidate, ids)) {
      const list = byPage.get(markup.pageId)
      if (list) list.push(markup.id)
      else byPage.set(markup.pageId, [markup.id])
    }
    for (const [pageId, pageIds] of byPage) {
      const transform: Transform2D = translation(deltaOf(pageId))
      transformMarkupsMutation(pageIds, transform, options)(candidate, base)
    }
  }
}

export interface PdfMarkupNudgeInput {
  document: PdfDocument
  /** The selected markup ids. */
  ids: readonly string[]
  /** The arrow's screen direction (`arrowDirection`). */
  direction: Point2
  /** Shift: the larger step. */
  large: boolean
  /** The tab's zoom (1 = actual size). */
  zoom: number
  /** The tab's view rotation (Rotate view), clockwise degrees. */
  viewRotation: number
  /** The run the previous press belonged to (null: none). */
  previous: NudgeRun | null
  /** The press's time (ms) and a new run's tag. */
  now: number
  newTag: () => string
  /** Runs the command with the run's merge tag; answers the refusal or null. */
  run: (mutate: HistoryMutation<PdfDocument>, options: CommitOptions) => string | null
  commandOptions?: MarkupCommandOptions
}

export interface PdfMarkupNudgeResult {
  /** Why nothing moved; null when the markups moved. */
  refusal: string | null
  /** The run to remember for the next press (unchanged after a refusal). */
  run: NudgeRun | null
}

/**
 * One arrow press on the selected markups: the step from the zoom (and Shift), the delta per page
 * through its rotation and the view's, one command merged into the current run's undo step.
 */
export function nudgeSelectedMarkups(input: PdfMarkupNudgeInput): PdfMarkupNudgeResult {
  const markups = selectedMarkups(input.document, input.ids)
  if (!markups.length) return { refusal: 'Select markups first.', run: input.previous }
  if (markups.some((markup) => markup.locked))
    return { refusal: LOCKED_MARKUP_MESSAGE, run: input.previous }
  const step = nudgeStep(pdfMmPerPixel(input.zoom), input.large)
  if (!(step > 0)) return { refusal: null, run: input.previous }
  const rotations = new Map(input.document.pages.map((page) => [page.id, page.rotation]))
  const deltaOf = (pageId: string) =>
    pdfNudgeDelta(input.direction, step, (rotations.get(pageId) ?? 0) + input.viewRotation)
  const ids = markups.map((markup) => markup.id)
  const run = nextNudgeRun(input.previous, ids, input.now, input.newTag)
  const refusal = input.run(nudgeMarkupsMutation(ids, deltaOf, input.commandOptions), {
    mergeTag: run.tag,
  })
  return refusal ? { refusal, run: input.previous } : { refusal: null, run }
}
