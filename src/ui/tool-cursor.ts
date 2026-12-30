/**
 * Tool cursors: while a tool that picks items runs, the canvas shows an arrow with the tool's badge
 * (Split's knife, Match properties' paintbrush, a no-entry badge over an item the tool refuses, +
 * or − while a selection modifier is held). The arrow's tip is the hotspot, so picks stay as
 * precise as in Select. Tools that pick points keep the crosshair.
 *
 * The cursor is a data attribute on the canvas or an element around it, drawn by the generated rules
 * in `styles/global.css` (`scripts/build-tool-cursors.mjs`, which also draws `cursors/*.svg`). Those
 * rules are `!important`, so they win over the cursors the canvas hooks set inline (a link's hand,
 * a grip's) while a tool runs, and those come back when it ends.
 */
import { useEffect, useRef } from 'react'
import { keyEventCounts } from './lib/held-modifiers'
import { useQuietState } from './lib/quiet-state'
import { listenAppWindows } from '../app-windows/listen'
import type { SelectionModifierScheme } from '../config/editor-policy'
import { currentSelectTarget, type SelectTarget, watchSelectTarget } from '../editor/pointer-target'
import { modifierMerge, selectionModifiers } from '../editor/selection-merge'
import type { PreferenceApp } from '../shell/preferences'

/**
 * The transform tools' badges: on the arrow while the tool picks items, on the crosshair
 * (`<badge>-point`, hotspot at its center) while it picks points.
 */
export const TRANSFORM_BADGES = [
  'move',
  'copy',
  'rotate',
  'scale',
  'mirror',
  'array',
  'offset',
] as const

export type TransformBadge = (typeof TRANSFORM_BADGES)[number]

/** Every tool cursor; `scripts/build-tool-cursors.mjs` draws one image and one rule for each. */
export const TOOL_CURSORS = [
  'paintbrush',
  'paintbrush-loaded',
  'split',
  'trim',
  'align',
  'refused',
  'select-add',
  'select-remove',
  'pipette',
  'fill',
  'tag',
  'hide',
  'lock',
  'unlock',
  ...TRANSFORM_BADGES,
  ...TRANSFORM_BADGES.map((badge) => `${badge}-point` as const),
  'link',
  'inspect',
  'hide-similar',
  'demolish',
] as const

export type ToolCursor = (typeof TOOL_CURSORS)[number]

/** A transform tool's cursor: its badge on the arrow while `picking` items, else on the crosshair. */
export const transformCursor = (badge: TransformBadge, picking: boolean): ToolCursor =>
  picking ? badge : `${badge}-point`

/** Whether Mirror picks now (its items, or the edge of a picked axis) rather than a point. */
export const mirrorPicking = (mirror: { phase: string; axis: string }): boolean =>
  mirror.phase === 'select' || (mirror.phase === 'axis' && mirror.axis === 'pick')

/** The attribute the cursor rules read (`data-tool-cursor`). */
export const TOOL_CURSOR_ATTRIBUTE = 'data-tool-cursor'

/** A painter's cursor (Match properties, Match Type): none when off, the loaded brush with a source. */
export const painterCursor = (active: boolean, loaded: boolean): ToolCursor | undefined =>
  active ? (loaded ? 'paintbrush-loaded' : 'paintbrush') : undefined

/** A picking tool's cursor: the refusal over an item it refuses, else its badge. */
export const pickCursor = (cursor: ToolCursor, refused: boolean): ToolCursor =>
  refused ? 'refused' : cursor

/** Shows `cursor` on `element` (nothing with undefined); returns the step that removes it. */
export function showToolCursor(
  element: HTMLElement | null | undefined,
  cursor: ToolCursor | undefined,
): () => void {
  if (!element || !cursor) return () => {}
  element.setAttribute(TOOL_CURSOR_ATTRIBUTE, cursor)
  return () => element.removeAttribute(TOOL_CURSOR_ATTRIBUTE)
}

/**
 * The cursor of the selection modifiers a key or pointer event holds (Q2) under `app`'s selection
 * keys: `select-remove` where they remove (Shift, Revit), `select-add` where they add or toggle;
 * none without a modifier.
 */
export const selectModifierCursor = (
  event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean },
  app: PreferenceApp,
): ToolCursor | undefined => {
  const merge = modifierMerge(event, 'add', selectionModifiers(app))
  return merge === 'remove' ? 'select-remove' : merge ? 'select-add' : undefined
}

type ModifierEvent = { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }

/**
 * The builder's selection modifier cursor (Q2) for the click under the pointer: what that click
 * would do with the held keys under `scheme`. Over an item (`target`): − where it removes, + where
 * it adds, and for a toggle − when the item is selected (`isSelected`), else +; nothing where the
 * modifier does nothing there (⌘/Ctrl on a model item's mesh under the toggle scheme,
 * `SelectTarget.commandMerges`). Over empty canvas, the marquee's: − where it removes, else +.
 */
export function builderSelectCursor(
  event: ModifierEvent,
  scheme: SelectionModifierScheme,
  target: SelectTarget | null,
  isSelected: (id: string) => boolean,
): ToolCursor | undefined {
  const keys =
    scheme === 'toggle' && target && !target.commandMerges
      ? { shiftKey: event.shiftKey, ctrlKey: false, metaKey: false }
      : event
  const merge = modifierMerge(keys, 'toggle', scheme)
  if (!merge) return undefined
  if (merge === 'remove' || (merge === 'toggle' && target && isSelected(target.id)))
    return 'select-remove'
  return 'select-add'
}

/**
 * `builderSelectCursor` for the keys held now and the select target under the pointer
 * (`watchSelectTarget`), while `enabled`. Read as `useSelectModifierCursor` reads the keys; a
 * change of the target or of `selectedIds` answers again, and an unchanged answer renders nothing.
 */
export function useBuilderSelectCursor(
  enabled: boolean,
  selectedIds: readonly string[],
): ToolCursor | undefined {
  const [cursor, setCursor] = useQuietState<ToolCursor | undefined>(undefined)
  const state = useRef<{ keys: ModifierEvent | null; target: SelectTarget | null }>({
    keys: null,
    target: null,
  })
  const selected = useRef(selectedIds)
  selected.current = selectedIds
  const answer = useRef(() => {})
  answer.current = () => {
    const { keys, target } = state.current
    setCursor(
      keys
        ? builderSelectCursor(keys, selectionModifiers('builder'), target, (id) =>
            selected.current.includes(id),
          )
        : undefined,
    )
  }
  useEffect(() => answer.current(), [selectedIds])
  useEffect(() => {
    if (!enabled) {
      state.current.keys = null
      setCursor(undefined)
      return
    }
    const held = (event: ModifierEvent): ModifierEvent | null =>
      event.shiftKey || event.ctrlKey || event.metaKey
        ? { shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey }
        : null
    // A press clears the viewport's hover until the pointer moves again: the target it held stays
    // the click's target meanwhile, not empty canvas (whose marquee would show + for ⌘).
    let pressed = false
    const read = (event: PointerEvent) => {
      // The first move with no button down after a press: the hover the viewport shows now.
      if (pressed && !event.buttons) {
        pressed = false
        state.current.target = currentSelectTarget()
      }
      state.current.keys = held(event)
      answer.current()
    }
    const press = (event: PointerEvent) => {
      pressed = true
      state.current.keys = held(event)
      answer.current()
    }
    const key = (event: KeyboardEvent) => {
      const next = held(event)
      if (!keyEventCounts(event, next === null)) return
      state.current.keys = next
      answer.current()
    }
    const clear = () => {
      state.current.keys = null
      answer.current()
    }
    const stops = [
      watchSelectTarget((target) => {
        if (!target && pressed) return
        state.current.target = target
        answer.current()
      }),
      listenAppWindows('window', 'keydown', key, true),
      listenAppWindows('window', 'keyup', key, true),
      listenAppWindows('window', 'pointermove', read, true),
      listenAppWindows('window', 'pointerdown', press, true),
      listenAppWindows('window', 'blur', clear),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }, [enabled])
  return cursor
}

/**
 * The cursor of the selection modifiers held now (`selectModifierCursor`), while `enabled`. Read
 * from key and pointer events in every app window; none again when a window loses focus, since
 * the key's release is not seen then. A key typed in a field is the field's (`keyEventCounts`), so a
 * capital typed there renders nothing; the next pointer move reads what is held.
 */
export function useSelectModifierCursor(
  enabled: boolean,
  app: PreferenceApp,
): ToolCursor | undefined {
  const [held, setHeld] = useQuietState<ToolCursor | undefined>(undefined)
  useEffect(() => {
    if (!enabled) {
      setHeld(undefined)
      return
    }
    const read = (event: PointerEvent) => setHeld(selectModifierCursor(event, app))
    const key = (event: KeyboardEvent) => {
      const next = selectModifierCursor(event, app)
      if (keyEventCounts(event, next === undefined)) setHeld(next)
    }
    const clear = () => setHeld(undefined)
    const stops = [
      listenAppWindows('window', 'keydown', key, true),
      listenAppWindows('window', 'keyup', key, true),
      listenAppWindows('window', 'pointermove', read, true),
      listenAppWindows('window', 'blur', clear),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }, [enabled, app])
  return held
}
