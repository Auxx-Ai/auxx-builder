import { describe, expect, it } from 'vitest'
import type { PdfFormField, PdfFormFields } from '../../integrations/pdf'
import { createFormFieldCache, indexFormFields } from './field-cache'

const widget = (sourceIndex: number, annotIndex: number) => ({
  sourceIndex,
  annotIndex,
  rectMm: { minX: 0, minY: 0, maxX: 10, maxY: 5 },
  rotation: 0 as const,
  fontSizePt: 0,
  fontName: null,
  align: 'left' as const,
  hidden: false,
})

const field = (name: string, widgets: PdfFormField['widgets']): PdfFormField => ({
  name,
  kind: 'text',
  readOnly: false,
  required: false,
  value: null,
  defaultValue: null,
  widgets,
})

const form = (fields: PdfFormField[]): PdfFormFields => ({
  pageCount: 3,
  fields,
  hasScripts: false,
  isXfa: false,
  encrypted: false,
})

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('indexFormFields', () => {
  it('indexes fields by name and widgets per page in /Annots order', () => {
    const index = indexFormFields(
      form([field('b', [widget(0, 3), widget(1, 0)]), field('a', [widget(0, 1), widget(0, 5)])]),
    )
    expect(index.hasFields).toBe(true)
    expect(index.byName.get('a')?.name).toBe('a')
    expect(index.pageFields(0).map((f) => f.name)).toEqual(['b', 'a'])
    expect(index.pageWidgets(0).map((w) => [w.field.name, w.widget.annotIndex])).toEqual([
      ['a', 1],
      ['b', 3],
      ['a', 5],
    ])
    expect(index.pageFields(2)).toEqual([])
    expect(index.pageWidgets(2)).toEqual([])
  })
})

describe('createFormFieldCache', () => {
  it('reads a source once, shares it, and notifies when ready', async () => {
    const reads: string[] = []
    const cache = createFormFieldCache({
      read: async (assetId) => {
        reads.push(assetId)
        return form([field('x', [widget(0, 0)])])
      },
    })
    let notified = 0
    cache.subscribe(() => notified++)
    const loading = cache.state('src')
    expect(loading.status).toBe('loading')
    expect(cache.state('src')).toBe(loading)
    const index = await cache.load('src')
    expect(index.byName.has('x')).toBe(true)
    const ready = cache.state('src')
    expect(ready).toEqual({ status: 'ready', index })
    expect(cache.state('src')).toBe(ready)
    expect(reads).toEqual(['src'])
    expect(notified).toBe(1)
  })

  it('reports a failed read, and reads again after a release', async () => {
    let fail = true
    const cache = createFormFieldCache({
      read: async () => {
        if (fail) throw new Error('broken')
        return form([])
      },
    })
    await expect(cache.load('src')).rejects.toThrow('broken')
    expect(cache.state('src')).toEqual({ status: 'error', message: 'broken' })
    fail = false
    cache.release('src')
    expect((await cache.load('src')).hasFields).toBe(false)
  })

  it('aborts the reading of an evicted or released source', async () => {
    const signals = new Map<string, AbortSignal>()
    const cache = createFormFieldCache({
      maxSources: 1,
      read: (assetId, signal) => {
        signals.set(assetId, signal)
        return new Promise(() => {})
      },
    })
    cache.state('a')
    cache.state('b')
    expect(signals.get('a')?.aborted).toBe(true)
    expect(signals.get('b')?.aborted).toBe(false)
    cache.clear()
    expect(signals.get('b')?.aborted).toBe(true)
    await flush()
  })

  it('never evicts a pinned source, so asking for more open sources than it keeps settles', async () => {
    let reads = 0
    const cache = createFormFieldCache({
      maxSources: 2,
      read: async () => {
        reads += 1
        return { fields: [], pageCount: 0, hasScripts: false, isXfa: false, encrypted: false }
      },
    })
    const open = ['a', 'b', 'c', 'd']
    cache.pin(open)
    for (let round = 0; round < 3; round += 1) for (const id of open) cache.state(id)
    await flush()
    expect(reads).toBe(4)
    for (const id of open) expect(cache.state(id).status).toBe('ready')
    // Unpinned again, the oldest beyond the limit go.
    cache.pin(['d'])
    cache.state('e')
    expect(reads).toBe(5)
    cache.state('a')
    expect(reads).toBe(6)
  })
})
