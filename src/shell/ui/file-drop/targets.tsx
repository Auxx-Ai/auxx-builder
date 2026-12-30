import { type ComponentProps, type RefObject, useCallback, useEffect, useRef } from 'react'
import type { DragGuess, FileDropKind } from '../../file-drop/rules'

/** Where a drop landed: the pointer and the element under it. */
export interface FileDropPoint {
  clientX: number
  clientY: number
  /** The element under the pointer (inside the target). */
  target: Element | null
}

/**
 * A place that takes dropped files: the kinds it takes, the label of its action ("Add as underlay",
 * "Insert as pages here") for the overlay's chip, and the action. The drop layer decides which
 * files reach it; the target never listens to DOM drop events itself.
 */
export interface FileDropTarget {
  accepts: readonly FileDropKind[]
  /** The action's label, or one from the drag's guess while dragging. */
  label: string | ((guess: DragGuess) => string)
  /** The files of the drop this target takes (at least one). */
  onDrop(files: File[], at: FileDropPoint): void
  /**
   * Why a drag over this target that it does not take is refused (a dialog that takes one kind
   * per step: "Drop PDFs to add them as drawings"), shown on the overlay's card and in the toast
   * of the refused files; null or absent: the layer's own text.
   */
  refusal?: (guess: DragGuess) => string | null
}

/** The drop being delivered: set by the drop layer while a target's `onDrop` runs. */
let delivering: FileDropPoint | null = null

/**
 * Where the drop being delivered landed, while a target's `onDrop` runs (else null): for code a
 * target calls that opens something at the drop point without taking the point as an argument (the
 * CAD import's drop menu).
 */
export const activeFileDropPoint = (): FileDropPoint | null => delivering

/** Runs `deliver` with `at` as the active drop point (the drop layer's delivery). */
export function deliverFileDrop(at: FileDropPoint, deliver: () => void): void {
  const before = delivering
  delivering = at
  try {
    deliver()
  } finally {
    delivering = before
  }
}

/** The registered targets by their element; the layer looks them up from the pointer. */
const targets = new Map<Element, RefObject<FileDropTarget | null>>()

/**
 * Registers the element of `ref` as a drop target while `target` is set (null or false: none).
 * The latest options are read at drop time, so the caller need not memoize them.
 */
export function useFileDropTarget(
  ref: RefObject<Element | null>,
  target: FileDropTarget | null | false | undefined,
): void {
  const latest = useRef<FileDropTarget | null>(null)
  latest.current = target || null
  const enabled = !!target
  // After every render: the element may have been replaced (a list shown again).
  useEffect(() => {
    const element = ref.current
    if (!element || !enabled) return
    targets.set(element, latest)
    return () => {
      if (targets.get(element) === latest) targets.delete(element)
    }
  })
}

/** The targets around `element`, innermost first. */
export function targetsAround(
  element: Element | null,
): { element: Element; target: FileDropTarget }[] {
  const found: { element: Element; target: FileDropTarget }[] = []
  for (let at: Element | null = element; at; at = at.parentElement) {
    const target = targets.get(at)?.current
    if (target) found.push({ element: at, target })
  }
  return found
}

/**
 * A `div` that is a drop target while `fileDrop` is set: for places drawn by a render function
 * (the design canvas of each tile), where the hook cannot run. Takes every `div` prop and ref.
 */
export function FileDropDiv({
  fileDrop,
  ref,
  ...props
}: ComponentProps<'div'> & { fileDrop: FileDropTarget | null | false | undefined }) {
  const own = useRef<HTMLDivElement | null>(null)
  useFileDropTarget(own, fileDrop)
  const setRef = useCallback(
    (element: HTMLDivElement | null) => {
      own.current = element
      if (typeof ref === 'function') ref(element)
      else if (ref) ref.current = element
    },
    [ref],
  )
  return <div ref={setRef} {...props} />
}
