/**
 * The `pdf.similar-index` job: a page's objects read in process, cloned as to a worker and back,
 * and what a failed job leaves.
 */
import { describe, expect, it, vi } from 'vitest'
import { inProcessJobRunner, type JobRunner, type JobRunOptions } from '../../jobs'
import {
  similarIndex,
  similarIndexKnown,
  similarToPick,
  type SimilarPage,
} from '../drawing/similar'
import { framingPlan, withOrdinals } from '../drawing/test-fixtures'
import { snapClassesOf } from '../drawing/snap-classes'
import { prepareSimilarIndex, registerSimilarIndexJob, runSimilarIndex } from './similar-index'

function plan(): SimilarPage {
  const { linework: read, runs } = framingPlan()
  const linework = withOrdinals(read)
  return { linework, classes: snapClassesOf(linework, { runs }), runs }
}

describe('pdf.similar-index', () => {
  it('reads a page to objects that cross a worker’s border and match as the page’s own', async () => {
    registerSimilarIndexJob()
    const page = plan()
    const { objects, ms } = await runSimilarIndex(page, { runner: inProcessJobRunner() })
    expect(ms).toBeGreaterThanOrEqual(0)
    const here = similarIndex({ ...page, classes: page.classes.slice() })
    expect(objects).toEqual(here.page!.objects)
  })

  it('prepares a page once, so the next question reads nothing', async () => {
    registerSimilarIndexJob()
    const page = plan()
    const runner = inProcessJobRunner()
    const run = vi.spyOn(runner, 'run')
    await Promise.all([
      prepareSimilarIndex(page, { runner }),
      prepareSimilarIndex(page, { runner }),
    ])
    expect(run).toHaveBeenCalledTimes(1)
    const index = similarIndexKnown(page)
    expect(index?.page).not.toBeNull()
    await prepareSimilarIndex(page, { runner })
    expect(run).toHaveBeenCalledTimes(1)
    expect(similarToPick({ ...page, point: { x: 0, y: 0 }, reachMm: 1 }).reason).toBeNull()
  })

  it('starts no job for a page that has a reason to give', async () => {
    const page = plan()
    const run = vi.fn()
    const runner = { run } as unknown as JobRunner
    await prepareSimilarIndex(
      { ...page, linework: { ...page.linework, tooDense: true } },
      { runner },
    )
    await prepareSimilarIndex({ ...page, classes: new Uint8Array(0) }, { runner })
    expect(run).not.toHaveBeenCalled()
  })

  it('leaves a page a failed job could not read, for `similarIndex` to read where it is asked', async () => {
    const page = plan()
    const runner: JobRunner = { run: () => Promise.reject(new Error('no worker')) }
    await expect(prepareSimilarIndex(page, { runner })).resolves.toBeUndefined()
    expect(similarIndexKnown(page)).toBeNull()
    expect(similarIndex(page).page).not.toBeNull()
  })

  it('cancels a job that runs too long', async () => {
    registerSimilarIndexJob()
    const page = plan()
    const runner: JobRunner = {
      run: (_kind, _input, { signal, onProgress }: JobRunOptions = {}) =>
        new Promise((_resolve, reject) => {
          onProgress?.(0, 1)
          signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        }),
    }
    await expect(runSimilarIndex(page, { runner, timeoutMs: 1 })).rejects.toThrow('Aborted')
  })
})
