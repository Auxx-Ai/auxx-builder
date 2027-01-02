/**
 * The background work card: a plain solid card on the shared floating surface, with one row per
 * job. Dragged by its header anywhere in the room below the ribbon, over the panels; default bottom
 * right; a corner snap on the drop; its place saved per person. Its room is `z-40`, later in the
 * body than the ordinary panels' `z-40`: over them, under dialogs (`z-50`, FLT19) and under the
 * Agent, docked or floating (`z-[41]`, FLT21).
 *
 * The diagonal arrow while work runs flies it into the rail icon, or shrinks it to a pill where
 * there is no rail (FLT16, FLT18), its content crossfading to the compact face; the work goes on. ✕
 * when all is finished closes and clears. The trash takes the work back (FLT28). A flight with no
 * target, or under reduced motion, is a fade.
 */
import { ArrowDownLeft, Check, ChevronDown, ChevronUp, Circle, Trash2, X } from 'lucide-react'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { createPortal } from 'react-dom'
import { ownerWindow } from '../../app-windows/owner'
import { intakeIssueRemover, subscribeIntakeIssueRemovers } from '../../platform/project-intake'
import { Button } from '../components/button'
import { IconButton } from '../components/icon-button'
import { ProgressBar } from '../components/progress-bar'
import { ScrollArea } from '../components/scroll-area'
import { toast } from '../components/sonner'
import { Spinner } from '../components/spinner'
import { useConfirm } from '../hooks/use-confirm'
import type { FloatingPlacement } from '../floating-panel-placement'
import { isFloatingFlight } from '../floating/flight'
import {
  FLOATING_FACE_IN_DELAY_MS,
  FLOATING_FACE_OUT_MS,
  FLOATING_FADE_MS,
  prefersFloatingReducedMotion,
} from '../floating/motion'
import {
  FLOATING_SURFACE_CLASS,
  type FloatingClientRect,
  useFloatingSurface,
} from '../floating/use-floating-surface'
import { cn } from '../lib/utils'
import { intakeJobs } from '../project-intake/intake-progress'
import { cancelRunningIntakes, IntakeJobRow } from '../project-intake/intake-ui'
import { BackgroundWorkDot, BackgroundWorkGlyph } from './background-work-glyph'
import {
  saveBackgroundPlacement,
  sameBackgroundPlacement,
  savedBackgroundPlacement,
} from './placement'
import {
  backgroundCancels,
  type BackgroundCancelScope,
  backgroundDiscard,
  type BackgroundRow,
  type BackgroundRowAction,
  type BackgroundRowStep,
  rowRuns,
} from './rows'
import {
  backgroundWork,
  type BackgroundWorkSnapshot,
  removeBackgroundRow,
  setBackgroundRow,
} from './store'
import { useBackgroundWork } from './use-background-work'

// The spec drives the card with seeded jobs and rows, as a person's browser never can.
if (globalThis.navigator?.webdriver) {
  ;(globalThis as { __auxxBackgroundWork?: unknown }).__auxxBackgroundWork = {
    jobs: intakeJobs,
    setRow: setBackgroundRow,
    removeRow: removeBackgroundRow,
    toast: (text: string) => toast(text),
  }
}

/** The pill at rest (FLT18): the compact face with its title. */
const PILL_SIZE = Object.freeze({ width: 216, height: 32 })
const PILL_RADIUS = 16
/** A press that moves less than this is the pill's click, px. */
const PILL_CLICK_SLOP = 4

const faceTransition = (shown: boolean) =>
  shown
    ? `opacity ${FLOATING_FACE_OUT_MS}ms ease-out ${FLOATING_FACE_IN_DELAY_MS}ms`
    : `opacity ${FLOATING_FACE_OUT_MS}ms ease-out`

const fade = (element: HTMLElement, from: number, to: number) =>
  element.animate([{ opacity: from }, { opacity: to }], {
    duration: FLOATING_FADE_MS,
    easing: 'ease-out',
    fill: 'both',
  })

const fadeIn = (element: HTMLElement) => {
  const coming = fade(element, 0, 1)
  coming.onfinish = () => coming.cancel()
}

/** A row's steps: check, spinner or empty circle. */
function RowSteps({ steps }: { steps: readonly BackgroundRowStep[] }) {
  return (
    <ol className="flex flex-col gap-1 px-1 py-1">
      {steps.map((step) => (
        <li
          key={step.label}
          data-background-step={step.state}
          className={cn(
            'flex items-center gap-2',
            step.state === 'waiting' && 'text-muted-foreground',
          )}
        >
          <span className="flex size-3.5 shrink-0 items-center justify-center [&_svg]:size-3.5">
            {step.state === 'done' ? (
              <Check aria-hidden className="text-emerald-600" />
            ) : step.state === 'running' ? (
              <Spinner decorative />
            ) : (
              <Circle aria-hidden className="opacity-40" />
            )}
          </span>
          <span className="flex-1">{step.label}</span>
          {step.detail && <span className="text-muted-foreground tabular-nums">{step.detail}</span>}
        </li>
      ))}
    </ol>
  )
}

function RowActionButton({ action }: { action: BackgroundRowAction }) {
  return (
    <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={action.run}>
      {action.label}
    </Button>
  )
}

/**
 * A row that is not an intake job's: its label and buttons, bar, line, and its steps when open. The
 * bar is there for as long as it runs, its share known or not, so nothing shifts under it.
 */
function BackgroundRowView({
  row,
  open,
  onToggle,
}: {
  row: BackgroundRow
  open: boolean
  onToggle(): void
}) {
  const placed = (place: NonNullable<BackgroundRowAction['place']>) =>
    row.actions?.filter((action) => (action.place ?? 'row') === place) ?? []
  const stepActions = placed('steps')
  return (
    <li
      className="flex flex-col gap-0.5 px-3 py-2"
      data-background-row={row.kind}
      data-background-state={row.state}
    >
      <div className="flex min-h-6 min-w-0 items-center gap-1">
        <span className="min-w-0 flex-1 truncate font-medium" title={row.label}>
          {row.label}
        </span>
        {placed('row').map((action) => (
          <RowActionButton key={action.label} action={action} />
        ))}
        {row.steps && (
          <IconButton
            variant="ghost"
            size="icon-xs"
            label={open ? 'Hide details' : 'Show details'}
            aria-expanded={open}
            onClick={onToggle}
          >
            {open ? <ChevronUp /> : <ChevronDown />}
          </IconButton>
        )}
        {placed('remove').map((action) => (
          <IconButton
            key={action.label}
            variant="ghost"
            size="icon-xs"
            label={action.label}
            onClick={action.run}
          >
            <X />
          </IconButton>
        ))}
      </div>
      {rowRuns(row) && <ProgressBar label={row.label} value={row.share} />}
      {row.line && (
        <span
          className={cn(
            'break-words text-muted-foreground tabular-nums',
            row.state === 'attention' && 'text-(--severity-warning-fg)',
            row.state === 'failed' && 'text-destructive',
          )}
        >
          {row.line}
        </span>
      )}
      {row.files && (
        <ul className="mt-1 flex flex-col gap-1 border-l border-border pl-2">
          {row.files.map((file) => (
            <li key={file.name} className="flex min-w-0 flex-col" data-background-file>
              <span className="truncate" title={file.name}>
                {file.name}
              </span>
              <span className="break-words text-muted-foreground">{file.line}</span>
            </li>
          ))}
        </ul>
      )}
      {open && row.steps && (
        <>
          <RowSteps steps={row.steps} />
          {stepActions.length > 0 && (
            <div className="flex justify-end gap-1">
              {stepActions.map((action) => (
                <RowActionButton key={action.label} action={action} />
              ))}
            </div>
          )}
        </>
      )}
    </li>
  )
}

function BackgroundRows({
  work,
  open,
  onToggle,
}: {
  work: BackgroundWorkSnapshot
  open: ReadonlySet<string>
  onToggle(id: string): void
}) {
  const jobs = new Map(work.jobs.map((job) => [job.id, job]))
  return (
    <ScrollArea viewportClassName="max-h-72">
      <ol className="flex flex-col divide-y divide-border">
        {work.rows.map((row) => {
          const job = row.kind === 'intake' ? jobs.get(row.id) : undefined
          return job ? (
            <IntakeJobRow key={row.id} job={job} />
          ) : (
            <BackgroundRowView
              key={row.id}
              row={row}
              open={open.has(row.id)}
              onToggle={() => onToggle(row.id)}
            />
          )
        })}
      </ol>
    </ScrollArea>
  )
}

/** The trash's tooltip and confirmation, by what it cancels. */
const CANCEL_TEXT: Readonly<
  Record<BackgroundCancelScope, { label: string; title: string; description: string }>
> = {
  sheets: {
    label: 'Cancel adding sheets',
    title: 'Cancel adding sheets?',
    description: 'PDFs not in yet will not be added. Sheets already added stay.',
  },
  revit: {
    label: 'Cancel importing',
    title: 'Cancel importing Revit files?',
    description: 'Files not imported yet will not be added. Files already imported stay.',
  },
  ifc: {
    label: 'Cancel importing',
    title: 'Cancel importing IFC files?',
    description: 'Files not imported yet will not be added. Files already imported stay.',
  },
  mixed: {
    label: 'Cancel background work',
    title: 'Cancel background work?',
    description: 'Files not finished yet will not be added. What was already added stays.',
  },
}

/** The header's trash (FLT28): shown only when there is something to take back. */
function DiscardButton({
  work,
  disabled,
  onCancel,
}: {
  work: BackgroundWorkSnapshot
  disabled: boolean
  onCancel(of: BackgroundCancelScope): void
}) {
  const discard = backgroundDiscard(work.jobs, work.rows)
  const projectId = discard?.kind === 'remove' ? discard.projectId : null
  // The PDF app with the project open lends it, as for the row's Remove added sheets….
  const remove = useSyncExternalStore(
    subscribeIntakeIssueRemovers,
    () => (projectId ? intakeIssueRemover(projectId) : null),
    () => null,
  )
  if (discard?.kind === 'cancel')
    return (
      <IconButton
        variant="ghost"
        size="icon-xs"
        label={CANCEL_TEXT[discard.of].label}
        data-background-work-discard="cancel"
        disabled={disabled}
        onClick={() => onCancel(discard.of)}
      >
        <Trash2 />
      </IconButton>
    )
  if (discard?.kind !== 'remove' || !remove) return null
  return (
    <IconButton
      variant="ghost"
      size="icon-xs"
      label="Remove added sheets…"
      data-background-work-discard="remove"
      disabled={disabled}
      onClick={() => remove(discard.issueId)}
    >
      <Trash2 />
    </IconButton>
  )
}

/** The compact face (FLT15): the rail icon's mark in a box of its size, then the pill's title. */
function CompactFace({ work, shown }: { work: BackgroundWorkSnapshot; shown: boolean }) {
  return (
    <div
      aria-hidden
      data-background-work-face="compact"
      className="pointer-events-none absolute inset-0 flex items-center overflow-hidden"
      style={{ opacity: shown ? 1 : 0, transition: faceTransition(shown) }}
    >
      <span className="relative flex size-7 shrink-0 items-center justify-center">
        <BackgroundWorkGlyph work={work} />
        {work.attention && <BackgroundWorkDot />}
      </span>
      <span className="min-w-0 flex-1 truncate pr-3 font-medium whitespace-nowrap">
        {work.title}
      </span>
    </div>
  )
}

export function BackgroundWorkCard({
  top,
  personId,
}: {
  /** Where the room starts in the window: under the ribbon, so the header stays reachable (FLT22). */
  top: number
  /** Whose place it is (FLT10). */
  personId: string
}) {
  const work = useBackgroundWork()
  const { phase, rail, rows } = work
  const pill = phase === 'docked' && !rail
  const shown = rows.length > 0 && (phase !== 'docked' || !rail)
  const [placed, setPlaced] = useState(() => ({
    personId,
    placement: savedBackgroundPlacement(personId),
  }))
  // The person became known: their place. A place of theirs is never replaced by this.
  if (placed.personId !== personId)
    setPlaced({ personId, placement: savedBackgroundPlacement(personId) })
  const { placement } = placed
  const surface = useFloatingSurface<HTMLElement>({
    placement,
    onPlace: (next: FloatingPlacement) => {
      saveBackgroundPlacement(personId, next)
      if (sameBackgroundPlacement(next, placement)) return false
      setPlaced({ personId, placement: next })
      return true
    },
    size: pill ? PILL_SIZE : null,
    gripEnabled: shown && phase !== 'docking',
    ...(pill ? { ignoreGrip: () => false } : {}),
  })
  // The rows showing their steps. Held here: the list goes away while the card is docked.
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(() => new Set())
  const toggleRow = (id: string) =>
    setOpenRows((now) => {
      const next = new Set(now)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const { box, motion, room, roomRef, surfaceRef } = surface
  const roomElement = useRef<HTMLElement | null>(null)
  const setRoom = useCallback(
    (element: HTMLElement | null) => {
      roomElement.current = element
      roomRef(element)
    },
    [roomRef],
  )
  const cardElement = useRef<HTMLElement | null>(null)
  const setCard = useCallback(
    (element: HTMLElement | null) => {
      cardElement.current = element
      surfaceRef(element)
    },
    [surfaceRef],
  )

  /** Where the docked form is: measured when a flight starts (the rail may be another by now). */
  const dockTarget = (): { rect: FloatingClientRect; radius: number } | null => {
    if (!rail) {
      const origin = roomElement.current?.getBoundingClientRect()
      if (!origin) return null
      const at = surface.boxFor(placement, PILL_SIZE)
      return {
        rect: {
          left: at.left + origin.left,
          top: at.top + origin.top,
          width: at.width,
          height: at.height,
        },
        radius: PILL_RADIUS,
      }
    }
    const win = ownerWindow(null)
    const target = win.document.querySelector<HTMLElement>('[data-background-work-rail]')
    const rect = target?.getBoundingClientRect()
    if (!target || !rect?.width || !rect.height) return null
    return {
      rect,
      radius: Number.parseFloat(win.getComputedStyle(target).borderTopLeftRadius) || 0,
    }
  }

  useLayoutEffect(() => {
    if (phase !== 'docking' && phase !== 'undocking') return
    const element = cardElement.current
    const settle = () => backgroundWork.settle()
    if (!element) {
      settle()
      return
    }
    const target = dockTarget()
    if (!target || prefersFloatingReducedMotion(element)) {
      if (phase === 'docking') {
        // A fade away; the form it docks to is shown when it ends.
        const away = fade(element, 1, 0)
        away.onfinish = () => {
          settle()
          away.cancel()
        }
        return () => away.cancel()
      }
      fadeIn(element)
      settle()
      return
    }
    if (phase === 'docking')
      surface.flyIn({ to: target.rect, targetRadius: target.radius, onFinish: settle })
    else surface.flyOut({ from: target.rect, targetRadius: target.radius, onFinish: settle })
  }, [phase])

  // Coming into being, and closing: a fade.
  const appeared = useRef(false)
  useLayoutEffect(() => {
    const element = cardElement.current
    if (shown && element && !appeared.current && phase === 'floating') fadeIn(element)
    appeared.current = shown
  }, [shown, phase])
  useLayoutEffect(() => {
    const element = cardElement.current
    if (!work.closing || !element) return
    const away = fade(element, 1, 0)
    return () => away.cancel()
  }, [work.closing])

  // A failure arriving while it floats (FLT26).
  const bobbed = useRef(work.bobs)
  useEffect(() => {
    if (bobbed.current === work.bobs) return
    bobbed.current = work.bobs
    if (phase === 'floating') surface.bob()
  }, [work.bobs])

  // The toasts' lift (FLT20): only from a card at rest, measured.
  const resting = shown && !work.closing && (phase === 'floating' || pill)
  const boxLeft = resting ? box.left : null
  const boxTop = resting ? box.top : null
  const boxWidth = resting ? box.width : null
  const boxHeight = resting ? box.height : null
  useLayoutEffect(() => {
    const win = ownerWindow(null)
    backgroundWork.setCardBox(
      boxLeft === null || boxTop === null || !boxWidth || !boxHeight
        ? null
        : { left: boxLeft, top: boxTop + top, width: boxWidth, height: boxHeight },
      { width: win.innerWidth, height: win.innerHeight },
    )
  }, [boxLeft, boxTop, boxWidth, boxHeight, top, room.width, room.height])

  // Kept out of the card, whose grip would hear the dialog's presses and which may close meanwhile.
  const [confirm, confirmDialog] = useConfirm()
  const cancelWork = async (of: BackgroundCancelScope) => {
    const { label, title, description } = CANCEL_TEXT[of]
    const sure = await confirm({
      title,
      description,
      confirmText: label,
      cancelText: 'Keep going',
      destructive: true,
    })
    if (!sure) return
    // As it is now: a PDF that got in while the dialog was open stays, as any other added.
    for (const action of backgroundCancels(backgroundWork.snapshot().rows)) action.run()
    cancelRunningIntakes()
  }

  const pressed = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  // Undocking starts on the compact face from its first paint, so the hand-off from the icon shows
  // nothing; the flight's frames take over from its layout effect.
  const compact =
    pill || (isFloatingFlight(motion) ? motion.face === 'target' : phase === 'undocking')
  const running = work.ending === 'running'
  const closeLabel = !running ? 'Close' : rail ? 'Move to rail' : 'Minimize'
  // The card is the main window's (FLT24).
  if (typeof document === 'undefined') return null
  return createPortal(
    <>
      {confirmDialog()}
      <div
        ref={setRoom}
        data-background-work-room=""
        className="pointer-events-none fixed inset-x-0 bottom-0 z-40"
        style={{ top }}
      >
        {shown && (
          <div
            ref={setCard}
            data-background-work-card={pill ? 'pill' : 'card'}
            data-background-work-phase={phase}
            data-placement={placement.corner ?? 'position'}
            className={cn(
              FLOATING_SURFACE_CLASS,
              'overflow-hidden bg-background text-xs text-foreground shadow-lg ring-1 ring-border',
              pill ? 'rounded-2xl' : 'w-[22rem] max-w-[calc(100vw-24px)] rounded-xl',
            )}
            {...surface.surfaceProps}
            style={{
              ...surface.surfaceProps.style,
              ...(work.closing ? { pointerEvents: 'none' as const } : {}),
            }}
          >
            {pill ? (
              <div
                role="button"
                tabIndex={0}
                aria-label={`Open card: ${work.title}`}
                title={work.tooltip}
                data-background-work-pill=""
                className="floating-grip absolute inset-0 rounded-[inherit] outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                {...surface.grip}
                onPointerDown={(event) => {
                  pressed.current = { x: event.clientX, y: event.clientY, moved: false }
                  surface.grip.onPointerDown(event)
                }}
                onPointerMove={(event) => {
                  const press = pressed.current
                  if (
                    press &&
                    Math.hypot(event.clientX - press.x, event.clientY - press.y) >= PILL_CLICK_SLOP
                  )
                    press.moved = true
                  surface.grip.onPointerMove(event)
                }}
                // A press without movement is a click (FLT18).
                onClick={() => {
                  if (!pressed.current?.moved) backgroundWork.undock()
                  pressed.current = null
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return
                  event.preventDefault()
                  backgroundWork.undock()
                }}
              />
            ) : (
              <section
                aria-label={work.title}
                data-testid="project-intake-progress"
                inert={compact || undefined}
                className="flex w-[22rem] max-w-[calc(100vw-24px)] flex-col"
                style={{ opacity: compact ? 0 : 1, transition: faceTransition(!compact) }}
              >
                <header
                  {...surface.grip}
                  data-background-work-grip=""
                  className="floating-grip flex items-center gap-2 border-b px-3 py-1.5"
                >
                  {/* No h2: the app's global rule would make it larger. */}
                  <div
                    role="heading"
                    aria-level={2}
                    className="min-w-0 flex-1 truncate font-medium"
                  >
                    {work.title}
                  </div>
                  <DiscardButton
                    work={work}
                    disabled={phase !== 'floating'}
                    onCancel={cancelWork}
                  />
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    label={closeLabel}
                    disabled={phase !== 'floating'}
                    onClick={() => (running ? backgroundWork.dock() : backgroundWork.close())}
                  >
                    {running ? <ArrowDownLeft /> : <X />}
                  </IconButton>
                </header>
                <BackgroundRows work={work} open={openRows} onToggle={toggleRow} />
              </section>
            )}
            <CompactFace work={work} shown={compact} />
          </div>
        )}
      </div>
    </>,
    ownerWindow(null).document.body,
  )
}
