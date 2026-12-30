import { describe, expect, it } from 'vitest'
import { createPageTileCache, pageTileCacheBookkeeping } from './page-tile-cache'
import type { PdfReader } from '../../integrations/pdf'
import type { TileJob } from './tile-schedule'

const READER = {} as PdfReader

const job = (key: string, reader: PdfReader = READER): TileJob => ({
  key,
  kind: 'tile',
  pageId: 'p',
  fileKey: 'f',
  sourceIndex: 0,
  reader,
  rotation: 0,
  pxPerMm: 4,
  rect: { minX: 0, maxX: 1, minY: 0, maxY: 1 },
  layerVisibility: {},
})

/** A renderer whose drawings the test finishes by hand. */
function harness(capacity = 2, concurrency: number | (() => number) = 1) {
  const started: string[] = []
  const aborted: string[] = []
  const disposed: string[] = []
  const pending = new Map<string, () => void>()
  const cache = createPageTileCache<string>({
    capacity,
    concurrency,
    render: (tile, signal) =>
      new Promise<string>((resolve, reject) => {
        started.push(tile.key)
        pending.set(tile.key, () => resolve(`image:${tile.key}`))
        signal.addEventListener('abort', () => {
          aborted.push(tile.key)
          reject(new DOMException('aborted', 'AbortError'))
        })
      }),
    dispose: (image) => disposed.push(image),
  })
  const finish = async (key: string) => {
    pending.get(key)?.()
    pending.delete(key)
    await flush()
  }
  return { cache, started, aborted, disposed, finish }
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

describe('createPageTileCache', () => {
  it('counts the concurrency over every file, read each time a drawing may start (PS-3)', async () => {
    const other = {} as PdfReader
    let slots = 2
    const h = harness(8, () => slots)
    h.cache.client().hold([job('a'), job('b'), job('x', other), job('y', other)])
    await flush()
    // One queue for every reader: the most urgent first, whatever file they are of.
    expect(h.started).toEqual(['a', 'b'])
    slots = 1
    await h.finish('a')
    expect(h.started).toEqual(['a', 'b'])
    slots = 3
    await h.finish('b')
    expect(h.started).toEqual(['a', 'b', 'x', 'y'])
  })

  it('drops the images and drawings of one reader, held or not, and trims its tiles alone', async () => {
    const other = {} as PdfReader
    const h = harness(8, 4)
    const client = h.cache.client()
    client.hold([job('a'), job('x', other), job('y', other)])
    await flush()
    await h.finish('a')
    await h.finish('x')
    client.hold([job('y', other)])
    await flush()
    expect(h.cache.dropTiles((tile) => tile.reader === READER)).toBe(1)
    expect(h.disposed).toEqual(['image:a'])
    expect(h.cache.state('x')).toEqual({ status: 'ready', texture: 'image:x' })
    client.dispose()
    client.hold([job('x', other), job('y', other)])
    await flush()
    expect(h.cache.drop((tile) => tile.reader === other)).toBe(1)
    expect(h.disposed).toEqual(['image:a', 'image:x'])
    expect(h.aborted).toContain('y')
  })

  it('draws in priority order within the concurrency', async () => {
    const h = harness(4, 1)
    h.cache.client().hold([job('a'), job('b'), job('c')])
    await flush()
    expect(h.started).toEqual(['a'])
    await h.finish('a')
    expect(h.cache.state('a')).toEqual({ status: 'ready', texture: 'image:a' })
    expect(h.started).toEqual(['a', 'b'])
  })

  it('takes the latest hold order for waiting tiles', async () => {
    const h = harness(4, 1)
    const client = h.cache.client()
    client.hold([job('a'), job('b'), job('c')])
    await flush()
    client.hold([job('a'), job('c'), job('b')])
    await h.finish('a')
    expect(h.started).toEqual(['a', 'c'])
  })

  it('cancels a drawing nobody wants and draws it again when asked later', async () => {
    const h = harness(4, 1)
    const client = h.cache.client()
    client.hold([job('a'), job('b')])
    await flush()
    client.hold([job('b')])
    await flush()
    expect(h.aborted).toEqual(['a'])
    expect(h.started).toEqual(['a', 'b'])
    client.hold([job('a'), job('b')])
    await h.finish('b')
    expect(h.started).toEqual(['a', 'b', 'a'])
    await h.finish('a')
    expect(h.cache.state('a').status).toBe('ready')
  })

  it('keeps a tile another view still holds', async () => {
    const h = harness(4, 1)
    const one = h.cache.client()
    const two = h.cache.client()
    one.hold([job('a')])
    two.hold([job('a')])
    await flush()
    one.hold([])
    await flush()
    expect(h.aborted).toEqual([])
    await h.finish('a')
    expect(h.started).toEqual(['a'])
    expect(h.cache.state('a').status).toBe('ready')
  })

  it('drops the drawn tiles nobody holds and keeps the page images (ASW-6)', async () => {
    const h = harness(8, 4)
    const view = h.cache.client()
    const preview: TileJob = { ...job('p'), kind: 'preview' }
    view.hold([preview, job('a'), job('b')])
    await flush()
    for (const key of ['p', 'a', 'b']) await h.finish(key)
    // A hidden app's view holds only the page images; the tiles let go stay cached until a trim.
    view.hold([preview, job('b')])
    await flush()
    expect(h.cache.state('a').status).toBe('ready')
    expect(h.cache.dropTiles()).toBe(1)
    expect(h.cache.state('a').status).not.toBe('ready')
    expect(h.cache.state('b').status).toBe('ready')
    view.hold([preview])
    expect(h.cache.dropTiles()).toBe(1)
    expect(h.cache.state('p').status).toBe('ready')
    expect(h.disposed).toEqual(['image:a', 'image:b'])
    // Shown again, the tiles are drawn again.
    view.hold([preview, job('a')])
    await flush()
    expect(h.started.filter((key) => key === 'a')).toHaveLength(2)
  })

  it('evicts released images least recently used first, over the capacity', async () => {
    const h = harness(2, 4)
    const client = h.cache.client()
    client.hold([job('a')])
    await flush()
    await h.finish('a')
    client.hold([job('b')])
    await flush()
    await h.finish('b')
    client.hold([job('c')])
    await flush()
    await h.finish('c')
    // a was released before b: a goes first.
    expect(h.disposed).toEqual(['image:a'])
    expect(h.cache.state('b').status).toBe('ready')
    expect(h.cache.state('c').status).toBe('ready')
  })

  it('draws held tiles even over the capacity', async () => {
    const h = harness(1, 4)
    h.cache.client().hold([job('a'), job('b'), job('c')])
    await flush()
    expect(h.started).toEqual(['a', 'b', 'c'])
  })

  it('releases everything when a view goes', async () => {
    const h = harness(4, 1)
    const client = h.cache.client()
    client.hold([job('a'), job('b')])
    await flush()
    client.dispose()
    await flush()
    expect(h.aborted).toEqual(['a'])
    expect(h.started).toEqual(['a'])
  })
})

describe('createPageTileCache byte budget', () => {
  it('drops unheld images released longest ago once the bytes exceed the budget', async () => {
    const disposed: string[] = []
    const cache = createPageTileCache<string>({
      capacity: 100,
      concurrency: 4,
      budgetBytes: 10,
      // 'big' images weigh 6 bytes, the others 2.
      bytes: (image) => (image.includes('big') ? 6 : 2),
      render: async (tile) => `image:${tile.key}`,
      dispose: (image) => disposed.push(image),
    })
    const view = cache.client()
    view.hold([job('big-1')])
    await flush()
    view.hold([job('a')])
    await flush()
    view.hold([job('big-2')])
    await flush()
    // 6 + 2 + 6 > 10: big-1, released first, goes; a stays.
    expect(disposed).toEqual(['image:big-1'])
    expect(cache.state('a').status).toBe('ready')
    expect(cache.state('big-2').status).toBe('ready')
    // Held images stay over the budget.
    view.hold([job('big-2'), job('big-3')])
    await flush()
    expect(disposed).toEqual(['image:big-1', 'image:a'])
    expect(cache.state('big-2').status).toBe('ready')
    expect(cache.state('big-3').status).toBe('ready')
  })
})

describe('createPageTileCache regions', () => {
  /** Tiles of one region by their first letter ('a1', 'a2': region a); the test finishes them. */
  function regionHarness(concurrency = 1) {
    const drawings: string[][] = []
    const aborted: string[] = []
    const disposed: string[] = []
    const pending = new Map<string, () => void>()
    const cache = createPageTileCache<string>({
      capacity: 16,
      concurrency,
      render: (tile, signal) =>
        new Promise<string>((resolve, reject) => {
          drawings.push([tile.key])
          pending.set(tile.key, () => resolve(`image:${tile.key}`))
          signal.addEventListener('abort', () => {
            aborted.push(tile.key)
            reject(new DOMException('aborted', 'AbortError'))
          })
        }),
      regions: {
        split(jobs) {
          const groups = new Map<string, TileJob[]>()
          for (const tile of jobs)
            groups.set(tile.key[0], [...(groups.get(tile.key[0]) ?? []), tile])
          return [...groups.values()].map((group) => ({ jobs: group }))
        },
        render: (tiles, signal) =>
          new Promise<string[]>((resolve, reject) => {
            const keys = tiles.map((tile) => tile.key)
            drawings.push(keys)
            pending.set(keys[0][0], () => resolve(keys.map((key) => `image:${key}`)))
            signal.addEventListener('abort', () => {
              aborted.push(keys[0][0])
              reject(new DOMException('aborted', 'AbortError'))
            })
          }),
      },
      dispose: (image) => disposed.push(image),
    })
    const finish = async (key: string) => {
      pending.get(key)?.()
      pending.delete(key)
      await flush()
    }
    return { cache, drawings, aborted, disposed, finish }
  }

  it('draws the waiting tiles of the most urgent tile’s region as one drawing', async () => {
    const h = regionHarness()
    h.cache.client().hold([job('b1'), job('a1'), job('b2'), job('a2'), job('b3')])
    await flush()
    expect(h.drawings).toEqual([['b1', 'b2', 'b3']])
    await h.finish('b')
    expect(h.cache.state('b2')).toEqual({ status: 'ready', texture: 'image:b2' })
    expect(h.drawings).toEqual([
      ['b1', 'b2', 'b3'],
      ['a1', 'a2'],
    ])
  })

  it('draws a preview alone', async () => {
    const h = regionHarness()
    h.cache.client().hold([{ ...job('p'), kind: 'preview' }, job('a1'), job('a2')])
    await flush()
    expect(h.drawings).toEqual([['p']])
  })

  it('keeps drawing a region while one of its tiles is wanted, forgets the others', async () => {
    const h = regionHarness()
    const client = h.cache.client()
    client.hold([job('a1'), job('a2')])
    await flush()
    client.hold([job('a2')])
    await flush()
    expect(h.aborted).toEqual([])
    await h.finish('a')
    expect(h.cache.state('a2').status).toBe('ready')
    expect(h.cache.state('a1').status).not.toBe('ready')
    // The let-go tile's image is disposed, and drawn again when asked later.
    expect(h.disposed).toEqual(['image:a1'])
    client.hold([job('a1'), job('a2')])
    await flush()
    expect(h.drawings.at(-1)).toEqual(['a1'])
  })

  it('cancels a region when none of its tiles is wanted any more', async () => {
    const h = regionHarness()
    const client = h.cache.client()
    client.hold([job('a1'), job('a2'), job('b1')])
    await flush()
    client.hold([job('b1')])
    await flush()
    expect(h.aborted).toEqual(['a'])
    expect(h.drawings).toEqual([['a1', 'a2'], ['b1']])
  })
})

describe('createPageTileCache bookkeeping', () => {
  it('forgets an image’s size and release time once the capacity drops it', async () => {
    const disposed: string[] = []
    const cache = createPageTileCache<string>({
      capacity: 1,
      concurrency: 1,
      budgetBytes: 100,
      bytes: () => 1,
      render: async (tile) => `image:${tile.key}`,
      dispose: (image) => disposed.push(image),
    })
    const view = cache.client()
    view.hold([job('a')])
    await flush()
    view.hold([job('b')])
    await flush()
    // a, released, made room for b by the capacity, not the budget.
    expect(disposed).toEqual(['image:a'])
    expect(pageTileCacheBookkeeping(cache)).toEqual({
      sizes: 1,
      releasedAt: 0,
      images: 1,
      drawnTiles: 1,
    })
    view.dispose()
    expect(pageTileCacheBookkeeping(cache).releasedAt).toBe(1)
    cache.clear()
    expect(pageTileCacheBookkeeping(cache)).toEqual({
      sizes: 0,
      releasedAt: 0,
      images: 0,
      drawnTiles: 0,
    })
  })

  it('keeps no release time for a tile let go before it was drawn', async () => {
    const h = harness(4, 1)
    const client = h.cache.client()
    client.hold([job('a'), job('b')])
    await flush()
    client.dispose()
    await flush()
    expect(pageTileCacheBookkeeping(h.cache)).toEqual({
      sizes: 0,
      releasedAt: 0,
      images: 0,
      drawnTiles: 0,
    })
  })

  it('disposes every image on each way out: budget, capacity, trim and clear', async () => {
    const live = new Set<string>()
    let drawn = 0
    const cache = createPageTileCache<string>({
      capacity: 3,
      concurrency: 2,
      budgetBytes: 4,
      bytes: () => 1,
      render: async (tile) => {
        const image = `image:${tile.key}:${drawn++}`
        live.add(image)
        return image
      },
      dispose: (image) => live.delete(image),
    })
    const view = cache.client()
    for (const keys of [['a', 'b'], ['c', 'd'], ['e'], ['a', 'f']]) {
      view.hold(keys.map((key) => job(key)))
      await flush()
    }
    expect(live.size).toBeLessThanOrEqual(4)
    cache.dropTiles()
    view.dispose()
    cache.dropTiles()
    expect(live.size).toBe(0)
    view.hold([job('g')])
    await flush()
    cache.clear()
    expect(live.size).toBe(0)
    expect(pageTileCacheBookkeeping(cache)).toEqual({
      sizes: 0,
      releasedAt: 0,
      images: 0,
      drawnTiles: 0,
    })
  })
})
