import { afterEach, beforeEach, expect, it, vi } from 'vitest'

let chunks: typeof import('./deferred-chunks')

// Its own registry: test files share a process, and others' parts would be fetched here too.
beforeEach(async () => {
  vi.resetModules()
  chunks = await import('./deferred-chunks')
  vi.useFakeTimers()
})
afterEach(() => void vi.useRealTimers())

const scheduler = { scheduleTask: async (run: () => unknown) => run() } as never

it('imports a part once, and again after a failure', async () => {
  const { deferredChunk } = chunks
  const load = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue('part')
  const part = deferredChunk(load)
  await expect(part()).rejects.toThrow('offline')
  expect(await Promise.all([part(), part()])).toEqual(['part', 'part'])
  expect(load).toHaveBeenCalledTimes(2)
})

it('fetches the parts in the background one after another, past a failing one, until canceled', async () => {
  const { DEFERRED_CHUNKS_AFTER_MS, deferredChunk, loadDeferredChunks } = chunks
  const order: string[] = []
  deferredChunk(async () => {
    order.push('first')
    throw new Error('offline')
  })
  deferredChunk(async () => void order.push('second'))
  const cancel = loadDeferredChunks(scheduler)
  cancel()
  await vi.advanceTimersByTimeAsync(DEFERRED_CHUNKS_AFTER_MS)
  expect(order).toEqual([])
  loadDeferredChunks(scheduler)
  await vi.advanceTimersByTimeAsync(DEFERRED_CHUNKS_AFTER_MS)
  expect(order).toEqual(['first', 'second'])
})
