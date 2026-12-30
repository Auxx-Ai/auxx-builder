/**
 * The canvas badges of a whole-markup Move, Copy or Array, from the base point on, as Edit sketch
 * has them: the shared `segmentMeasurements` on the page's plane, its values in paper mm for
 * `PdfToolBadges`, which shows and reads a length in the calibration at the base point
 * (`scalePoint`). The action bar's fields hold the same `machine.typed`, read in the same scale
 * (`markupMoveDistanceScale`), so the two agree in both directions.
 *
 * Move, Copy or Array of guide lines alone has its own dimension (`PdfGuideLineBadges`), so none
 * here. Rotate and Scale keep the bar only.
 */
import { moveDestinationOf, NO_MOVE_TYPED } from '../../editor/actions/tools/move-machine'
import type { MoveTyped } from '../../editor/actions/tools/move-destination'
import { segmentMeasurements } from '../../editor/sketch/measurements'
import type { SketchPlane } from '../../editor/sketch/plane-types'
import type { Point2 } from '../../geometry/vec2'
import type { PdfDisplayUnits } from '../app/format'
import { markupsCentre } from '../clipboard/clipboard'
import { type PdfLengthScale, pdfLengthScaleAt } from '../measure/length-scale'
import type { PdfDocument } from '../model/document'
import type { PdfToolMeasurement, PdfToolPreview } from '../tools/common'
import { guideLineMoveNormal, type MarkupModifySession } from './modify-session'
import { pdfMarkupModifyKey, type PdfModifyHost, setPdfMarkupModifyTyped } from './modify-store'
import { MARKUP_MOVE_TARGET, selectedMarkups } from './modify-target'

/** `:length` lets a digit typed on the canvas open the distance (the measurement badge hand-off). */
export const MOVE_BADGE_FIELDS = Object.freeze({ length: 'move:length', angle: 'move:angle' })

const TOOL_NAMES = { move: 'Move', copy: 'Copy', array: 'Array' } as const

/** Page mm as they are: the badges' anchors, placed on the page by `PdfToolBadges`. */
const PAGE_MM_PLANE = Object.freeze({
  kind: 'plan',
  toWorld: (p: Point2, lift = 0) => [p.x, p.y, lift] as [number, number, number],
  fromWorld: (w: readonly number[]) => ({ x: w[0], y: w[1] }),
  normal: [0, 0, 1],
  origin: [0, 0, 0],
  axisX: [1, 0, 0],
  axisY: [0, 1, 0],
}) as unknown as SketchPlane

type MoveSession = Extract<MarkupModifySession, { tool: 'move' | 'copy' | 'array' }>

const isMoveSession = (session: MarkupModifySession | null): session is MoveSession =>
  session?.tool === 'move' || session?.tool === 'copy' || session?.tool === 'array'

/** Whether `session` shows the canvas badges now. */
export const markupMoveShowsBadges = (
  session: MarkupModifySession | null,
  document: PdfDocument,
): session is MoveSession =>
  isMoveSession(session) &&
  session.machine.phase === 'destination' &&
  !!session.machine.base &&
  !!session.machine.members &&
  !guideLineMoveNormal(session.machine.members, { document })

/**
 * Whether Tab on the canvas goes into the badges now (TG10). A snap under the cursor keeps it, to
 * step through the snaps there, as at every other point pick; with none there is nothing to step
 * through. A digit opens the distance either way.
 */
export const markupMoveTabOpensBadge = (
  session: MarkupModifySession | null,
  document: PdfDocument,
  glyphUnderCursor: unknown,
): boolean => !glyphUnderCursor && markupMoveShowsBadges(session, document)

/** Where the placement would land: the pointer's sample with the held values; the base without one. */
function moveLive(session: MoveSession, base: Point2): Point2 {
  const { machine } = session
  try {
    return moveDestinationOf(MARKUP_MOVE_TARGET, machine) ?? base
  } catch {
    // A held value the click would refuse: the pointer, as the preview.
    return machine.pointer?.point ?? base
  }
}

/**
 * The badges of `session`, with their dimension lines; null while it shows none. `mmPerPixel` is
 * the live camera's: the offsets of the lines are on screen, so a host computes these when it draws.
 */
export function markupMoveBadges(
  session: MarkupModifySession | null,
  document: PdfDocument,
  mmPerPixel: number,
): Pick<PdfToolPreview, 'pageId' | 'measurements'> | null {
  if (!markupMoveShowsBadges(session, document)) return null
  const { machine, tool } = session
  const base = machine.base as Point2
  const name = TOOL_NAMES[tool]
  const measurements = segmentMeasurements(
    base,
    moveLive(session, base),
    machine.typed,
    mmPerPixel,
    PAGE_MM_PLANE,
    { length: `${name} distance`, angle: `${name} angle` },
    MOVE_BADGE_FIELDS,
  ).flatMap((m): PdfToolMeasurement[] =>
    m.kind === 'length' || m.kind === 'angle'
      ? [
          {
            field: m.id,
            label: m.label,
            kind: m.kind,
            value: m.value,
            at: { x: m.anchor[0], y: m.anchor[1] },
            // The scale the moved markups stand in, and the bar reads, wherever the badge lands.
            scalePoint: base,
            lines: (m.lines ?? []).map((path) => path.map(([x, y]) => ({ x, y }))),
            locked: !!m.locked,
          },
        ]
      : [],
  )
  return { pageId: machine.members!.pageId, measurements }
}

/** A badge's typed event: a length already in paper mm (`pdfBadgeValue`'s `toTool`). */
export interface MoveBadgeInput {
  /** Null: the badge's Escape, which frees what is held. */
  field: string | null
  /** Null: the lock glyph, which frees this value. */
  value: unknown
  /** Enter: place with the held values. */
  commit?: boolean
}

/** `typed` after a badge's input; `typed` itself for a field or value it doesn't read. */
export function markupMoveTypedWith(typed: MoveTyped, input: MoveBadgeInput): MoveTyped {
  if (input.field === null) return NO_MOVE_TYPED
  const key =
    input.field === MOVE_BADGE_FIELDS.length
      ? 'lengthMm'
      : input.field === MOVE_BADGE_FIELDS.angle
        ? 'angleDegrees'
        : null
  if (!key) return typed
  if (input.value === null) {
    const { [key]: _freed, ...kept } = typed
    return kept
  }
  return typeof input.value === 'number' ? { ...typed, [key]: input.value } : typed
}

/** A badge's value reaches the session as the bar's does; Enter then places, as the bar's Enter. */
export function applyMarkupMoveBadgeInput(host: PdfModifyHost, input: MoveBadgeInput): void {
  const session = host.store.get().session
  if (!isMoveSession(session)) return
  setPdfMarkupModifyTyped(host.store, { move: markupMoveTypedWith(session.machine.typed, input) })
  if (input.commit) pdfMarkupModifyKey(host, 'enter')
}

/**
 * The scale the bar's Distance reads in: the badge's, at the base point, or before one where the
 * moved markups stand; null without members, where only the paper units apply. Guide lines alone
 * have no extent here, so they read the page's corner.
 */
export function markupMoveDistanceScale(
  session: MarkupModifySession | null,
  document: PdfDocument,
  paperUnits: PdfDisplayUnits,
): PdfLengthScale | null {
  if (!isMoveSession(session) || !session.machine.members) return null
  const { base, members } = session.machine
  const markups = base ? [] : selectedMarkups(document, members.ids)
  return pdfLengthScaleAt(
    document,
    members.pageId,
    base ?? (markups.length ? markupsCentre(markups) : { x: 0, y: 0 }),
    paperUnits,
  )
}
