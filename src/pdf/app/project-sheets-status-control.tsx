/**
 * A project's store status in the PDF app's status bar, as the hidden-sheet notes moved there:
 * until October 23 the sheets tab's floating bar (`ProjectSheetsBar`, removed by C5) showed it over
 * the bottom toolbar.
 *
 * - **`ProjectSheetsStatusControl`**, the active project tab's: one item naming the most pressing
 *   report (`projectSheetsStatusItem`: "3 sheets in conflict", "Setup in conflict", "Updating
 *   sheets 4 of 9"), a warning for conflicts and unreadable sheets, opening a popover with Keep
 *   mine / Take theirs per sheet in conflict and for a setup or register conflict, then the status
 *   lines (`projectSheetsStatus`: setup jobs, unreadable sheets, partial totals); and the
 *   after-work's quiet line beside it (`./background-status.ts`).
 * - **`ProjectSheetsReports`**, every project pane's, drawing nothing: background jobs that did not
 *   reach every sheet (`watchJobFailures`) and a refused Undo or Redo of a register step (IO21,
 *   `historyRefusal`) as toasts, as the bar reported them.
 */
import { TriangleAlert } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { StatusBarItem, StatusBarText } from '../../shell/ui/status-bar'
import { Button } from '../../ui/components/button'
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '../../ui/components/popover'
import { cn } from '../../ui/lib/utils'
import type { ProjectSheetStore } from '../store/project-store'
import { backgroundWork, backgroundWorkText, onBackgroundWork } from './background-status'
import { jobFailureMessage, watchJobFailures } from './project-job-reports'
import type { ProjectSheetTab } from './project-sheet-tab'
import {
  projectSheetsStatus,
  projectSheetsStatusCounts,
  projectSheetsStatusItem,
} from './project-sheets-status'

export interface ProjectSheetsStatusControlProps {
  store: ProjectSheetStore
  /** A conflict's choice that failed. */
  onMessage(message: string): void
}

/** The store's version: every load, edit and save draws the caller again. */
function useStoreVersion(store: ProjectSheetStore) {
  const [, setVersion] = useState(store.version)
  useEffect(() => store.subscribe(() => setVersion(store.version)), [store])
}

/** One conflict row: what changed elsewhere, Keep mine and Take theirs. */
function ConflictRow({
  text,
  onChoose,
  cannotKeep,
  ...data
}: {
  text: string
  onChoose(choice: 'mine' | 'theirs'): void
  /** Theirs is all that can be done: this person's copy cannot go up. */
  cannotKeep?: boolean
} & Record<`data-${string}`, string>) {
  return (
    <div className="flex flex-wrap items-center gap-2" {...data}>
      <span className="min-w-0 flex-1">{text}</span>
      {!cannotKeep && (
        <Button size="xs" variant="outline" onClick={() => onChoose('mine')}>
          Keep mine
        </Button>
      )}
      <Button size="xs" variant="outline" onClick={() => onChoose('theirs')}>
        Take theirs
      </Button>
    </div>
  )
}

export function ProjectSheetsStatusControl({ store, onMessage }: ProjectSheetsStatusControlProps) {
  useStoreVersion(store)
  const [background, setBackground] = useState(() => backgroundWorkText(backgroundWork()))
  useEffect(() => onBackgroundWork((work) => setBackground(backgroundWorkText(work))), [])
  const [open, setOpen] = useState(false)
  const item = projectSheetsStatusItem(projectSheetsStatusCounts(store))
  const conflicts = store.conflicts()
  const status = projectSheetsStatus(store)
  const resolve = (sheetId: string, choice: 'mine' | 'theirs') =>
    void store.resolveConflict(sheetId, choice).catch((error: unknown) => {
      onMessage(error instanceof Error ? error.message : String(error))
    })
  if (!item && !background) return null
  return (
    <>
      {item && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <StatusBarItem
              aria-label={item.text}
              data-project-sheets-status-item={item.tone}
              tooltip="What this project’s sheets report: conflicts with someone else or another tab, sheets not read, setup changes, partial totals"
              className={cn(item.tone === 'warning' && 'text-warning')}
            >
              {item.tone === 'warning' && <TriangleAlert aria-hidden="true" />}
              <span className="tabular-nums">{item.text}</span>
            </StatusBarItem>
          </PopoverTrigger>
          <PopoverContent
            side="top"
            align="start"
            className="flex w-[26rem] flex-col gap-1.5 p-3 text-xs"
            data-project-sheets-status-popover
          >
            <PopoverHeader>
              <PopoverTitle>Project sheets</PopoverTitle>
              {(conflicts.length > 0 || store.setupConflict || store.registerConflict) && (
                <PopoverDescription>
                  Someone else or another tab saved changes to this project. Keep yours or take
                  theirs.
                </PopoverDescription>
              )}
            </PopoverHeader>
            {store.setupConflict && (
              <ConflictRow
                data-project-sheets-setup-conflict=""
                text="Another tab changed this project’s setup."
                onChoose={(choice) => store.resolveSetupConflict(choice)}
              />
            )}
            {store.registerConflict && (
              <ConflictRow
                data-project-sheets-register-conflict=""
                text="Another tab changed this project’s issues or sheets."
                onChoose={(choice) => store.resolveRegisterConflict(choice)}
              />
            )}
            {conflicts.map((conflict) => (
              <ConflictRow
                key={conflict.sheetId}
                data-project-sheets-conflict={conflict.sheetId}
                text={
                  conflict.cannotKeep
                    ? `Sheet ${conflict.number} was changed by someone else. Your changes cannot go up over theirs and stay on this device; taking theirs discards them.`
                    : `Sheet ${conflict.number} was changed by someone else or in another tab.`
                }
                cannotKeep={!!conflict.cannotKeep}
                onChoose={(choice) => resolve(conflict.sheetId, choice)}
              />
            ))}
            {status.map((line) => (
              <div key={line} className="text-muted-foreground" data-project-sheets-status>
                {line}
              </div>
            ))}
          </PopoverContent>
        </Popover>
      )}
      {background && (
        <StatusBarText className="text-muted-foreground" data-project-sheets-background>
          {background}
        </StatusBarText>
      )}
    </>
  )
}

/** A project pane's job failures and refused register Undo/Redo as messages (see the file comment). */
export function ProjectSheetsReports({
  tab,
  store,
  onMessage,
}: {
  tab: ProjectSheetTab
  store: ProjectSheetStore
  onMessage(message: string): void
}) {
  useStoreVersion(store)
  const latestMessage = useRef(onMessage)
  latestMessage.current = onMessage
  useEffect(
    () =>
      watchJobFailures(store, (failures) => {
        const sheets = tab.project()?.sheets ?? []
        const message = jobFailureMessage(
          failures,
          (id) => sheets.find((sheet) => sheet.id === id)?.number ?? null,
        )
        if (message) latestMessage.current(message)
      }),
    [store, tab],
  )
  // IO21: an Undo or Redo of a register step refused (the register changed elsewhere since).
  const refusal = store.historyRefusal
  useEffect(() => {
    if (refusal) latestMessage.current(refusal)
  }, [refusal])
  return null
}
