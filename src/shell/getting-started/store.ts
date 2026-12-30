/**
 * The saved state of Getting started: one preference per browser, `auxx-getting-started-v1`, with
 * per app `{ dismissedAt, done }` and the library ids of the samples. A done step stays done
 * (latched): deleting the only wall does not undo a step. Listeners follow changes of this page
 * (every kept-alive app shares the one store) and of other tabs (the `storage` event).
 */
import { browserStorage, readJson, writeJson } from '../preference-values'
import {
  type GettingStartedApp,
  type SignalEntry,
  gettingStartedCatalog,
  stepsDoneByAction,
} from './catalog'

export const GETTING_STARTED_KEY = 'auxx-getting-started-v1'

const APPS: readonly GettingStartedApp[] = ['design', 'pdf', 'estimator']

export interface AppProgress {
  /** ISO 8601 when the list was dismissed; null while shown. */
  readonly dismissedAt: string | null
  /** Keys of the steps done (latched). */
  readonly done: readonly string[]
}

export interface GettingStartedState {
  readonly apps: Readonly<Partial<Record<GettingStartedApp, AppProgress>>>
  /** Library ids of the sample documents (G8): signals skip them. */
  readonly samples: readonly string[]
}

const EMPTY_PROGRESS: AppProgress = Object.freeze({ dismissedAt: null, done: Object.freeze([]) })
const EMPTY_STATE: GettingStartedState = Object.freeze({ apps: {}, samples: Object.freeze([]) })

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === 'string'))] : []

/** The state of a stored value; whatever does not fit is dropped, never thrown. */
export function parseGettingStarted(value: unknown): GettingStartedState {
  if (!value || typeof value !== 'object') return EMPTY_STATE
  const raw = value as { apps?: unknown; samples?: unknown }
  const apps: Partial<Record<GettingStartedApp, AppProgress>> = {}
  if (raw.apps && typeof raw.apps === 'object')
    for (const app of APPS) {
      const progress = (raw.apps as Record<string, unknown>)[app]
      if (!progress || typeof progress !== 'object') continue
      const { dismissedAt, done } = progress as { dismissedAt?: unknown; done?: unknown }
      apps[app] = {
        dismissedAt: typeof dismissedAt === 'string' ? dismissedAt : null,
        done: strings(done),
      }
    }
  return { apps, samples: strings(raw.samples) }
}

export interface GettingStartedStore {
  /** The current state (a new object after every change, for `useSyncExternalStore`). */
  current(): GettingStartedState
  progress(app: GettingStartedApp): AppProgress
  /** Calls `listener` after every change (this page or another tab); returns the unsubscribe. */
  subscribe(listener: () => void): () => void
  /** Marks steps done; already done keys are ignored (no write when nothing changes). */
  latch(app: GettingStartedApp, keys: readonly string[]): void
  /** Hides the list (Dismiss). */
  dismiss(app: GettingStartedApp): void
  /** Shows a dismissed list again (Help › Getting started); done steps stay done. */
  showAgain(app: GettingStartedApp): void
  /** Remembers a sample's library id (G8). */
  rememberSample(id: string): void
  isSample(id: string): boolean
}

export function createGettingStartedStore({
  storage = browserStorage(),
  now = () => new Date(),
  watchOtherTabs = typeof window !== 'undefined',
}: {
  storage?: Pick<Storage, 'getItem' | 'setItem'>
  now?: () => Date
  /** Follow the `storage` event of other tabs (default in a browser). */
  watchOtherTabs?: boolean
} = {}): GettingStartedStore {
  const read = () => readJson(storage, GETTING_STARTED_KEY, parseGettingStarted, () => EMPTY_STATE)
  let state = read()
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }
  const write = (next: GettingStartedState) => {
    state = next
    writeJson(storage, GETTING_STARTED_KEY, next)
    notify()
  }
  const progress = (app: GettingStartedApp) => state.apps[app] ?? EMPTY_PROGRESS
  const setProgress = (app: GettingStartedApp, next: AppProgress) =>
    write({ ...state, apps: { ...state.apps, [app]: next } })

  const onStorage = (event: StorageEvent) => {
    if (event.key !== GETTING_STARTED_KEY && event.key !== null) return
    state = read()
    notify()
  }
  return {
    current: () => state,
    progress,
    subscribe(listener) {
      if (listeners.size === 0 && watchOtherTabs) window.addEventListener('storage', onStorage)
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0 && watchOtherTabs) window.removeEventListener('storage', onStorage)
      }
    },
    latch(app, keys) {
      const current = progress(app)
      const added = keys.filter((key) => !current.done.includes(key))
      if (added.length === 0) return
      setProgress(app, { ...current, done: [...current.done, ...new Set(added)] })
    },
    dismiss(app) {
      const current = progress(app)
      if (current.dismissedAt) return
      setProgress(app, { ...current, dismissedAt: now().toISOString() })
    },
    showAgain(app) {
      const current = progress(app)
      if (!current.dismissedAt) return
      setProgress(app, { ...current, dismissedAt: null })
    },
    rememberSample(id) {
      if (state.samples.includes(id)) return
      write({ ...state, samples: [...state.samples, id] })
    },
    isSample: (id) => state.samples.includes(id),
  }
}

let shared: GettingStartedStore | null = null

/** The page's one store (every app on the page shares it). */
export function gettingStartedStore(): GettingStartedStore {
  shared ??= createGettingStartedStore()
  return shared
}

/**
 * Latches the steps of `app` that running `actionId` completes (steps without `doneWhen`). Call it
 * from the app's action dispatcher, so an action counts wherever it is run from.
 */
export function noteGettingStartedAction(
  app: GettingStartedApp,
  actionId: string,
  store: GettingStartedStore = gettingStartedStore(),
): void {
  const catalog = gettingStartedCatalog(app)
  if (catalog) store.latch(app, stepsDoneByAction(catalog, actionId))
}

/** Marks every step of `app`'s catalog done (Mark all as complete). */
export function completeAllGettingStarted(
  app: GettingStartedApp,
  store: GettingStartedStore = gettingStartedStore(),
): void {
  const catalog = gettingStartedCatalog(app)
  if (catalog)
    store.latch(
      app,
      catalog.steps.map((step) => step.key),
    )
}

// ── Open requests (Help › Getting started) ──────────────────────────────────

const openListeners = new Set<(app: GettingStartedApp) => void>()

/**
 * Help › Getting started (G1): shows a dismissed list again and asks the app's status bar chip to
 * open its popover. Not saved.
 */
export function showGettingStarted(
  app: GettingStartedApp,
  store: GettingStartedStore = gettingStartedStore(),
): void {
  store.showAgain(app)
  for (const listener of openListeners) listener(app)
}

/** Calls `listener` with the app on every `showGettingStarted`; returns the unsubscribe. */
export function subscribeShowGettingStarted(
  listener: (app: GettingStartedApp) => void,
): () => void {
  openListeners.add(listener)
  return () => openListeners.delete(listener)
}

/** The app whose list the home screen asked for, while that app's chip has not shown it. */
let pendingShow: GettingStartedApp | null = null

/**
 * The home screen's Getting started line: `showGettingStarted` for an app that may mount only after
 * the request (the router opens it next), whose status bar chip then opens its popover when it
 * mounts (`takePendingGettingStarted`).
 */
export function showGettingStartedOnOpen(
  app: GettingStartedApp,
  store: GettingStartedStore = gettingStartedStore(),
): void {
  pendingShow = app
  showGettingStarted(app, store)
}

/** Whether the home screen asked for `app`'s list and it was not shown yet; true once. */
export function takePendingGettingStarted(app: GettingStartedApp): boolean {
  if (pendingShow !== app) return false
  pendingShow = null
  return true
}

// ── Sample requests ─────────────────────────────────────

const sampleRequests = new Set<GettingStartedApp>()
const sampleListeners = new Set<() => void>()

/**
 * Asks `app` to open its sample (the home screen's New › Open sample): the app takes it once it is
 * ready (`takeSampleRequest`), when it mounts or when it hears of it (`onSampleRequest`). Not saved.
 */
export function askOpenSample(app: GettingStartedApp): void {
  sampleRequests.add(app)
  setSampleOpening(app, true)
  for (const listener of [...sampleListeners]) listener()
}

/** Whether a sample of `app` was asked for; true once. */
export function takeSampleRequest(app: GettingStartedApp): boolean {
  return sampleRequests.delete(app)
}

/** Calls `listener` on every `askOpenSample`; returns the unsubscribe. */
export function onSampleRequest(listener: () => void): () => void {
  sampleListeners.add(listener)
  return () => {
    sampleListeners.delete(listener)
  }
}

/** The apps whose sample is asked for or being made, until it shows (`endSampleOpening`). */
const openingSamples = new Set<GettingStartedApp>()
const openingListeners = new Set<() => void>()
const APP_OF_KIND: Readonly<Record<string, GettingStartedApp>> = {
  design: 'design',
  pdf: 'pdf',
  estimate: 'estimator',
}
/** How long an opened sample may take to be drawn, ms. */
const SAMPLE_SHOWN_MS = 5_000
function setSampleOpening(app: GettingStartedApp | undefined, opening: boolean): void {
  if (!app || openingSamples.has(app) === opening) return
  if (opening) openingSamples.add(app)
  else openingSamples.delete(app)
  for (const listener of [...openingListeners]) listener()
}
/** Whether `app`'s sample is on its way: its start page says so instead of showing itself. */
export const sampleOpening = (app: GettingStartedApp): boolean => openingSamples.has(app)
/** The start page went (the sample shows), or waited long enough. */
export const endSampleOpening = (app: GettingStartedApp): void => setSampleOpening(app, false)
export function subscribeSampleOpening(listener: () => void): () => void {
  openingListeners.add(listener)
  return () => {
    openingListeners.delete(listener)
  }
}

// ── Samples (G3, G8) ─────────────────────────────────────────────────────────

/**
 * Open sample: opens the sample of `kind` already in the library (a remembered id, not in the
 * Trash), or creates one with `create`, remembers its id and opens it. Resolves with the id opened.
 */
export async function openSample({
  kind,
  entries,
  create,
  open,
  store = gettingStartedStore(),
}: {
  /** The library kind of this app's sample (`design`, `pdf`, `estimate`). */
  kind: string
  /** The current library entries (with samples: this is where the copy is found). */
  entries: readonly SignalEntry[]
  /** Creates the sample in the library from its bundled file; resolves with its library id. */
  create: () => Promise<string>
  open: (id: string) => void | Promise<void>
  store?: GettingStartedStore
}): Promise<string> {
  const app = APP_OF_KIND[kind]
  setSampleOpening(app, true)
  try {
    const existing = entries.find(
      (entry) => entry.kind === kind && !entry.trashed && store.isSample(entry.id),
    )
    const id = existing?.id ?? (await create())
    if (!existing) store.rememberSample(id)
    await open(id)
    // With another document open no start page was there to end it.
    setTimeout(() => setSampleOpening(app, false), SAMPLE_SHOWN_MS)
    return id
  } catch (error) {
    setSampleOpening(app, false)
    throw error
  }
}
