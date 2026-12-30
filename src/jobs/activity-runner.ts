/**
 * Jobs report to the activity store: each run is a `job` task named by its kind, with the job's own
 * done and total (coalesced to a frame), and a Cancel that aborts the job as the caller's signal
 * would. A caller that reports its own task (an import reading through several jobs) passes
 * `activity: false`. A session's runs (`openSession`) are reported the same way.
 */
import type { ActivityStore } from '../activity/activity-store'
import {
  activityErrorMessage,
  type FrameScheduler,
  isAbortError,
  startCoalesced,
} from '../activity/coalesce'
import type { JobRunner } from './types'

export function reportingJobRunner(
  runner: JobRunner,
  options: { store?: ActivityStore; schedule?: FrameScheduler } = {},
): JobRunner {
  const reported =
    (target: Pick<JobRunner, 'run'>): JobRunner['run'] =>
    (kind, input, run = {}) => {
      if (run.activity === false || run.signal?.aborted) return target.run(kind, input, run)
      const outer = run.signal
      const controller = new AbortController()
      const forward = () => controller.abort(outer?.reason)
      outer?.addEventListener('abort', forward, { once: true })
      const task = startCoalesced(
        { kind: 'job', scope: { kind: 'app' }, detail: kind, cancel: () => controller.abort() },
        options,
      )
      return target
        .run(kind, input, {
          ...run,
          signal: controller.signal,
          onProgress: (done, total, detail) => {
            run.onProgress?.(done, total, detail)
            task.update({ done, total })
          },
        })
        .then(
          (output) => {
            task.done()
            return output
          },
          (error: unknown) => {
            if (controller.signal.aborted || isAbortError(error)) task.canceled()
            else task.fail(activityErrorMessage(error))
            throw error
          },
        )
        .finally(() => outer?.removeEventListener('abort', forward))
    }
  const openSession = runner.openSession?.bind(runner)
  return {
    run: reported(runner),
    // A session's runs are reported as the runner's are.
    ...(openSession
      ? {
          openSession(kind, sessionOptions) {
            const session = openSession(kind, sessionOptions)
            return {
              get closed() {
                return session.closed
              },
              close: () => session.close(),
              run: reported(session),
            }
          },
        }
      : {}),
  }
}
