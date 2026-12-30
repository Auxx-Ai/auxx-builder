import type { SketchActiveTool, SketchAxisMode } from './core/machine'
import { isSketchModifyTool } from './modify-tools/messages'
import type { SketchToolKind } from './policy'

/**
 * A tool button of a sketch action bar (DL drawing and the Accept/Cancel sessions): a drawing tool,
 * Modify, Pick walls (floors, joist systems) or Axis (a revolve's profile).
 */
export type SketchBarTool = SketchToolKind | 'modify' | 'pick-walls' | 'axis'

/**
 * One letter per sketch bar button (replaces sketch-curves decision 5), except Spline, which has no
 * key: live only while the button is on the action bar, so a letter may repeat a canvas key of
 * another mode (V is Select outside a session, E Extrude face in a 3D object's edit mode). R, C and
 * A start session modify chords (RO, CO, AR, AL), so inside a session they wait `chordWaitMs` for a
 * second letter.
 */
export const SKETCH_BAR_KEYS: Readonly<Partial<Record<SketchBarTool, string>>> = Object.freeze({
  chain: 'l',
  rectangle: 'r',
  circle: 'c',
  arc: 'a',
  ellipse: 'e',
  pick: 'k',
  modify: 'v',
  'pick-walls': 'w',
  axis: 'x',
})

/** The registry actions of the bar keys, by id (`barKey` actions in the editor registry). */
export const SKETCH_BAR_ACTIONS = Object.freeze({
  'bar-line': 'chain',
  'bar-rectangle': 'rectangle',
  'bar-circle': 'circle',
  'bar-arc': 'arc',
  'bar-ellipse': 'ellipse',
  'bar-spline': 'spline',
  'bar-pick-lines': 'pick',
  'bar-modify': 'modify',
  'bar-pick-walls': 'pick-walls',
  'bar-axis': 'axis',
} as const satisfies Record<string, SketchBarTool>)

export type SketchBarActionId = keyof typeof SKETCH_BAR_ACTIONS

/** The bar button an action switches to, or null when `id` is not a bar key action. */
export const sketchBarToolOf = (id: string): SketchBarTool | null =>
  Object.hasOwn(SKETCH_BAR_ACTIONS, id) ? SKETCH_BAR_ACTIONS[id as SketchBarActionId] : null

/** What decides the pressed button of a sketch session's bar. */
export interface SketchPressedSource {
  tool: SketchActiveTool
  axis?: { mode: SketchAxisMode | null } | null
  pickWalls?: { active: boolean } | null
  slopeArrow?: { drawing: boolean } | null
}

/**
 * The value of the button a sketch session's bar shows pressed. A running Axis, Pick walls or slope
 * arrow is its own button although `tool` is then 'chain' or 'pick'; a running modify tool or DI
 * has no button there, so its value presses none.
 */
export const sketchSessionPressed = ({ tool, axis, pickWalls, slopeArrow }: SketchPressedSource) =>
  axis?.mode
    ? (`axis-${axis.mode}` as const)
    : pickWalls?.active
      ? ('pick-walls' as const)
      : slopeArrow?.drawing
        ? ('slope-arrow' as const)
        : tool

/** The button DL's bar shows pressed: DL draws only, Modify and the modify tools never run there. */
export const detailLineBarTool = (tool: SketchActiveTool): SketchToolKind =>
  (tool === 'modify' || isSketchModifyTool(tool) ? 'chain' : tool) as SketchToolKind

/** The key shown on a bar button, uppercased ("L"); undefined for a button without one (Spline). */
export const sketchBarKeyLabel = (tool: SketchBarTool): string | undefined =>
  SKETCH_BAR_KEYS[tool]?.toUpperCase()

/**
 * Look at the sketch plane's key in the 3D family editor: ⇧L before and after the first click. `L`
 * stays Line in the sketch, so the look has its own chord; no builder action binds Shift L.
 */
export const LOOK_AT_PLANE_KEY = Object.freeze({ shift: true, key: 'l' } as const)
/** The chord as the bar and tooltips print it. */
export const LOOK_AT_PLANE_KEY_LABEL = '⇧L'
/** Whether a key is Look at plane's ⇧L (no ⌘/Ctrl or Alt). */
export const isLookAtPlaneKey = (key: {
  key: string
  shift?: boolean
  mod?: boolean
  alt?: boolean
}): boolean =>
  key.key.toLowerCase() === LOOK_AT_PLANE_KEY.key && !!key.shift && !key.mod && !key.alt
