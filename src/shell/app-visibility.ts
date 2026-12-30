/**
 * Apps kept alive while hidden. The router keeps the last instance of each app mounted after
 * leaving its routes, its elements taken out of the page (`AppSlot`, `src/app/app-routes.tsx`), and
 * tells it through this context. A hidden app pauses:
 *
 * - no render loop and no tile drawing;
 * - no polling;
 * - its keyboard, paste and file-drop listeners detached, and its tool ended;
 * - its agent host and tools let go, and the user room told only of the shown app's documents;
 * - its pending edits saved when it is hidden.
 *
 * Its document stays open: presence and the writer lock stay held, so another tab and a headless
 * runner see it as open, as before. Its routes' callbacks never navigate while it is hidden.
 *
 * Outside the router (the Shopify embed, tests) there is no provider and every app is shown.
 */
import { createContext, createElement, type ReactNode, useContext, useEffect, useRef } from 'react'

/** The apps the router keeps: the builder, the PDF app and the Estimator. */
export type KeptAppKind = 'design' | 'pdf' | 'estimator'

/** What an app hears about itself. */
export interface AppVisibility {
  /** The app this is; null outside the router. */
  kind: KeptAppKind | null
  /** Whether it is the app on screen (focused: its keys, chrome, agent host and drops apply). */
  shown: boolean
  /**
   * Whether it is drawn: shown, or the other tile of a split across kinds (`shell-split.ts`), where
   * it keeps drawing and hears no keys. Absent: as `shown`.
   */
  visible?: boolean
}

const SHOWN: AppVisibility = Object.freeze({ kind: null, shown: true, visible: true })
const AppVisibilityContext = createContext<AppVisibility>(SHOWN)

/** Gives the app below whether it is shown (the router's keep-alive outlet). */
export function AppVisibilityProvider({
  value,
  children,
}: {
  value: AppVisibility
  children?: ReactNode
}) {
  return createElement(AppVisibilityContext.Provider, { value }, children)
}

/** Whether this app is shown, and which it is. */
export function useAppVisibility(): AppVisibility {
  return useContext(AppVisibilityContext)
}

/** Whether this app is the one on screen (always true outside the router). */
export function useAppShown(): boolean {
  return useContext(AppVisibilityContext).shown
}

/**
 * Whether this app is drawn (`AppVisibility.visible`): its render loop and page tiles run. Always
 * true outside the router.
 */
export function useAppVisible(): boolean {
  const { shown, visible } = useContext(AppVisibilityContext)
  return visible ?? shown
}

/** Whether this app is shown, read in callbacks (a hidden app's callbacks never navigate). */
export function useAppShownRef(): { readonly current: boolean } {
  const shown = useAppShown()
  const ref = useRef(shown)
  ref.current = shown
  return ref
}

/**
 * Calls `run` once the app has been hidden (not drawn) for `afterMs` (`APP_KEEP_ALIVE`); showing it again
 * before cancels the call. `run` is read when it is called.
 */
export function useHiddenFor(afterMs: number, run: () => void): void {
  // Drawn beside the shown app (a split) counts as shown here.
  const shown = useAppVisible()
  const latest = useRef(run)
  latest.current = run
  useEffect(() => {
    if (shown) return
    const timer = setTimeout(() => latest.current(), afterMs)
    return () => clearTimeout(timer)
  }, [shown, afterMs])
}

/** An app the router keeps mounted: shown (`hiddenAt` null) or hidden since `hiddenAt`, ms. */
export interface KeptApp {
  kind: KeptAppKind
  hiddenAt: number | null
}

/**
 * The apps kept after `kind` is shown at `now`: `kind` shown (added when it was not kept), the one
 * shown before hidden from `now`, and the hidden ones beyond `maxHidden` dropped, the one hidden
 * longest first. Order: the one hidden longest first, the shown one last.
 */
export function showKeptApp(
  kept: readonly KeptApp[],
  kind: KeptAppKind,
  now: number,
  maxHidden: number,
): readonly KeptApp[] {
  const hidden = kept
    .filter((app) => app.kind !== kind)
    .map((app) => (app.hiddenAt === null ? { kind: app.kind, hiddenAt: now } : app))
    .sort((a, b) => (a.hiddenAt ?? 0) - (b.hiddenAt ?? 0))
  const keep = hidden.slice(Math.max(0, hidden.length - Math.max(0, maxHidden)))
  const same = kept.find((app) => app.kind === kind)
  const next = [...keep, same?.hiddenAt === null ? same : { kind, hiddenAt: null }]
  return next.length === kept.length && next.every((app, i) => app === kept[i]) ? kept : next
}

/** Release times per app kind, ms after it was hidden (absent: kept while within the limit). */
export type KeptAppReleases = Readonly<Partial<Record<KeptAppKind, number>>>

/** The kept apps without the hidden ones whose release time has passed at `now`. */
export function releaseKeptApps(
  kept: readonly KeptApp[],
  now: number,
  releases: KeptAppReleases,
): readonly KeptApp[] {
  const next = kept.filter((app) => {
    const after = releases[app.kind]
    return app.hiddenAt === null || after === undefined || now - app.hiddenAt < after
  })
  return next.length === kept.length ? kept : next
}

/** When the next hidden app is to be released, ms (`releaseKeptApps`), or null when none is. */
export function nextKeptAppRelease(
  kept: readonly KeptApp[],
  releases: KeptAppReleases,
): number | null {
  let next: number | null = null
  for (const app of kept) {
    const after = releases[app.kind]
    if (app.hiddenAt === null || after === undefined) continue
    const at = app.hiddenAt + after
    if (next === null || at < next) next = at
  }
  return next
}
