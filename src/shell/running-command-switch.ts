/**
 * A workspace switch during a running command: the window is never switched halfway through one. An
 * app with a command running (the builder's sketch sessions, group edit, Edit framing, family edit
 * mode; the PDF app's sketch session or Edit form) registers a switch guard
 * (`registerWorkspaceSwitchGuard`) that asks **Finish / Cancel / Stay**:
 *
 * - **Finish** runs the command's own Finish and lets the switch go on once the command has ended;
 *   a Finish the command refuses (an invalid sketch, a family still checking) keeps the command
 *   and the workspace;
 * - **Cancel** runs its Cancel and lets the switch go on;
 * - **Stay** keeps the workspace and the command.
 *
 * An app that is hidden (kept mounted by the router) shows no dialog: its command is finished
 * without asking, and kept with the workspace when Finish is refused (`hiddenChoice`).
 *
 * A forced switch (signing out, WS7; a workspace lost, WS16; `isForcedSwitch`) cannot be stayed:
 * the dialog offers **Finish** and **Cancel** only (Escape cancels), and a Finish the command
 * refuses cancels it, since the window leaves the workspace whatever happens.
 *
 * The decision only; the dialog is `src/ui/running-command-switch-dialog.tsx`. No React.
 */

/** The person's answer. */
export type RunningCommandChoice = 'finish' | 'cancel' | 'stay'

/** A command running in an app, as the guard drives it. */
export interface RunningCommand {
  /** What runs ("Edit boundary", "Edit group"), for the dialog's text; absent: none named. */
  label?: string
  /**
   * The command's Finish. Resolves whether it ended; an app whose Finish reports nothing waits for
   * the command to be gone (`waitUntil`).
   */
  finish(): boolean | Promise<boolean>
  /** The command's Cancel (it ends: nothing is kept of it). */
  cancel(): void
}

/** The dialog's words (American English). */
export const RUNNING_COMMAND_SWITCH_TEXT = Object.freeze({
  title: 'Finish editing before switching workspace?',
  description: (label?: string) =>
    label
      ? `${label} is still running. Finish it, cancel it, or stay in this workspace.`
      : 'A command is still running. Finish it, cancel it, or stay in this workspace.',
  finish: 'Finish',
  cancel: 'Cancel',
  stay: 'Stay',
  finishRefused: 'The command could not finish, so the workspace stays.',
  /** A forced switch (WS7, WS16): no Stay. */
  forcedDescription: (label?: string) =>
    label
      ? `${label} is still running and this window is leaving the workspace. Finish it or cancel it.`
      : 'A command is still running and this window is leaving the workspace. Finish it or cancel it.',
  forcedFinishRefused: 'The command could not finish, so it was canceled.',
})

/** What a hidden app answers: it cannot ask, so it finishes (and stays when Finish is refused). */
export const hiddenChoice: RunningCommandChoice = 'finish'

/** The answer that ends `forced` switch's question without one (Escape, the app gone). */
export const dismissedChoice = (forced: boolean): RunningCommandChoice =>
  forced ? 'cancel' : 'stay'

/**
 * Whether the switch may go on, after asking `ask` about `command` (none running: at once).
 * `onRefused` is told when Finish was refused. In a `forced` switch (WS7, WS16) Stay is not an
 * answer (it cancels) and a refused Finish cancels the command: the switch always goes on.
 */
export async function settleRunningCommand(
  command: RunningCommand | null,
  ask: (command: RunningCommand) => Promise<RunningCommandChoice>,
  onRefused?: () => void,
  forced = false,
): Promise<boolean> {
  if (!command) return true
  let choice = await ask(command)
  if (forced && choice === 'stay') choice = 'cancel'
  if (choice === 'stay') return false
  if (choice === 'cancel') {
    command.cancel()
    return true
  }
  let finished: boolean
  try {
    finished = await command.finish()
  } catch {
    finished = false
  }
  if (!finished) {
    onRefused?.()
    if (forced) {
      command.cancel()
      return true
    }
  }
  return finished
}

/**
 * Resolves true once `check` holds, checking every `stepMs` up to `timeoutMs`, else false: a
 * command whose Finish ends it a render later (a hosted tool's event, an asynchronous preflight).
 */
export function waitUntil(
  check: () => boolean,
  { timeoutMs = 3_000, stepMs = 16 }: { timeoutMs?: number; stepMs?: number } = {},
): Promise<boolean> {
  if (check()) return Promise.resolve(true)
  return new Promise((resolve) => {
    const started = Date.now()
    const tick = () => {
      if (check()) return resolve(true)
      if (Date.now() - started >= timeoutMs) return resolve(false)
      setTimeout(tick, stepMs)
    }
    setTimeout(tick, stepMs)
  })
}
