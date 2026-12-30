/**
 * Selecting by touch (touch and mobile): the decisions the canvas makes for a finger where a mouse
 * has a modifier key or a hover, and the scene's candidate cycle as a function the editor's bar can
 * call. Pure apart from the registry of cycles, which is keyed by canvas.
 */
import { modifierMerge, type SelectionMerge, selectionModifiers } from '../editor/selection-merge'
import type { PreferenceApp } from '../shell/preferences'
import { cycleByKey } from '../editor/snap/cycling'
import { canvasMap } from './canvas-map'

type PointerFacts = Pick<PointerEvent, 'pointerType' | 'pointerId' | 'isPrimary'>
type ModifierKeys = Pick<MouseEvent, 'shiftKey' | 'ctrlKey' | 'metaKey'>

/**
 * Whether a press on empty space may start the marquee: every mouse or pen press, and the first
 * finger of a touch (a second finger pans and pinches, so it never starts one).
 */
export const marqueeStarts = (event: PointerFacts): boolean =>
  event.pointerType !== 'touch' || event.isPrimary

/**
 * Whether `event` is a second finger landing while the marquee of `marqueePointer` runs: the
 * marquee is abandoned and the two fingers pan and pinch.
 */
export const abandonsMarquee = (marqueePointer: number | null, event: PointerFacts): boolean =>
  marqueePointer !== null && event.pointerType === 'touch' && event.pointerId !== marqueePointer

/**
 * How a marquee merges into the selection: by the held modifiers (`modifierMerge`: Revit, ⌘/Ctrl
 * adds and Shift removes; the toggle scheme, Ctrl/Cmd toggles and Shift adds); `additive` (Select
 * Multiple, where no key can be held) adds with none. `app`'s selection keys.
 */
export const marqueeModifier = (
  event: ModifierKeys,
  additive = false,
  app: PreferenceApp = 'builder',
): SelectionMerge =>
  modifierMerge(event, 'add', selectionModifiers(app)) ?? (additive ? 'add' : 'replace')

/**
 * How a pick merges into a sketch session's or the PDF app's selection: by the held modifiers
 * (`modifierMerge`, `app`'s selection keys), else Select Multiple toggles the item, else
 * (undefined) it is picked alone.
 */
export const pickModifier = (
  event: ModifierKeys,
  selectMultiple = false,
  app: PreferenceApp = 'builder',
): Exclude<SelectionMerge, 'replace'> | undefined =>
  modifierMerge(event, 'add', selectionModifiers(app)) ?? (selectMultiple ? 'toggle' : undefined)

/**
 * The candidate the chip of a touch tap goes to: the one after `current` (the candidate the chip
 * stands on once it has cycled), else after the candidate the tap selected; before it when
 * `reverse`. With neither (the tap selected none of them, as over a floor interior, which only the
 * cycle reaches) it is the first. Null without candidates.
 */
export function tapCycleNext<T extends { key: string; itemId: string }>(
  candidates: readonly T[],
  current: string | null,
  selected: (itemId: string) => boolean,
  reverse = false,
): T | null {
  const from = current ?? candidates.find((c) => selected(c.itemId))?.key ?? null
  return from ? cycleByKey(candidates, from, reverse) : (candidates[0] ?? null)
}

/** One step of a scene's candidate cycle (what Tab does there); false when nothing cycled. */
export type CandidateCycleStep = (reverse?: boolean) => boolean

const cycles = canvasMap<CandidateCycleStep>()

/** The viewport's cycle of `canvas`, for `cycleCandidateAt`; returns the unregister function. */
export function registerCandidateCycle(
  canvas: HTMLCanvasElement,
  step: CandidateCycleStep,
): () => void {
  cycles.set(canvas, step)
  return () => {
    if (cycles.get(canvas) === step) cycles.delete(canvas)
  }
}

/**
 * Steps the scene's candidate cycle of `canvas` at its last pointer, as Tab on the canvas does: the
 * next Move snap point, the next Offset candidate (a wall, then its chain) or the next item under
 * the pointer. For the bar's Next of a tool whose cycle is the scene's, not the tool's own key.
 * False when the canvas has no viewport or nothing cycled.
 */
export function cycleCandidateAt(canvas: HTMLCanvasElement | null, reverse = false): boolean {
  return (canvas && cycles.get(canvas)?.(reverse)) || false
}
