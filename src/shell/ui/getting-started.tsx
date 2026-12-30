/**
 * Getting started on screen (after AuxxAI's `getting-started-group.tsx` and
 * `getting-started-step.tsx`): the list with its count, ⋯ menu (Mark all as complete, Dismiss),
 * progress bar in the selection blue, one row per step with its icon tile (a done row struck
 * through with a blue check) and the card of the active step (its description, its button and Learn
 * more).
 *
 * Nothing needs hover (UI style guide, Touch): clicking or focusing a row makes it the card's step,
 * and so does hovering it (the card is beside the rows; under them only at a phone's width). Enter
 * on a row runs it; the ⋯ menu is always shown.
 *
 * An app mounts `GettingStartedProvider` once (it latches the signals of the open document), then
 * places `GettingStartedColumn` in `WelcomeCard`'s `gettingStarted` slot and
 * `GettingStartedStatusChip` in its status bar. See `src/shell/getting-started/catalog.ts`.
 */
import { Check, CheckCheck, MoreHorizontal, Rocket, X } from 'lucide-react'
import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react'
import { Button } from '../../ui/components/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/components/popover'
import { cn } from '../../ui/lib/utils'
import {
  GETTING_STARTED_TITLE,
  type GettingStartedApp,
  type GettingStartedCatalog,
  type GettingStartedColor,
  type GettingStartedStep,
  type SignalEntry,
  gettingStartedCatalog,
  signalInput,
  stepsDoneBySignals,
  subscribeCatalogs,
} from '../getting-started/catalog'
import {
  completeAllGettingStarted,
  type GettingStartedStore,
  gettingStartedStore,
  subscribeShowGettingStarted,
  takePendingGettingStarted,
} from '../getting-started/store'
import { openTutorial, useTutorialRegistered } from '../getting-started/tutorials'
import { StatusBarItem } from './status-bar'

// ── State ────────────────────────────────────────────────────────────────────

export interface GettingStartedView<Doc = unknown> {
  readonly app: GettingStartedApp
  readonly title: string
  readonly steps: readonly { readonly step: GettingStartedStep<Doc>; readonly done: boolean }[]
  readonly done: number
  readonly total: number
  readonly dismissed: boolean
  readonly complete: boolean
  /** Neither dismissed nor complete, with steps (the welcome column and the chip show). */
  readonly visible: boolean
  /** Runs the step's action; a step without a signal is done by it. */
  runStep(step: GettingStartedStep<Doc>): void
  completeAll(): void
  dismiss(): void
}

/** What a list shows of the catalog and the saved progress (pure, for tests). */
export function gettingStartedView<Doc>(
  catalog: GettingStartedCatalog<Doc> | undefined,
  app: GettingStartedApp,
  store: GettingStartedStore,
  runAction: (actionId: string) => unknown,
): GettingStartedView<Doc> {
  const progress = store.progress(app)
  const doneKeys = new Set(progress.done)
  const steps = (catalog?.steps ?? []).map((step) => ({ step, done: doneKeys.has(step.key) }))
  const done = steps.filter((row) => row.done).length
  const total = steps.length
  const dismissed = progress.dismissedAt !== null
  const complete = total > 0 && done === total
  return {
    app,
    title: catalog?.title ?? GETTING_STARTED_TITLE,
    steps,
    done,
    total,
    dismissed,
    complete,
    visible: total > 0 && !dismissed && !complete,
    runStep(step) {
      // `false`: the action did not run (refused here), so a step without a signal stays open.
      if (runAction(step.actionId) !== false && !step.doneWhen) store.latch(app, [step.key])
    },
    completeAll: () => completeAllGettingStarted(app, store),
    dismiss: () => store.dismiss(app),
  }
}

const GettingStartedContext = createContext<GettingStartedView | null>(null)

export interface GettingStartedProviderProps<Doc> {
  app: GettingStartedApp
  /** The open document (already in memory); null when none is open. */
  document: Doc | null
  /** Its library id; null for a file outside the library or nothing open. */
  documentId: string | null
  /** The parsed library entries (`useLibraryEntries`); samples and the Trash are skipped here. */
  entries: readonly SignalEntry[]
  /**
   * Runs an `ActionDefinition` of the app by id (the step buttons). Returns `false` when it did not
   * run (unavailable now), so a step without a signal is not latched by its button.
   */
  runAction: (actionId: string) => unknown
  /** Tests: another store than the page's. */
  store?: GettingStartedStore
  children: ReactNode
}

/**
 * Whether the provider reads the steps' signals: not for a dismissed list, nor one whose every
 * signal step is done (each signal may walk the open design after every edit). Showing the list
 * again reads them.
 */
export function readsSignals(
  catalog: Pick<GettingStartedCatalog<never>, 'steps'>,
  progress: { dismissed: boolean; done: readonly string[] | undefined },
): boolean {
  if (progress.dismissed) return false
  return catalog.steps.some((step) => !!step.doneWhen && !progress.done?.includes(step.key))
}

/**
 * Getting started of one app: latches every step whose signal is true for the open document and
 * the entries (G6), and gives the list to `GettingStartedColumn`, `GettingStartedStatusChip` and
 * `useGettingStarted` below it.
 */
export function GettingStartedProvider<Doc>({
  app,
  document,
  documentId,
  entries,
  runAction,
  store = gettingStartedStore(),
  children,
}: GettingStartedProviderProps<Doc>) {
  const state = useSyncExternalStore(store.subscribe, store.current, store.current)
  const catalog = useSyncExternalStore(
    subscribeCatalogs,
    () => gettingStartedCatalog(app),
    () => gettingStartedCatalog(app),
  ) as GettingStartedCatalog<Doc> | undefined
  const done = state.apps[app]?.done
  const dismissed = !!state.apps[app]?.dismissedAt
  useEffect(() => {
    if (!catalog || !readsSignals(catalog, { dismissed, done })) return
    const input = signalInput({ document, documentId, entries }, state.samples)
    const keys = stepsDoneBySignals(catalog, input, done)
    if (keys.length > 0) store.latch(app, keys)
  }, [app, catalog, document, documentId, entries, state.samples, done, dismissed, store])
  // `state` is new after every change: the view follows it.
  const view = useMemo(
    () => gettingStartedView(catalog as GettingStartedCatalog | undefined, app, store, runAction),
    [catalog, app, store, runAction, state],
  )
  return <GettingStartedContext.Provider value={view}>{children}</GettingStartedContext.Provider>
}

/** The list of the nearest `GettingStartedProvider`; null outside one. */
export const useGettingStarted = (): GettingStartedView | null => useContext(GettingStartedContext)

// ── Parts ────────────────────────────────────────────────────────────────────

const TILE_COLORS: Record<GettingStartedColor, string> = {
  blue: 'bg-blue-500/15 text-blue-600 dark:text-blue-400',
  green: 'bg-green-500/15 text-green-700 dark:text-green-400',
  violet: 'bg-violet-500/15 text-violet-600 dark:text-violet-400',
  amber: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
  pink: 'bg-pink-500/15 text-pink-600 dark:text-pink-400',
  teal: 'bg-teal-500/15 text-teal-700 dark:text-teal-400',
  grey: 'bg-primary-200 text-muted-foreground',
}

/** A step's icon on its colored tile. */
function StepTile({ step, size = 'sm' }: { step: GettingStartedStep; size?: 'sm' | 'lg' }) {
  const Icon = step.icon
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex shrink-0 items-center justify-center',
        size === 'sm' ? 'size-5 rounded-md [&_svg]:size-3' : 'size-12 rounded-xl [&_svg]:size-6',
        TILE_COLORS[step.color],
      )}
    >
      <Icon />
    </span>
  )
}

/** The progress bar, filled in the selection blue (`--info`). */
function Progress({ done, total }: { done: number; total: number }) {
  return (
    <div
      role="progressbar"
      aria-label="Steps done"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      className="h-1 w-full overflow-hidden rounded-full bg-primary-200"
    >
      <div
        className="h-full rounded-full bg-info transition-[width] duration-300"
        style={{ width: `${total > 0 ? (done / total) * 100 : 0}%` }}
      />
    </div>
  )
}

/**
 * One step's card. Every step's card sits in the same grid cell (`StepCards`), so the cell takes
 * the tallest card's height and moving between rows changes nothing but which card shows.
 */
function StepCard({
  step,
  active,
  descriptionId,
  onRun,
}: {
  step: GettingStartedStep
  active: boolean
  descriptionId: string
  onRun: () => void
}) {
  const learnMore = useTutorialRegistered(step.tutorialId)
  return (
    <div
      className={cn('col-start-1 row-start-1 flex min-w-0 flex-col', !active && 'invisible')}
      data-slot="step-card"
      data-card-step={step.key}
      data-active={active || undefined}
      aria-hidden={active ? undefined : true}
      inert={!active}
    >
      <div className="flex min-h-20 flex-1 items-center justify-center rounded-lg bg-primary-100">
        <StepTile step={step} size="lg" />
      </div>
      <div className="mt-3 flex items-center gap-2">
        <StepTile step={step} />
        <span className="font-medium text-sm">{step.label}</span>
      </div>
      <div id={active ? descriptionId : undefined} className="mt-1 text-muted-foreground text-sm">
        {step.description}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="default" onClick={onRun}>
          {step.actionLabel}
        </Button>
        {learnMore && step.tutorialId && (
          <Button size="sm" variant="outline" onClick={() => openTutorial(step.tutorialId!)}>
            Learn more
          </Button>
        )}
      </div>
    </div>
  )
}

export interface GettingStartedListProps {
  /** After a step runs or the list is dismissed (the popover closes). */
  onAfterAction?: () => void
  className?: string
}

/** The list of the nearest provider: header, progress, rows and the active step's card. */
export function GettingStartedList({ onAfterAction, className }: GettingStartedListProps) {
  const view = useGettingStarted()
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const headingId = useId()
  const descriptionId = useId()
  if (!view || view.total === 0) return null
  const active =
    view.steps.find((row) => row.step.key === activeKey) ??
    view.steps.find((row) => !row.done) ??
    view.steps[0]
  const run = (step: GettingStartedStep) => {
    view.runStep(step)
    onAfterAction?.()
  }
  const onRowKey = (event: KeyboardEvent, step: GettingStartedStep) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    run(step)
  }
  return (
    <section
      aria-labelledby={headingId}
      data-slot="getting-started"
      className={cn('grid min-w-0 grid-cols-[minmax(0,15rem)_minmax(0,16rem)] gap-3', className)}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex h-7 items-center gap-2">
          <Rocket aria-hidden className="size-4 text-muted-foreground" />
          <div id={headingId} role="heading" aria-level={3} className="font-medium text-sm">
            {view.title}
          </div>
          <span className="ms-auto text-muted-foreground text-xs tabular-nums">
            {view.done}/{view.total}
          </span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-xs" aria-label={`${view.title} options`}>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => view.completeAll()}>
                <CheckCheck />
                Mark all as complete
              </DropdownMenuItem>
              <DropdownMenuItem
                title="Show it again from Help › Getting started"
                onSelect={() => {
                  view.dismiss()
                  onAfterAction?.()
                }}
              >
                <X />
                Dismiss
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div className="pb-1">
          <Progress done={view.done} total={view.total} />
        </div>
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
          {view.steps.map(({ step, done }) => {
            const isActive = step.key === active?.step.key
            return (
              <li key={step.key}>
                <button
                  type="button"
                  data-step={step.key}
                  data-active={isActive || undefined}
                  data-done={done || undefined}
                  aria-current={isActive || undefined}
                  aria-describedby={isActive ? descriptionId : undefined}
                  aria-keyshortcuts="Enter"
                  className={cn(
                    'flex h-7 w-full cursor-pointer items-center gap-2 rounded-lg px-1.5 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none',
                    isActive && 'bg-accent',
                  )}
                  onClick={() => setActiveKey(step.key)}
                  onMouseEnter={() => setActiveKey(step.key)}
                  onFocus={() => setActiveKey(step.key)}
                  onKeyDown={(event) => onRowKey(event, step)}
                >
                  <StepTile step={step} />
                  <span
                    className={cn(
                      'min-w-0 flex-1 truncate',
                      done && 'text-muted-foreground line-through',
                    )}
                  >
                    {step.label}
                  </span>
                  {done && (
                    <span
                      role="img"
                      aria-label="Done"
                      className="ms-auto flex size-4 shrink-0 items-center justify-center rounded-full border border-blue-800 bg-info"
                    >
                      <Check className="size-2.5 text-white" strokeWidth={4} />
                    </span>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      </div>
      <div className="grid min-w-0" data-slot="step-cards">
        {view.steps.map(({ step }) => (
          <StepCard
            key={step.key}
            step={step}
            active={step.key === active?.step.key}
            descriptionId={descriptionId}
            onRun={() => run(step)}
          />
        ))}
      </div>
    </section>
  )
}

/**
 * The start page's Getting started tab (`WelcomeCard`'s `gettingStarted`): the list while it is
 * neither dismissed nor complete, its step beside the rows where there is room.
 */
export function GettingStartedColumn() {
  const view = useGettingStarted()
  if (!view?.visible) return null
  return (
    <div className="welcome-getting-started @container flex min-w-0 flex-1 flex-col p-4">
      <GettingStartedList className="grid-cols-1 gap-x-6 @min-[360px]:grid-cols-2" />
    </div>
  )
}

/**
 * The status bar chip (G1): "Getting started 2/5" while the list is neither dismissed nor
 * complete, opening the list in a popover; Help › Getting started (`showGettingStarted`) opens it
 * too, then also when complete.
 */
export function GettingStartedStatusChip() {
  const view = useGettingStarted()
  const [open, setOpen] = useState(false)
  const app = view?.app
  useEffect(() => {
    // Asked for by the home screen before this chip mounted.
    if (app && takePendingGettingStarted(app)) setOpen(true)
    return subscribeShowGettingStarted((shown) => {
      if (shown !== app) return
      takePendingGettingStarted(shown)
      setOpen(true)
    })
  }, [app])
  if (!view || view.total === 0 || (!view.visible && !open)) return null
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <StatusBarItem className="getting-started-chip" aria-label={view.title}>
          <Rocket aria-hidden className="size-3" />
          <span>{view.title}</span>
          <span className="tabular-nums opacity-70">
            {view.done}/{view.total}
          </span>
        </StatusBarItem>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-auto p-3">
        <GettingStartedList onAfterAction={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  )
}
