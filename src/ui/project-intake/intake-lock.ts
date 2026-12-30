/**
 * One runner per project at a time: a Web Lock named `auxx-intake:<projectId>` (`navigator.locks`),
 * so a second tab that opens a project while another runs its intake waits instead of resuming the
 * same drop twice.
 *
 * - **A drop** (`runProjectIntake`) holds it `shared` from before its journal entry is written
 *   until its PDFs and their scales and links have ended, so drops in several tabs still run side
 *   by side.
 * - **A resume on open** (`resumeProjectIntakes`) takes it `exclusive`: it waits until no tab runs
 *   an intake of the project, then reads the journal again, and finds only what was cut off.
 *
 * A tab that closes or crashes lets its locks go. Where there are no Web Locks (Node, tests) the
 * work runs unguarded. The same on web and desktop (Electron's windows share them).
 */

/** The part of `LockManager` used here. */
export type IntakeLocks = Pick<LockManager, 'request'>

/** The lock's name for project `projectId`. */
export const intakeLockName = (projectId: string): string => `auxx-intake:${projectId}`

/** The page's Web Locks, or null where there are none. */
const pageLocks = (): IntakeLocks | null =>
  (globalThis.navigator as { locks?: IntakeLocks } | undefined)?.locks ?? null

/** Runs `work` holding project `projectId`'s intake lock in `mode` (see the file comment). */
export function withIntakeLock<T>(
  projectId: string,
  mode: LockMode,
  work: () => Promise<T>,
  locks: IntakeLocks | null = pageLocks(),
): Promise<T> {
  if (!locks) return work()
  return locks.request(intakeLockName(projectId), { mode }, work) as Promise<T>
}

/** Whether something holds or waits for project `projectId`'s intake lock now (PW11's refusal). */
export async function intakeLockHeld(
  projectId: string,
  locks: (IntakeLocks & Pick<LockManager, 'query'>) | null = pageLocks() as
    | (IntakeLocks & Pick<LockManager, 'query'>)
    | null,
): Promise<boolean> {
  if (!locks) return false
  const name = intakeLockName(projectId)
  const { held = [], pending = [] } = await locks.query()
  return [...held, ...pending].some((lock) => lock.name === name)
}
