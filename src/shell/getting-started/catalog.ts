/**
 * Getting started: the checklist of each app (decisions G1 to G12). The steps are code: each app
 * registers its own catalog from its own module, so the three app packages (`GS-3` design builder,
 * `GS-4` PDF app, `GS-5` Estimator) never edit the same file. Pure and React-free.
 *
 * ## API for an app (also in the plan, "API for GS-3 to GS-5")
 *
 * 1. **Catalog.** In the app's own module (for example `src/app/getting-started.ts`), at module
 *    load: `registerGettingStarted({ app: 'design', steps: [...] })`. Step keys are stable ids
 *    (saved in `done`); `actionId` is an `ActionDefinition.id` of the app's action list;
 *    `doneWhen(input)` reads the open document (`input.document`, typed by the catalog's `Doc`) and
 *    the library entries (`input.entries`); a step without `doneWhen` is done when its action runs.
 * 2. **Signals.** The app mounts `GettingStartedProvider` (`src/shell/ui/getting-started.tsx`) once
 *    around its welcome screen and editor with `app`, `input` (`signalInput(...)` of the open
 *    document, its library id and the library entries: samples are dropped there) and
 *    `runAction(actionId)`. The provider latches every step whose signal is true (G6).
 * 3. **Action-run steps.** The app's action dispatcher calls `noteGettingStartedAction(app, id)`
 *    (`store.ts`) after an action runs from a menu, the palette or a key, so "Export PDF" counts
 *    wherever it is run from.
 * 4. **Surfaces.** `GettingStartedColumn` in `WelcomeCard`'s `gettingStarted` slot; the
 *    `GettingStartedStatusChip` in the app's status bar; the Help action "Getting started" runs
 *    `showGettingStarted(app)` (`store.ts`), which shows a dismissed list again and opens the chip's
 *    popover.
 * 5. **Tutorials.** `registerTutorials([{ id: 'design.basics', app: 'design', title, component }])`
 *    (`tutorials.tsx`; `component` may be `lazy(...)`), `<TutorialHost app="design" />` mounted
 *    once, `openTutorial(id)` from the Help menu actions (`tutorialsFor(app)`) and Learn more.
 * 6. **Samples.** Open sample runs `openSample(...)` (`store.ts`): it opens the copy already in the
 *    library or creates one and remembers its id, so no signal counts it (G3, G8).
 */
import type { LucideIcon } from 'lucide-react'

/** The apps with a checklist (G5): one list per app, shown only in that app. */
export type GettingStartedApp = 'design' | 'pdf' | 'estimator'

/** A tutorial's id: the app and a name, for example `design.basics` or `pdf.measuring`. */
export type TutorialId = `${GettingStartedApp}.${string}`

/** The color of a step's icon tile: Tailwind palette pairs with light and dark values. */
export type GettingStartedColor = 'blue' | 'green' | 'violet' | 'amber' | 'pink' | 'teal' | 'grey'

/** What a signal reads of a library row (`LibraryEntry` fits; the shell does not import it). */
export interface SignalEntry {
  readonly id: string
  /** `design`, `pdf`, `estimate`, `cost-book`, `set`, … */
  readonly kind: string
  readonly trashed?: boolean
}

/**
 * What every signal reads (G6): the open document already in memory and the parsed library
 * entries, never the bodies of closed documents. Samples are left out of both (G8).
 */
export interface SignalInput<Doc = unknown> {
  /** The open document; null when none is open or the open one is a sample. */
  readonly document: Doc | null
  /** The library entries that are neither samples nor in the Trash. */
  readonly entries: readonly SignalEntry[]
}

export interface GettingStartedStep<Doc = unknown> {
  /** Stable id within the app's catalog (saved in the preference's `done`). */
  readonly key: string
  /** Imperative, sentence case: "Draw your first walls". */
  readonly label: string
  /** One sentence, shown in the step's card. */
  readonly description: string
  readonly icon: LucideIcon
  readonly color: GettingStartedColor
  /** The step's button: "Draw walls". */
  readonly actionLabel: string
  /** The `ActionDefinition.id` the step's button runs (through the provider's `runAction`). */
  readonly actionId: string
  /** Learn more opens this tutorial; absent or unregistered: no Learn more. */
  readonly tutorialId?: TutorialId
  /** True when the step is done; absent: done when its action runs. A throw counts as false. */
  readonly doneWhen?: (input: SignalInput<Doc>) => boolean
}

export interface GettingStartedCatalog<Doc = unknown> {
  readonly app: GettingStartedApp
  /** The list's title; default "Getting started". */
  readonly title?: string
  readonly steps: readonly GettingStartedStep<Doc>[]
}

export const GETTING_STARTED_TITLE = 'Getting started'

/** Problems of a catalog (empty when sound): no steps, duplicate or empty keys, a foreign tutorial. */
export function catalogProblems(catalog: GettingStartedCatalog<never>): string[] {
  const problems: string[] = []
  if (catalog.steps.length === 0) problems.push(`${catalog.app}: a catalog needs steps.`)
  const seen = new Set<string>()
  for (const step of catalog.steps) {
    if (!step.key.trim()) problems.push(`${catalog.app}: a step needs a key.`)
    if (seen.has(step.key)) problems.push(`${catalog.app}: step key "${step.key}" is used twice.`)
    seen.add(step.key)
    if (!step.actionId) problems.push(`${catalog.app}: step "${step.key}" needs an action.`)
    if (step.tutorialId && !step.tutorialId.startsWith(`${catalog.app}.`))
      problems.push(`${catalog.app}: step "${step.key}" opens another app's tutorial.`)
  }
  return problems
}

// ── Registry ─────────────────────────────────────────────────────────────────

const catalogs = new Map<GettingStartedApp, GettingStartedCatalog>()
const listeners = new Set<() => void>()

/**
 * Registers an app's catalog (replacing an earlier one of the app); returns the unregister, which
 * puts back the catalog it replaced (an app's catalog registers once, at module load, so a test's
 * stand-in catalog must not remove it for the files that share the worker). Throws on
 * `catalogProblems`, so a broken catalog fails its app's tests at once.
 */
export function registerGettingStarted<Doc>(catalog: GettingStartedCatalog<Doc>): () => void {
  const problems = catalogProblems(catalog as GettingStartedCatalog<never>)
  if (problems.length > 0) throw new Error(problems.join(' '))
  const stored = catalog as GettingStartedCatalog
  const replaced = catalogs.get(catalog.app)
  catalogs.set(catalog.app, stored)
  for (const listener of listeners) listener()
  return () => {
    if (catalogs.get(catalog.app) !== stored) return
    if (replaced) catalogs.set(catalog.app, replaced)
    else catalogs.delete(catalog.app)
    for (const listener of listeners) listener()
  }
}

/** The registered catalog of `app`, if any. */
export const gettingStartedCatalog = (app: GettingStartedApp): GettingStartedCatalog | undefined =>
  catalogs.get(app)

/** Calls `listener` when a catalog is registered or removed; returns the unsubscribe. */
export function subscribeCatalogs(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// ── Signals ──────────────────────────────────────────────────────────────────

/**
 * The `SignalInput` of an app's state: the open document unless it is a sample, the entries less
 * samples and the Trash.
 */
export function signalInput<Doc>(
  {
    document,
    documentId,
    entries,
  }: {
    document: Doc | null | undefined
    /** The open document's library id; null for a file outside the library or nothing open. */
    documentId: string | null | undefined
    entries: readonly SignalEntry[]
  },
  samples: readonly string[],
): SignalInput<Doc> {
  const sample = new Set(samples)
  return {
    document: document != null && !(documentId && sample.has(documentId)) ? document : null,
    entries: entries.filter((entry) => !entry.trashed && !sample.has(entry.id)),
  }
}

/** Keys of the steps not in `done` whose signal is true now (a throwing signal is false). */
export function stepsDoneBySignals<Doc>(
  catalog: GettingStartedCatalog<Doc>,
  input: SignalInput<Doc>,
  done: readonly string[] = [],
): string[] {
  const already = new Set(done)
  return catalog.steps
    .filter((step) => {
      if (already.has(step.key) || !step.doneWhen) return false
      try {
        return step.doneWhen(input)
      } catch {
        return false
      }
    })
    .map((step) => step.key)
}

/** Keys of the steps without a signal that running `actionId` completes. */
export const stepsDoneByAction = (catalog: GettingStartedCatalog<never>, actionId: string) =>
  catalog.steps
    .filter((step) => !step.doneWhen && step.actionId === actionId)
    .map((step) => step.key)
