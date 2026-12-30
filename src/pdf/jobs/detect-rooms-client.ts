/**
 * The way to the `pdf.detect-rooms` job (`./detect-rooms.ts`): its registration with its worker,
 * and a run on the app's job runner (in process where no worker runs: unit tests, Node).
 */
import { type JobRunner, jobRunner, registerJobKind } from '../../jobs'
import {
  DETECT_ROOMS_JOB,
  type DetectRoomsJobInput,
  type DetectRoomsJobOutput,
  detectRoomsJob,
} from './detect-rooms'

let registered = false

/** Registers `pdf.detect-rooms` with its worker; again is a no-op. */
export function registerDetectRoomsJob(): void {
  if (registered) return
  registered = true
  registerJobKind(DETECT_ROOMS_JOB, {
    worker: () =>
      new Worker(new URL('./detect-rooms.worker.ts', import.meta.url), {
        type: 'module',
        name: 'pdf-detect-rooms',
      }),
    handler: () => detectRoomsJob,
  })
}

/** The rooms of a page on `runner` (default the app's). */
export function runDetectRooms(
  input: DetectRoomsJobInput,
  runner: JobRunner = jobRunner(),
): Promise<DetectRoomsJobOutput> {
  registerDetectRoomsJob()
  return runner.run(DETECT_ROOMS_JOB, input)
}
