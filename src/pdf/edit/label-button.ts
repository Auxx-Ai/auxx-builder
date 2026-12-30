/**
 * Where the T button of a selected markup's label stands: on every labelled kind (dimensions, Area,
 * Perimeter, Linear, Count, zones and the plain kinds of LB8) with one markup selected, just past
 * its label as drawn (wherever it was moved to), or at its default place when the label is empty,
 * so a label can be added there. Locked markups show none.
 *
 * The Fields button stands right beside the T button, in the same row
 * (`dimension-text-overlay.tsx`), on takeoff objects only (`takesFieldsButton`), and opens the
 * Fields card.
 */
import { HANDLE_STYLE } from '../../config/editor-policy'
import type { Point2 } from '../../geometry/vec2'
import { isMeasurementMarkup, measureValue } from '../measure/scale'
import { resolveZoneLabel } from '../measure/label'
import { type PdfDocument, pageRotationOf } from '../model/document'
import { takesLabel } from '../model/label-text'
import type { PdfMarkup } from '../model/markup'
import { isTakeoffKind } from '../model/takeoff'
import type { LabelBox } from '../markups/label-place'
import {
  type MeasurementDrawOptions,
  measurementLook,
  measurementWholeLabelBox,
} from '../markups/render/measurements'
import { plainLabelBox, plainLabelLook, plainMarkupLabel } from '../markups/render/plain-labels'
import { zoneLabelAt, zoneLabelBox, zoneLabelLook } from '../markups/render/zones'
import { plainLabelSpot } from '../markups/plain-label-place'
import { labelGripHome, labelGripTarget } from './label-grip'
import { type PaneBox, paneBoxAround } from './varying-badges'

/** Whether `markup`, the one selected, shows the T button (LB25): a labelled kind, unlocked. */
export const takesLabelButton = (markup: PdfMarkup): boolean =>
  !markup.locked && takesLabel(markup.kind)

/**
 * Whether `markup`, the one selected with the T button, shows the Fields button beside it (F19): a
 * takeoff object (Area, Linear, Count…), whose fields the card edits.
 */
export const takesFieldsButton = (markup: PdfMarkup): boolean =>
  takesLabelButton(markup) && isTakeoffKind(markup.kind)

/** The label's box and text height, or an empty box at the default place for an empty label. */
function buttonBox(
  document: PdfDocument,
  markup: PdfMarkup,
  drawOptions: MeasurementDrawOptions,
): { box: LabelBox; textHeightMm: number } | null {
  if (isMeasurementMarkup(markup)) {
    const look = measurementLook(document, markup, drawOptions)
    // An empty label (or hidden values): the box the main value would take at its place.
    const main = measureValue(document, markup).text.main
    const box = measurementWholeLabelBox(
      markup,
      look.lines.length ? look : { ...look, lines: [main], above: 1 },
    )
    return box ? { box, textHeightMm: look.textHeightMm } : null
  }
  if (markup.kind === 'zone') {
    const textHeightMm = zoneLabelLook(markup).textHeightMm
    const box = zoneLabelBox(
      markup,
      resolveZoneLabel(document, markup).lines.join('\n'),
      pageRotationOf(document, markup.pageId),
    )
    if (box) return { box, textHeightMm }
    const at = zoneLabelAt(markup)
    return at ? { box: emptyBox(at, 0), textHeightMm } : null
  }
  const textHeightMm = plainLabelLook(markup).textHeightMm
  const placed = plainMarkupLabel(document, markup)
  if (placed) return { box: plainLabelBox(placed), textHeightMm }
  const spot = plainLabelSpot(markup, markup.labelOffset, pageRotationOf(document, markup.pageId))
  return spot ? { box: emptyBox(spot.at, spot.rotationRad), textHeightMm } : null
}

const emptyBox = (center: Point2, rotationRad: number): LabelBox => ({
  center,
  halfWidthMm: 0,
  halfHeightMm: 0,
  rotationRad,
})

/**
 * The T button's place, page mm: a text height past the end of the label's box along its
 * direction, at its middle; null for markups without the button.
 */
export function labelButtonPlace(
  document: PdfDocument,
  markup: PdfMarkup,
  drawOptions: MeasurementDrawOptions = {},
): Point2 | null {
  if (!takesLabelButton(markup)) return null
  const found = buttonBox(document, markup, drawOptions)
  if (!found) return null
  const { box, textHeightMm } = found
  const ahead = box.halfWidthMm + textHeightMm
  return {
    x: box.center.x + Math.cos(box.rotationRad) * ahead,
    y: box.center.y + Math.sin(box.rotationRad) * ahead,
  }
}

/** The row of T, Fields and the stale mark as `dimension-text-overlay.tsx` lays it out (px). */
const BUTTON_PX = 18
const BUTTON_GAP_PX = 4

/** What badges on a selected object's edges stay clear of (item 4), page mm. */
export interface LabelKeepOut {
  /** The label box's corners; null without one. */
  corners: readonly Point2[] | null
  /** Where the row of buttons starts; null without one. */
  buttonsAt: Point2 | null
  buttons: number
  /**
   * Where the label's move grip stands; null without one (locked, or an empty label). Its home: the
   * push off a dimension's own grips (`labelGripPoint`) never applies to the areas that have badges.
   */
  gripAt: Point2 | null
}

/** The label box, button row and move grip of `markup`, from the same reads that draw them. */
export function labelKeepOut(
  document: PdfDocument,
  markup: PdfMarkup,
  drawOptions: MeasurementDrawOptions = {},
): LabelKeepOut {
  const found = buttonBox(document, markup, drawOptions)
  const stale = isMeasurementMarkup(markup) && !!measureValue(document, markup).dimensionText?.stale
  const grip = markup.locked ? null : labelGripTarget(document, markup)
  return {
    corners: found && labelBoxCorners(found.box),
    buttonsAt: labelButtonPlace(document, markup, drawOptions),
    buttons: 1 + (takesFieldsButton(markup) ? 1 : 0) + (stale ? 1 : 0),
    gripAt: grip && labelGripHome(grip),
  }
}

function labelBoxCorners({ center, halfWidthMm, halfHeightMm, rotationRad }: LabelBox): Point2[] {
  const [cos, sin] = [Math.cos(rotationRad), Math.sin(rotationRad)]
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([across, up]) => ({
    x: center.x + across * halfWidthMm * cos - up * halfHeightMm * sin,
    y: center.y + across * halfWidthMm * sin + up * halfHeightMm * cos,
  }))
}

/**
 * `labelKeepOut` as boxes on the pane; the button row stands upright, from its start point, and the
 * grip is its drawn square around its point.
 */
export function labelKeepOutBoxes(
  keepOut: LabelKeepOut,
  toPane: (point: Point2) => Point2,
): PaneBox[] {
  const boxes: PaneBox[] = []
  if (keepOut.corners) boxes.push(paneBoxAround(keepOut.corners.map(toPane)))
  if (keepOut.buttonsAt) {
    const { x, y } = toPane(keepOut.buttonsAt)
    boxes.push({
      left: x,
      top: y - BUTTON_PX / 2,
      right: x + keepOut.buttons * BUTTON_PX + (keepOut.buttons - 1) * BUTTON_GAP_PX,
      bottom: y + BUTTON_PX / 2,
    })
  }
  if (keepOut.gripAt) {
    const { x, y } = toPane(keepOut.gripAt)
    const half = HANDLE_STYLE.annotationSizePx / 2
    boxes.push({ left: x - half, top: y - half, right: x + half, bottom: y + half })
  }
  return boxes
}
