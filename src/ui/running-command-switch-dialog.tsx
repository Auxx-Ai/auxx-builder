/**
 * The dialog of a workspace switch during a running command (the decision in
 * `src/shell/running-command-switch.ts`): **Finish**, **Cancel** and **Stay**. An app registers it
 * with `useRunningCommandSwitchGuard`, reading its running command at switch time; the guard asks
 * only while one runs, and a hidden app finishes without asking (`hiddenChoice`). In a forced
 * switch (WS7, WS16) the dialog has no Stay and Escape cancels; an app unmounted while it asks
 * answers as dismissed (`dismissedChoice`), so the switch never waits on it.
 */
import { useEffect, useRef, useState } from 'react'
import { registerWorkspaceSwitchGuard } from '../shell/active-workspace'
import {
  dismissedChoice,
  hiddenChoice,
  RUNNING_COMMAND_SWITCH_TEXT,
  type RunningCommand,
  type RunningCommandChoice,
  settleRunningCommand,
} from '../shell/running-command-switch'
import { Button } from './components/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './components/dialog'
import { Kbd, KbdSubmit } from './components/kbd'
import { toast } from './components/sonner'

export interface RunningCommandSwitchDialogProps {
  /** The command asked about, or null when the dialog is closed. */
  command: RunningCommand | null
  /** A forced switch (signing out, a workspace lost): Finish and Cancel only, Escape cancels. */
  forced?: boolean
  onChoose: (choice: RunningCommandChoice) => void
}

export function RunningCommandSwitchDialog({
  command,
  forced = false,
  onChoose,
}: RunningCommandSwitchDialogProps) {
  const text = RUNNING_COMMAND_SWITCH_TEXT
  const dismissed = dismissedChoice(forced)
  return (
    <Dialog open={command !== null} onOpenChange={(open) => !open && onChoose(dismissed)}>
      <DialogContent
        size="sm"
        position="tc"
        data-testid="running-command-switch-dialog"
        onEscapeKeyDown={(event) => {
          event.preventDefault()
          onChoose(dismissed)
        }}
      >
        <DialogHeader>
          <DialogTitle>{text.title}</DialogTitle>
          <DialogDescription>
            {forced ? text.forcedDescription(command?.label) : text.description(command?.label)}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-0 pt-2 sm:pt-0">
          {!forced && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onChoose('stay')}
              data-testid="running-command-switch-stay"
            >
              {text.stay} <Kbd shortcut="esc" variant="ghost" size="sm" />
            </Button>
          )}
          <Button
            size="sm"
            variant={forced ? 'ghost' : 'outline'}
            onClick={() => onChoose('cancel')}
            data-testid="running-command-switch-cancel"
          >
            {text.cancel}
            {forced && <Kbd shortcut="esc" variant="ghost" size="sm" />}
          </Button>
          <Button
            data-dialog-submit
            size="sm"
            variant="outline"
            onClick={() => onChoose('finish')}
            data-testid="running-command-switch-finish"
          >
            {text.finish} <KbdSubmit variant="outline" size="sm" />
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Registers the app's switch guard while it is mounted: `running()` is read at switch time (the
 * command now, or null), `shown` says whether the app can show the dialog. Returns the dialog
 * element to render once.
 */
export function useRunningCommandSwitchGuard(running: () => RunningCommand | null, shown: boolean) {
  const runningRef = useRef(running)
  runningRef.current = running
  const shownRef = useRef(shown)
  shownRef.current = shown
  type Asking = {
    command: RunningCommand
    forced: boolean
    resolve: (choice: RunningCommandChoice) => void
  }
  const [asking, setAsking] = useState<Asking | null>(null)
  // The question open now, answered as dismissed when the app unmounts while it asks.
  const askingRef = useRef<Asking | null>(null)
  useEffect(() => {
    const off = registerWorkspaceSwitchGuard((_to, { forced }) =>
      settleRunningCommand(
        runningRef.current(),
        (command) =>
          shownRef.current
            ? new Promise<RunningCommandChoice>((resolve) => {
                // A newer question replaces an older one still open (a switch that timed out).
                askingRef.current?.resolve(dismissedChoice(askingRef.current.forced))
                const next = { command, forced, resolve }
                askingRef.current = next
                setAsking(next)
              })
            : Promise.resolve(hiddenChoice),
        () =>
          toast.error(
            forced
              ? RUNNING_COMMAND_SWITCH_TEXT.forcedFinishRefused
              : RUNNING_COMMAND_SWITCH_TEXT.finishRefused,
          ),
        forced,
      ),
    )
    return () => {
      off()
      const open = askingRef.current
      askingRef.current = null
      open?.resolve(dismissedChoice(open.forced))
    }
  }, [])
  return (
    <RunningCommandSwitchDialog
      command={asking?.command ?? null}
      forced={asking?.forced ?? false}
      onChoose={(choice) => {
        asking?.resolve(choice)
        if (askingRef.current === asking) askingRef.current = null
        setAsking(null)
      }}
    />
  )
}
