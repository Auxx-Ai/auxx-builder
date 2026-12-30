/**
 * The item a click on the canvas would select: the Tab-cycled candidate when one shows, else the
 * hovered item. The viewport writes it and the status bar reads it (`usePointerTarget`), so a
 * pointer move re-renders the status text only, never the editor.
 */
import { useSyncExternalStore } from 'react'

let target: string | null = null
/** Whether a ⌘/Ctrl-click on `target` merges by the modifier (`setPointerTarget`). */
let targetCommandMerges = true
const listeners = new Set<() => void>()

/**
 * Writes the pointer target. `commandMerges`: a ⌘/Ctrl-click on it merges by the modifier. False
 * where the click ignores ⌘/Ctrl under the toggle selection keys: a model item's mesh click
 * (`use-scene-drag.ts`), so the cursor shows no + there (`builderSelectCursor`).
 */
export function setPointerTarget(id: string | null, commandMerges = true): void {
  const merges = !id || commandMerges
  if (id === target && merges === targetCommandMerges) return
  target = id
  targetCommandMerges = merges
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const current = () => target

/** The selection id of the pointer target, or null. */
export const usePointerTarget = () => useSyncExternalStore(subscribe, current, current)

let sketchHover: string | null = null
/** The hovered 2D item is one region edge that Align would move alone (`setSketchHover`). */
let sketchHoverEdgeOnly = false
const sketchHoverListeners = new Set<() => void>()

/**
 * The 2D item under the cursor (a detail line, a region, a text note, an elevation annotation, a
 * sheet viewport), written by the sketch pick layer (`SketchInteractionProps.onHover`). The scene
 * reads it beside the editor (`useSketchHover`), so a hover change does not render the editor.
 * `edgeOnly`: the item is a region edge Align would move alone (Tab), drawn in another colour than
 * the whole region (`useSketchHoverEdgeOnly`).
 */
export function setSketchHover(id: string | null, edgeOnly = false): void {
  const only = !!id && edgeOnly
  if (id === sketchHover && only === sketchHoverEdgeOnly) return
  sketchHover = id
  sketchHoverEdgeOnly = only
  for (const listener of sketchHoverListeners) listener()
}
const subscribeSketchHover = (listener: () => void) => {
  sketchHoverListeners.add(listener)
  return () => sketchHoverListeners.delete(listener)
}
const currentSketchHover = () => sketchHover

/**
 * The 2D hover as a plain store: scene layers subscribe to it with an ordinary state update and
 * re-render only when what they draw changes (`useShownSketchHover`, `src/scene/interaction`),
 * where `useSketchHover` renders synchronously on every change.
 */
export const sketchHoverSource = {
  get: (): { id: string | null; edgeOnly: boolean } => ({
    id: sketchHover,
    edgeOnly: sketchHoverEdgeOnly,
  }),
  subscribe: subscribeSketchHover,
}

/** The id of the hovered 2D item, or null. */
export const useSketchHover = () =>
  useSyncExternalStore(subscribeSketchHover, currentSketchHover, currentSketchHover)

const currentSketchHoverEdgeOnly = () => sketchHoverEdgeOnly
/** Whether the hovered 2D item is a region edge Align would move alone. */
export const useSketchHoverEdgeOnly = () =>
  useSyncExternalStore(subscribeSketchHover, currentSketchHoverEdgeOnly, currentSketchHoverEdgeOnly)

/** The item a selection click under the cursor acts on, and whether ⌘/Ctrl merges there. */
export interface SelectTarget {
  id: string
  commandMerges: boolean
}

/** The select target now (`watchSelectTarget`). */
export const currentSelectTarget = (): SelectTarget | null =>
  sketchHover
    ? { id: sketchHover, commandMerges: true }
    : target
      ? { id: target, commandMerges: targetCommandMerges }
      : null

/**
 * Calls `listener` with the item a selection click would pick, now and whenever it changes: the
 * hovered 2D item (its click merges with ⌘/Ctrl, `sketch-interactions.tsx`), else the pointer
 * target; null over empty canvas. For the builder's modifier cursor (`useBuilderSelectCursor`).
 * Returns the function that stops it.
 */
export function watchSelectTarget(listener: (target: SelectTarget | null) => void): () => void {
  const notify = () => listener(currentSelectTarget())
  listeners.add(notify)
  sketchHoverListeners.add(notify)
  notify()
  return () => {
    listeners.delete(notify)
    sketchHoverListeners.delete(notify)
  }
}

/**
 * Calls `listener` with the item under the cursor, now and whenever it changes: the hovered 2D
 * item, else the pointer target. For a tool that takes the item under the cursor as a hover sample
 * (Match Type), so a pointer move does not render the editor unless the tool's state changes.
 * Returns the function that stops it.
 */
export function watchPointerItem(listener: (id: string | null) => void): () => void {
  const notify = () => listener(sketchHover ?? target)
  listeners.add(notify)
  sketchHoverListeners.add(notify)
  notify()
  return () => {
    listeners.delete(notify)
    sketchHoverListeners.delete(notify)
  }
}
