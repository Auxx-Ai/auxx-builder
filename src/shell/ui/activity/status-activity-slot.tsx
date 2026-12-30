/**
 * Surface C of the activity indicator: a slot of one width at the status bar's end, empty or not,
 * with a spinner and the current task's name. Its popover lists the running tasks (name, detail,
 * progress, Cancel where the source allows one) and the last ended ones (a failure with its
 * message), with Clear. A polite live region says when a task the slot shows starts and ends.
 *
 * A lag the telemetry kept and the Performance window has not shown yet adds a small dot over the
 * slot's corner: absolute, so the slot keeps its width; pressing it opens the window (expanded,
 * never closing it: `openPerformance`), which marks the lags seen.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { activities, type ActivityTask } from '../../../activity/activity-store'
import {
  longTaskReadout,
  longTaskReadoutEnabled,
  longTaskReadoutText,
} from '../../../activity/long-task-readout'
import {
  memoryReadout,
  memoryReadoutEnabled,
  memoryReadoutText,
} from '../../../activity/memory-readout'
import { activityAnnouncements, activityFraction, currentActivity } from '../../../activity/scope'
import { Button } from '../../../ui/components/button'
import { Popover, PopoverContent, PopoverTrigger } from '../../../ui/components/popover'
import { ProgressBar } from '../../../ui/components/progress-bar'
import { Spinner } from '../../../ui/components/spinner'
import { recorderView, subscribeRecorder } from '../../../telemetry'
import {
  hasUnseenLags,
  openPerformance,
  subscribeLagsSeen,
} from '../performance/performance-request'
import {
  ACTIVITY_ACTION_LABELS,
  ACTIVITY_TEXT,
  activityAnnouncementText,
  activityLabel,
  activityLine,
  activityPercent,
  activityStateLabel,
} from './labels'
import { listPick, sameListPick, sameTaskLines, statusPick } from './selections'
import { useActivitySelection } from './use-activity'
import './activity.css'

export function StatusActivitySlot() {
  const tasks = useActivitySelection(statusPick, sameTaskLines)
  const current = currentActivity(tasks)
  const others = tasks.filter((task) => task.state === 'running').length - 1
  const [open, setOpen] = useState(false)
  const announcement = useAnnouncement(tasks)
  return (
    <div className="activity-slot relative" data-activity-surface="status">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="status-bar-item"
            aria-label={
              current ? `${ACTIVITY_TEXT.slot}: ${activityLine(current)}` : ACTIVITY_TEXT.slot
            }
            data-activity-current={current?.kind}
          >
            {current?.state === 'running' && <Spinner decorative />}
            {current && <span className="activity-slot-text">{activityLine(current)}</span>}
            {others > 0 && <span className="activity-slot-count">+{others}</span>}
          </button>
        </PopoverTrigger>
        <PopoverContent side="top" align="end" className="w-80 gap-3 p-3" data-activity-list="">
          <ActivityList onClose={() => setOpen(false)} />
        </PopoverContent>
      </Popover>
      <div className="sr-only" aria-live="polite" aria-atomic="true" data-activity-live="">
        {announcement}
      </div>
      <LagDot />
    </div>
  )
}

const subscribeLags = (listener: () => void) => {
  const offRecorder = subscribeRecorder(listener)
  const offSeen = subscribeLagsSeen(listener)
  return () => {
    offRecorder()
    offSeen()
  }
}
const unseenLags = () => hasUnseenLags(recorderView().lags)

/** This session's lags not yet seen in the Performance panel: a dot over the slot's corner. */
function LagDot() {
  const unseen = useSyncExternalStore(subscribeLags, unseenLags, () => false)
  if (!unseen) return null
  return (
    <button
      type="button"
      className="absolute top-0.5 right-0.5 flex size-3 items-center justify-center rounded-full"
      aria-label="New lags recorded: open Performance"
      title="New lags recorded. Open Performance."
      onClick={() => openPerformance()}
      data-testid="performance-lag-dot"
    >
      <span className="size-1.5 rounded-full bg-destructive" />
    </button>
  )
}

/** The live region's text: the latest starts and ends of the slot's tasks. */
function useAnnouncement(tasks: readonly ActivityTask[]): string {
  const previous = useRef<readonly ActivityTask[]>([])
  const [text, setText] = useState('')
  useEffect(() => {
    const said = activityAnnouncements(previous.current, tasks)
    previous.current = tasks
    if (said.length)
      setText(said.map(({ event, task }) => activityAnnouncementText(event, task)).join(' '))
  }, [tasks])
  return text
}

/** Mounted only while the popover is open; follows the running and recent tasks itself. */
function ActivityList({ onClose }: { onClose: () => void }) {
  const { running, recent } = useActivitySelection(listPick, sameListPick)
  // Cancel is called once (`ActivityStart.cancel`); the row waits for its source to end it.
  const [canceling, setCanceling] = useState<ReadonlySet<number>>(new Set())
  return (
    <>
      {running.length === 0 && recent.length === 0 && (
        <p className="text-xs text-muted-foreground">{ACTIVITY_TEXT.idle}</p>
      )}
      {running.length > 0 && (
        <section className="flex flex-col gap-2" aria-label={ACTIVITY_TEXT.running}>
          {running.map((task) => (
            <div key={task.id} className="flex flex-col gap-1" data-activity-task={task.kind}>
              <div className="flex items-center gap-2 text-xs">
                <span className="min-w-0 flex-1 truncate">
                  {activityLabel(task)}
                  {task.detail && <span className="text-muted-foreground"> · {task.detail}</span>}
                </span>
                <span className="text-muted-foreground tabular-nums">{activityPercent(task)}</span>
                {task.cancel && (
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={canceling.has(task.id)}
                    data-activity-cancel=""
                    onClick={() => {
                      setCanceling((current) => new Set(current).add(task.id))
                      task.cancel?.()
                    }}
                  >
                    {ACTIVITY_TEXT.cancel}
                  </Button>
                )}
              </div>
              <ProgressBar label={activityLabel(task)} value={activityFraction(task)} />
            </div>
          ))}
        </section>
      )}
      {recent.length > 0 && (
        <section className="flex flex-col gap-1" aria-label={ACTIVITY_TEXT.recent}>
          <div className="flex items-center text-xs font-medium text-muted-foreground">
            <span className="flex-1">{ACTIVITY_TEXT.recent}</span>
            <Button variant="ghost" size="xs" onClick={() => activities.clearRecent()}>
              {ACTIVITY_TEXT.clear}
            </Button>
          </div>
          {recent.map((task) => (
            <div key={task.id} className="flex flex-col text-xs" data-activity-ended={task.state}>
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate">
                  <span
                    className={
                      task.state === 'failed' ? 'text-destructive' : 'text-muted-foreground'
                    }
                  >
                    {activityStateLabel(task.state)}
                  </span>{' '}
                  {activityLabel(task)}
                  {task.detail && <span className="text-muted-foreground"> · {task.detail}</span>}
                </span>
                {task.action && (
                  <Button
                    variant="ghost"
                    size="xs"
                    data-activity-action={task.action.kind}
                    onClick={() => {
                      onClose()
                      task.action?.run()
                    }}
                  >
                    {ACTIVITY_ACTION_LABELS[task.action.kind]}
                  </Button>
                )}
              </div>
              {task.error && <span className="text-destructive">{task.error}</span>}
            </div>
          ))}
        </section>
      )}
      {memoryReadoutEnabled() && <MemoryReadoutRow />}
      {longTaskReadoutEnabled() && <LongTaskReadoutRow />}
    </>
  )
}

/** Development only: long tasks of the last seconds and the longest frame's top script. */
function LongTaskReadoutRow() {
  const summary = useSyncExternalStore(longTaskReadout.subscribe, longTaskReadout.snapshot)
  if (!summary) return null
  return (
    <p className="text-xs text-muted-foreground tabular-nums" data-long-task-readout="">
      {longTaskReadoutText(summary)}
    </p>
  )
}

/** Development only: JS heap and cache sizes, sampled while the popover is open. */
function MemoryReadoutRow() {
  const sample = useSyncExternalStore(memoryReadout.subscribe, memoryReadout.snapshot)
  if (!sample) return null
  return (
    <p className="text-xs text-muted-foreground tabular-nums" data-memory-readout="">
      {memoryReadoutText(sample)}
    </p>
  )
}
