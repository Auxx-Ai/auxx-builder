/**
 * The page's activity presenter (`createActivityPresenter` over `activities`) and the hook the
 * surfaces read it with.
 *
 * Not `useSyncExternalStore`: its updates are synchronous, and in React 19 a synchronous render
 * takes every pending default-priority update with it, so a presenter tick from a timer rendered
 * whatever large update the editor had queued, inside the timer (a 4.1 s frame, UR). The surfaces
 * instead keep the presenter's view in state, set in a transition and only when what they select
 * changed: a progress tick that moves no shown text or bar step renders nothing.
 */
import { startTransition, useEffect, useRef, useState } from 'react'
import { activities } from '../../../activity/activity-store'
import {
  type ActivityPresenter,
  type ActivityView,
  createActivityPresenter,
} from '../../../activity/presenter'

let presenter: ActivityPresenter | null = null

/** The page's presenter, made on first use. */
export function pageActivityPresenter(): ActivityPresenter {
  presenter ??= createActivityPresenter(activities)
  return presenter
}

// The spec drives the indicator with tasks of its own, as a person's browser never can.
if (globalThis.navigator?.webdriver) {
  ;(globalThis as { __auxxActivity?: unknown }).__auxxActivity = activities
}

/**
 * Follows `source` for one surface: `onChange` gets a newer view only when `select` of it differs
 * (by `equal`) from `select` of the last view passed on. Returns the unsubscribe. Plain so it can be
 * tested without React.
 */
export function followActivitySelection<T>(
  source: ActivityPresenter,
  current: () => {
    view: ActivityView
    select: (view: ActivityView) => T
    equal: (a: T, b: T) => boolean
  },
  onChange: (view: ActivityView) => void,
): () => void {
  let passed: ActivityView | null = null
  const check = () => {
    const next = source.snapshot()
    const { view, select, equal } = current()
    const last = passed ?? view
    if (next === last) return
    if (equal(select(next), select(last))) return
    passed = next
    onChange(next)
  }
  const unsubscribe = source.subscribe(check)
  check()
  return unsubscribe
}

/**
 * What `select` picks from the presenter's view; the surface renders again only when it changes by
 * `equal`, at transition priority. `select` may use props.
 */
export function useActivitySelection<T>(
  select: (view: ActivityView) => T,
  equal: (a: T, b: T) => boolean = Object.is,
): T {
  const source = pageActivityPresenter()
  // The state only asks for a render; the render reads the presenter's view as it is now, so a
  // render for another reason (new props) never shows an older view.
  const [, setView] = useState(source.snapshot)
  const view = source.snapshot()
  const latest = useRef({ view, select, equal })
  useEffect(() => {
    latest.current = { view, select, equal }
  })
  useEffect(
    () =>
      followActivitySelection(
        source,
        () => latest.current,
        (next) => startTransition(() => setView(next)),
      ),
    [source],
  )
  return select(view)
}
