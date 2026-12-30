/**
 * Reading a takeoff project off the main thread: the job `pdf.import-takeoff-read` runs the takeoff
 * sources (`TAKEOFF_SOURCES`, OST's `.mdb` first) in a worker of the `src/jobs/` runner, so
 * `mdb-reader` (and its `Buffer` global, `buffer-global.ts`) loads in the worker only. One call
 * returns the sources' questions (OST: which bid, when a database holds several) and the packages
 * read with the answers given (an unanswered question takes its default), so a changed answer is
 * one more call. Detection stays on the main thread: it reads headers only (`detectTakeoffFiles`).
 * Without workers the runner runs the same handler in process.
 */
import type { ImportAnswers, ImportFile, ImportQuestion } from '../../import/contract'
import {
  detectSources,
  importQuestions,
  readSources,
  type SourceDetection,
  type SourceSelection,
  uniqueImportFiles,
} from '../../import/registry'
import { TAKEOFF_SOURCES } from '../../import/takeoff-sources'
import type { TakeoffPackage } from '../../import/takeoff-package'
import { type JobRunner, jobRunner, registerJobKind } from '../../jobs'

export const TAKEOFF_READ_JOB = 'pdf.import-takeoff-read'

export interface TakeoffReadInput {
  selections: SourceSelection[]
  answers: ImportAnswers
}
export interface TakeoffReadOutput {
  questions: ImportQuestion[]
  packages: TakeoffPackage[]
}

declare module '../../jobs/types' {
  interface JobKinds {
    'pdf.import-takeoff-read': { input: TakeoffReadInput; output: TakeoffReadOutput }
  }
}

/** The job's handler: the same in the worker, in process and in a test. */
export async function takeoffReadJob(
  input: TakeoffReadInput,
  context: { progress(done: number, total: number): void },
): Promise<TakeoffReadOutput> {
  const detection: SourceDetection = {
    groups: input.selections.map((selection) => {
      const entry = TAKEOFF_SOURCES.find((source) => source.id === selection.sourceId)
      if (!entry) throw new Error(`No takeoff source “${selection.sourceId}”.`)
      const { id, vendor, label, extensions, produces } = entry
      return { source: { id, vendor, label, extensions, produces }, files: [...selection.files] }
    }),
    unclaimed: [],
  }
  const questions = await importQuestions(detection, TAKEOFF_SOURCES)
  const packages = await readSources(input.selections, input.answers, TAKEOFF_SOURCES, {
    onProgress: (done, total) => context.progress(done, total),
  })
  return { questions, packages }
}

let registered = false

/** Registers `pdf.import-takeoff-read` with its worker; again is a no-op. */
export function registerTakeoffReadJob(): void {
  if (registered) return
  registered = true
  registerJobKind(TAKEOFF_READ_JOB, {
    worker: () =>
      new Worker(new URL('./takeoff-read.worker.ts', import.meta.url), {
        type: 'module',
        name: 'pdf-import-takeoff-read',
      }),
    handler: () => takeoffReadJob,
  })
}

/** Which takeoff source reads each file (headers only, on the calling thread). */
export async function detectTakeoffFiles(
  files: readonly ImportFile[],
): Promise<SourceDetection & { files: ImportFile[] }> {
  const unique = uniqueImportFiles(files)
  return { ...(await detectSources(unique, TAKEOFF_SOURCES, 'takeoff')), files: unique }
}

/** The questions and packages of the detected files, read in a worker. */
export async function readTakeoffFiles(
  detection: SourceDetection,
  answers: ImportAnswers,
  options: {
    onProgress?(done: number, total: number): void
    signal?: AbortSignal
    runner?: JobRunner
  } = {},
): Promise<TakeoffReadOutput> {
  registerTakeoffReadJob()
  return (options.runner ?? jobRunner()).run(
    TAKEOFF_READ_JOB,
    {
      selections: detection.groups.map((group) => ({
        sourceId: group.source.id,
        files: group.files,
      })),
      answers,
    },
    {
      ...(options.onProgress ? { onProgress: options.onProgress } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    },
  )
}
