/**
 * Small helpers for idioms that `pdf-app.tsx` repeated: the error toast, a refusal shown as a
 * toast, a typed value for the running tool, the pane controller or the presentation, the per-tab
 * Sets, Maps and records, the real-length format and the markup author.
 */
import { toast } from '../../ui/components/sonner'
import {
  appMarkupAuthor,
  type PdfHostedTool,
  type PdfToolEvent,
  resolveMarkupAuthor,
} from '../tools/common'

/** The message of a thrown value: an `Error`'s own, anything else as a string. */
export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** Shows a thrown value as an error toast. */
export const toastError = (error: unknown, options?: Parameters<typeof toast.error>[1]) =>
  toast.error(errorMessage(error), options)

/**
 * Shows `refusal` as an error toast and says it was refused; with none, runs `otherwise` (if given)
 * and says it was not.
 */
export function refuseOr(refusal: string | null | undefined, otherwise?: () => void): boolean {
  if (refusal) {
    toast.error(refusal)
    return true
  }
  otherwise?.()
  return false
}

/** The running tool's typed value for `field` (a bar field, a switch, a badge). */
export const typed = (
  field: string | null,
  value: string | number | boolean | null,
): Extract<PdfToolEvent, { type: 'typed' }> => ({ type: 'typed', input: { field, value } })

/** A tool of any state, as the tool host runs it. */
export const anyHostedTool = (tool: { id: string }) => tool as unknown as PdfHostedTool<unknown>

/**
 * The pane's controller runs `run`; with no pane mounted, `change` goes to the presentation of
 * `presentationId` (none: nothing happens).
 */
export function controllerOr<Controller, Change>(
  controller: Controller | null | undefined,
  operations: { updatePresentation(presentationId: string, change: Change): void },
  presentationId: string | null | undefined,
  run: (controller: Controller) => void,
  change: Change,
): void {
  if (controller) run(controller)
  else if (presentationId) operations.updatePresentation(presentationId, change)
}

/** `set` with `id` added, or taken out when it was in (a new Set either way). */
export function toggleInSet<T>(set: ReadonlySet<T>, id: T): Set<T> {
  const next = new Set(set)
  if (!next.delete(id)) next.add(id)
  return next
}

/** `map` with `key` set to `value`, or without `key` when there is none (a new Map either way). */
export function withMapEntry<K, V>(
  map: ReadonlyMap<K, V>,
  key: K,
  value: V | null | undefined,
): Map<K, V> {
  const next = new Map(map)
  if (value) next.set(key, value)
  else next.delete(key)
  return next
}

/**
 * `tabs` with tab `id`'s entry updated (from `empty` when it has none); the same object when the
 * update keeps the entry.
 */
export function withTabEntry<T>(
  tabs: Readonly<Record<string, T>>,
  id: string,
  empty: T,
  update: (entry: T) => T,
): Readonly<Record<string, T>> {
  const current = tabs[id] ?? empty
  const next = update(current)
  return next === current ? tabs : { ...tabs, [id]: next }
}

/** The real-length format of the frame's units: inches to the 1/16, else metric. */
export const realLengthOf = (units: string) =>
  units === 'in'
    ? { displayUnits: 'imperial' as const, imperialDenominator: 16 }
    : { displayUnits: 'metric' as const }

/** The author new markups are written with (the app's author settings). */
export const markupAuthor = (): Promise<string> => resolveMarkupAuthor(appMarkupAuthor())

/** A dialog's `onOpenChange` that clears its request when it closes. */
export const closeOnDismiss =
  (clear: (value: null) => void) =>
  (open: boolean): void => {
    if (!open) clear(null)
  }

/** A tool's mismatch prompt request (Count's sized point, Linear's detected width). */
export type MismatchRequest<M> = { kind: 'mismatch'; mismatch: M } | { kind: 'mismatch-gone' }

/**
 * Shows a mismatch prompt as toast `toastId`, whose action runs `choose` and whose Keep leaves the
 * run as it is; a request that the mismatch is gone takes the toast away.
 */
export function showMismatchPrompt<M extends { message: string; actionLabel: string }>(
  toastId: string,
  request: MismatchRequest<M>,
  choose: (mismatch: M) => void,
): void {
  if (request.kind === 'mismatch-gone') return void toast.dismiss(toastId)
  const { mismatch } = request
  toast.warning(mismatch.message, {
    id: toastId,
    action: {
      label: mismatch.actionLabel,
      onClick: () => choose(mismatch),
    },
    cancel: { label: 'Keep', onClick: () => {} },
  })
}
