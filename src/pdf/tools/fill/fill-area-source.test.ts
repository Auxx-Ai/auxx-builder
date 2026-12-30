import { describe, expect, it, vi } from 'vitest'
import type { PageLinework } from '../../../integrations/pdf/linework'
import { emptyPageLinework, type FaceMapPageData } from '../../jobs/face-map'
import { FaceMapClient } from '../../jobs/face-map-client'
import { createFillAreaSource, type FillAreaHidden } from './fill-area-source'
import type { FillAreaPage } from './fill-area-tool'

const flush = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

function setup(data: Partial<FaceMapPageData> = {}) {
  const pageData: FaceMapPageData = {
    runs: [],
    linework: emptyPageLinework(),
    titleBlockMm: null,
    views: [],
    ...data,
  }
  const load = vi.fn(async () => pageData)
  const ready = vi.fn()
  const held: { hidden: FillAreaHidden | null } = { hidden: null }
  const source = createFillAreaSource({
    load,
    ready,
    hidden: () => held.hidden,
    client: { forget: vi.fn(), dispose: vi.fn() } as unknown as FaceMapClient,
  })
  const page = async () => {
    source.page('doc', 'page')
    await flush()
    return source.page('doc', 'page') as FillAreaPage
  }
  return { source, load, ready, held, page }
}

const hiding = (key: string, ...segments: number[]): FillAreaHidden => ({
  key,
  segments: async () => segments,
})

describe('createFillAreaSource, hidden drawing items', () => {
  it('reads a page that hides nothing as ever', async () => {
    const { page } = setup()
    const read = await page()
    expect(read.pageKey).toBe('doc|page')
    expect(read.data.edges).toBeUndefined()
  })

  it('leaves hidden segments out of the edges, on a page of its own', async () => {
    const { held, page } = setup()
    held.hidden = hiding('m1', 3, 1)
    const read = await page()
    expect(read.pageKey).toBe('doc|page|hm1')
    expect(read.data.edges?.ignore).toEqual({ segments: [1, 3], signatures: [] })
  })

  it('adds to the edge rules and keeps them apart', async () => {
    const edges = { ignore: { segments: [1, 9], signatures: ['style:a'] }, annotationLayers: ['X'] }
    const { held, page } = setup({ edges })
    held.hidden = hiding('m1', 2, 1)
    const read = await page()
    expect(read.data.edges).toEqual({
      ignore: { segments: [1, 2, 9], signatures: ['style:a'] },
      annotationLayers: ['X'],
    })
    expect(edges.ignore.segments).toEqual([1, 9])
  })

  it('follows the mask with one reading of the PDF', async () => {
    const { held, load, page } = setup()
    expect((await page()).data.edges).toBeUndefined()
    held.hidden = hiding('m1', 1)
    expect((await page()).data.edges?.ignore?.segments).toEqual([1])
    held.hidden = hiding('m2', 2)
    expect((await page()).data.edges?.ignore?.segments).toEqual([2])
    held.hidden = null
    expect((await page()).data.edges).toBeUndefined()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('takes the whole page when the segments cannot be told', async () => {
    const { held, page } = setup()
    held.hidden = { key: 'm1', segments: async () => null }
    expect((await page()).data.edges).toBeUndefined()
    held.hidden = { key: 'm2', segments: () => Promise.reject(new Error('no')) }
    expect((await page()).data.edges).toBeUndefined()
  })

  it('asks for no segments of a page without linework', async () => {
    const segments = vi.fn(async (_linework: PageLinework) => [1])
    const { held, page } = setup({ linework: null })
    held.hidden = { key: 'm1', segments }
    await page()
    expect(segments).not.toHaveBeenCalled()
  })

  it('reads the PDF again when the document is forgotten', async () => {
    const { source, load, page } = setup()
    await page()
    source.forget('doc')
    await page()
    expect(load).toHaveBeenCalledTimes(2)
  })
})
