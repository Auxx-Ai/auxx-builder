/**
 * Controls an app lends to Preferences rows: a row whose editor belongs to an app the shell may not
 * import (`pnpm boundaries`, `shell-only-shared`), as Drawing tags' aspect list editor and
 * Signatures › Manage…, is drawn by what the app lends here while it is loaded
 * (`useLendPreferenceControl`); without it the row says where to change it. The lent element is
 * drawn in the dialog's tree, so it needs no context of the app's.
 */
import { type ReactNode, useEffect, useRef, useSyncExternalStore } from 'react'

/** What the row passes the lent control: `close` closes the settings dialog (before a dialog of the app opens). */
export interface LentPreferenceControlContext {
  close: () => void
}

export type LentPreferenceControl = (context: LentPreferenceControlContext) => ReactNode

let controls: ReadonlyMap<string, LentPreferenceControl> = new Map()
const listeners = new Set<() => void>()

function put(id: string, control: LentPreferenceControl | null) {
  const next = new Map(controls)
  if (control) next.set(id, control)
  else next.delete(id)
  controls = next
  for (const listener of [...listeners]) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const snapshot = () => controls

/**
 * Lends `render` as the control of row `id` while the calling component is mounted. `render` is
 * read when drawn, so it may close over the app's latest state.
 */
export function useLendPreferenceControl(id: string, render: LentPreferenceControl): void {
  const latest = useRef(render)
  latest.current = render
  useEffect(() => {
    const lent: LentPreferenceControl = (context) => latest.current(context)
    put(id, lent)
    return () => {
      if (controls.get(id) === lent) put(id, null)
    }
  }, [id])
}

/** The control lent for row `id`, or undefined while its app is not loaded. */
export function useLentPreferenceControl(id: string): LentPreferenceControl | undefined {
  return useSyncExternalStore(subscribe, snapshot, snapshot).get(id)
}
