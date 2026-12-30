/**
 * The background work card's state, React-free: its rows (intake's jobs and what `setBackgroundRow`
 * reports), its phase, and the rules that move it.
 *
 * - **Phases** (after AuxxAI's `sync-dock-store`): `floating`, `docking` (flying in), `docked`,
 *   `undocking` (flying out). Only the resting phases are saved, per window for the session (FLT9):
 *   a reload during work that resumes keeps a docked card docked, a new session floats. A saved dock
 *   whose work ended before the reload is void: the next rows that are no resume float (FLT12).
 * - **Docked form** (FLT17, FLT18): the rail's icon where a rail is drawn, else a pill. A rail that
 *   comes or goes while docked changes the form, not the phase.
 * - **Pop-out** (FLT8): `backgroundPopsOut`.
 * - **Ending** (FLT16, FLT25): floating with everything done and nothing asking, the card closes
 *   after `PANEL_LINGER_MS`; docked, the icon shows its check for `DOCKED_CHECK_MS`. What asks stays
 *   until a person closes it. Closing clears what ended (the card fades first).
 *
 * The card, rail icon and pill subscribe. The jobs are page-wide, so any project's rail shows them.
 */
import { FLOATING_FADE_MS } from '../floating/motion'
import { type IntakeJob, type IntakeJobs, intakeJobs } from '../project-intake/intake-progress'
import {
  type BackgroundEnding,
  type BackgroundRow,
  backgroundEnding,
  backgroundPopsOut,
  backgroundRows,
  backgroundShare,
  backgroundTitle,
  backgroundToastLift,
  backgroundTooltip,
  DOCKED_CHECK_MS,
  inArrivalOrder,
  PANEL_LINGER_MS,
  rowAsks,
  rowGoesOn,
  rowResumes,
  rowStays,
} from './rows'

export type BackgroundWorkPhase = 'floating' | 'docking' | 'docked' | 'undocking'

export interface BackgroundWorkSnapshot {
  phase: BackgroundWorkPhase
  rows: readonly BackgroundRow[]
  jobs: readonly IntakeJob[]
  title: string
  ending: BackgroundEnding
  /** The overall share, 0 to 1; null: not known. */
  share: number | null
  tooltip: string
  /** Something ended asking to be looked at: the icon's dot. */
  attention: boolean
  /** A rail is drawn: docked is its icon, else the pill. */
  rail: boolean
  /** The card is fading away; its rows clear next. */
  closing: boolean
  /** Counts the bobs asked for (a failure arriving while it floats, FLT26). */
  bobs: number
}

/** A line of the work going on, lent by what knows it (`backgroundWorkText`, the PDF app's). */
export interface BackgroundWorkLine {
  text(): string | null
  subscribe(listener: () => void): () => void
}

export interface BackgroundWorkStore {
  snapshot(): BackgroundWorkSnapshot
  subscribe(listener: () => void): () => void
  /** Adds or updates a row by its id; a new one goes to the end of the list. */
  setRow(row: BackgroundRow): void
  removeRow(id: string): void
  /** ✕ while work runs: flies into the rail or shrinks to the pill (FLT16). */
  dock(): void
  /** The icon's or pill's click, or a pop-out: flies back to the saved place (FLT17). */
  undock(): void
  /** A flight ended. Does nothing outside one, so it is safe to call twice. */
  settle(): void
  /** ✕ with everything finished: fades, then clears what ended (FLT16). */
  close(): void
  /** A rail is drawn from now on; returns the take-back (`BackgroundWorkRailButton`). */
  registerRail(): () => void
  lendLine(line: BackgroundWorkLine): () => void
  /** The card's box at rest in window px (null: none shown), for the toasts (FLT20). */
  setCardBox(
    box: { left: number; top: number; width: number; height: number } | null,
    window: { width: number; height: number },
  ): void
  toastLift(): number | null
  subscribeToastLift(listener: () => void): () => void
}

type SavedPhase = Pick<Storage, 'getItem' | 'setItem'> | null

const DOCK_KEY = 'auxx:background-work-dock'

const sessionStore = (): SavedPhase => {
  try {
    return globalThis.sessionStorage ?? null
  } catch {
    return null
  }
}

export interface BackgroundWorkDeps {
  jobs: Pick<IntakeJobs, 'snapshot' | 'subscribe' | 'clearEnded'>
  storage: SavedPhase
  now: () => number
}

export function createBackgroundWork(deps: BackgroundWorkDeps): BackgroundWorkStore {
  const { jobs, storage, now } = deps
  const readPhase = (): BackgroundWorkPhase => {
    try {
      return storage?.getItem(DOCK_KEY) === 'docked' ? 'docked' : 'floating'
    } catch {
      return 'floating'
    }
  }
  /** Saved as where a flight ends, so a reload mid-flight lands there. */
  const savePhase = () => {
    try {
      storage?.setItem(DOCK_KEY, phase === 'docked' || phase === 'docking' ? 'docked' : 'floating')
    } catch {
      // Not saved: the session goes on.
    }
  }
  let phase = readPhase()
  /** A dock read from the session, no row met yet: real only if a resume's rows come first (FLT9). */
  let restoredDock = phase === 'docked'
  let others: readonly BackgroundRow[] = []
  let seen: readonly string[] = []
  let rails = 0
  let closing = false
  let bobs = 0
  let hadRows = false
  /** The row ids at dock time; null: docked by a reload, nothing known. */
  let known: ReadonlySet<string> | null = null
  const knownFailures = new Set<string>()
  /** The rows of the last sync, to tell one that just arrived. */
  let present: ReadonlySet<string> = new Set()
  let line: BackgroundWorkLine | null = null
  let lift: number | null = null

  const listeners = new Set<() => void>()
  const liftListeners = new Set<() => void>()

  type Timer = { kind: 'linger' | 'check' | 'close'; handle: ReturnType<typeof setTimeout> }
  let timer: Timer | null = null
  const stopTimer = () => {
    if (timer) clearTimeout(timer.handle)
    timer = null
  }
  const startTimer = (kind: Timer['kind'], ms: number, run: () => void) => {
    if (timer?.kind === kind) return
    stopTimer()
    timer = {
      kind,
      handle: setTimeout(() => {
        timer = null
        run()
      }, ms),
    }
  }

  const build = (): BackgroundWorkSnapshot => {
    const heldJobs = jobs.snapshot()
    const ordered = inArrivalOrder(backgroundRows(heldJobs, others, now()), seen)
    seen = ordered.seen
    const { rows } = ordered
    const title = backgroundTitle(heldJobs, rows)
    return {
      phase,
      rows,
      jobs: heldJobs,
      title,
      ending: backgroundEnding(rows),
      share: backgroundShare(rows),
      tooltip: backgroundTooltip(rows, title, line?.text() ?? null),
      attention: rows.some(rowAsks),
      rail: rails > 0,
      closing,
      bobs,
    }
  }
  let current = build()

  const clearEnded = () => {
    others = others.filter(rowGoesOn)
    closing = false
    stopTimer()
    jobs.clearEnded()
    // A store with nothing ended hears nothing from the jobs.
    sync()
  }

  const sync = () => {
    const next = build()
    const { rows, ending } = next
    if (!rows.length) {
      stopTimer()
      closing = false
      present = new Set()
      if (hadRows) {
        hadRows = false
        phase = 'floating'
        known = null
        knownFailures.clear()
        savePhase()
      }
      publish()
      return
    }
    hadRows = true
    if (restoredDock) {
      restoredDock = false
      if (!rows.some(rowResumes)) {
        phase = 'floating'
        known = null
        savePhase()
      }
    }
    // An old failure a resume lists again was told before the reload: no pop-out, no bob.
    for (const row of rows)
      if (row.quiet && row.state === 'failed' && !present.has(row.id)) knownFailures.add(row.id)
    // Waiting for its turn again, after Try again: a second failure is told like the first.
    for (const row of rows) if (row.state === 'waiting') knownFailures.delete(row.id)
    present = new Set(rows.map((row) => row.id))
    if (closing && ending !== 'finished' && ending !== 'attention') {
      closing = false
      stopTimer()
    }
    const failures = rows.filter((row) => row.state === 'failed')
    // Mid-flight a failure waits: the sync of `settle` pops it out or bobs.
    const resting = phase === 'docked' || phase === 'floating'
    if (phase === 'docked' && backgroundPopsOut(rows, known, knownFailures)) {
      phase = 'undocking'
      known = null
      savePhase()
    } else if (phase === 'floating' && failures.some((row) => !knownFailures.has(row.id))) {
      bobs += 1
    }
    if (resting) for (const row of failures) knownFailures.add(row.id)
    if (!closing) {
      const stays = rows.some(rowStays)
      if (ending === 'finished' && !stays && phase === 'floating')
        startTimer('linger', PANEL_LINGER_MS, close)
      else if (ending === 'finished' && !stays && phase === 'docked')
        startTimer('check', DOCKED_CHECK_MS, clearEnded)
      else stopTimer()
    }
    publish()
  }
  const publish = () => {
    current = build()
    for (const listener of listeners) listener()
  }

  const close = () => {
    if (closing) return
    closing = true
    stopTimer()
    startTimer('close', FLOATING_FADE_MS, clearEnded)
    publish()
  }

  jobs.subscribe(sync)
  let stopLine: (() => void) | null = null

  return {
    snapshot: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    setRow(row) {
      others = others.some((each) => each.id === row.id)
        ? others.map((each) => (each.id === row.id ? row : each))
        : [...others, row]
      sync()
    },
    removeRow(id) {
      if (!others.some((row) => row.id === id)) return
      others = others.filter((row) => row.id !== id)
      sync()
    },
    dock() {
      if (phase !== 'floating') return
      phase = 'docking'
      known = new Set(current.rows.map((row) => row.id))
      savePhase()
      sync()
    },
    undock() {
      if (phase !== 'docked') return
      phase = 'undocking'
      known = null
      savePhase()
      sync()
    },
    settle() {
      if (phase === 'docking') phase = 'docked'
      else if (phase === 'undocking') phase = 'floating'
      else return
      sync()
    },
    close,
    registerRail() {
      rails += 1
      publish()
      return () => {
        rails -= 1
        publish()
      }
    },
    lendLine(lent) {
      stopLine?.()
      line = lent
      stopLine = lent.subscribe(publish)
      publish()
      return () => {
        if (line !== lent) return
        stopLine?.()
        stopLine = null
        line = null
        publish()
      }
    },
    setCardBox(box, window) {
      const next = box ? backgroundToastLift(box, window) : null
      if (next === lift) return
      lift = next
      for (const listener of liftListeners) listener()
    },
    toastLift: () => lift,
    subscribeToastLift(listener) {
      liftListeners.add(listener)
      return () => liftListeners.delete(listener)
    },
  }
}

/** The page's one card. */
export const backgroundWork: BackgroundWorkStore = createBackgroundWork({
  jobs: intakeJobs,
  storage: sessionStore(),
  now: Date.now,
})

/** Reports a row of the card, or updates it (`BackgroundRow`). */
export const setBackgroundRow = (row: BackgroundRow): void => backgroundWork.setRow(row)
export const removeBackgroundRow = (id: string): void => backgroundWork.removeRow(id)
/** Lends the line the rail icon's tooltip reads (FLT17). */
export const lendBackgroundWorkLine = (line: BackgroundWorkLine): (() => void) =>
  backgroundWork.lendLine(line)
