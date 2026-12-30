import type { PDFDocumentProxy } from 'pdfjs-dist'
import { describe, expect, it } from 'vitest'
import {
  LINEWORK_HATCH,
  type LineworkGroup,
  type PageLinework,
  noJoinedLines,
} from '../../integrations/pdf/linework'
import { analyzeLinework } from '../../integrations/pdf/linework-analysis'
import { createPdfReader } from '../../integrations/pdf/reader'
import { hiddenMaskOf } from '../../integrations/pdf/hidden-ops'
import {
  PDF_LINEWORK_TOO_DENSE_MESSAGE,
  buildLineworkGrid,
  createLineworkCache,
  createLineworkIndex,
  createReaderLineworkCache,
} from './linework-cache'

/** A page from `[ax, ay, bx, by, group]` rows. */
function page(
  rows: readonly (readonly number[])[],
  groups: LineworkGroup[] = [],
  pageIndex = 0,
): PageLinework {
  const n = rows.length
  const coords = new Float64Array(4 * n)
  const segmentGroups = new Int32Array(n)
  rows.forEach((r, i) => {
    coords.set(r.slice(0, 4), 4 * i)
    segmentGroups[i] = r[4] ?? -1
  })
  return {
    pageIndex,
    segmentCount: n,
    coords,
    segmentGroups,
    segmentArcs: new Int32Array(n).fill(-1),
    segmentFlags: new Uint8Array(n).fill(3),
    arcs: [],
    groups,
    ...noJoinedLines(n),
    tooDense: false,
  }
}

const hidden: LineworkGroup = { conditions: [{ type: 'OCG', id: 'F' }], layerIds: ['F'] }

/** `page(rows)` with joined lines found as the reader does (each row its own path, one style). */
function joined(rows: readonly (readonly number[])[], hatchRows: readonly number[] = []) {
  const base = page(rows)
  const n = base.segmentCount
  for (const i of hatchRows) base.segmentFlags[i] |= LINEWORK_HATCH
  const analysis = analyzeLinework(
    {
      segmentCount: n,
      coords: base.coords,
      segmentGroups: base.segmentGroups,
      segmentFlags: base.segmentFlags,
      segmentPaths: Int32Array.from({ length: n }, (_, i) => i),
      pathStyles: new Int32Array(n),
      pathClips: new Int32Array(n),
      pathFlags: new Uint8Array(n),
    },
    { hatchMinLines: 1_000 },
  )
  return { ...base, ...analysis }
}

/** Dashes 5 mm long, 2 mm apart, along y = `y` from x 0 to about 100. */
const dashRows = (y: number) =>
  Array.from({ length: 15 }, (_, k) => [7 * k, y, 7 * k + 5, y] as const)

describe('linework index', () => {
  it('finds the nearest segments within a radius, nearest first', () => {
    const linework = page([
      [0, 0, 100, 0],
      [0, 5, 100, 5],
      [50, -200, 50, 200],
      [300, 300, 400, 400],
    ])
    const index = createLineworkIndex(linework, () => undefined)
    const hits = index.nearestSegments({ x: 48, y: 1 }, 3)
    expect(hits.map((h) => h.segment)).toEqual([0, 2])
    expect(hits[0].distanceMm).toBeCloseTo(1)
    expect(hits[0].point).toEqual({ x: 48, y: 0 })
    expect(hits[1].distanceMm).toBeCloseTo(2)
    expect(index.nearestSegments({ x: 350, y: 350.5 }, 1).map((h) => h.segment)).toEqual([3])
    expect(index.nearestSegments({ x: 200, y: 100 }, 5)).toEqual([])
  })

  it('agrees with a brute-force search on long diagonals', () => {
    const rows: number[][] = []
    for (let i = 0; i < 200; i++) {
      const a = (i * 37) % 900
      const b = (i * 53) % 600
      rows.push([a, b, (a * 7 + 311) % 900, (b * 3 + 97) % 600])
    }
    const linework = page(rows)
    const index = createLineworkIndex(linework, () => undefined, 10)
    for (const point of [
      { x: 100, y: 100 },
      { x: 455, y: 300 },
      { x: 800, y: 20 },
    ]) {
      const brute = rows
        .map((r, i) => {
          const [ax, ay, bx, by] = r
          const dx = bx - ax
          const dy = by - ay
          const t = Math.min(
            1,
            Math.max(0, ((point.x - ax) * dx + (point.y - ay) * dy) / (dx * dx + dy * dy)),
          )
          return { i, d: Math.hypot(point.x - ax - t * dx, point.y - ay - t * dy) }
        })
        .filter((h) => h.d <= 25)
        .map((h) => h.i)
        .sort((a, b) => a - b)
      const found = index
        .nearestSegments(point, 25)
        .map((h) => h.segment)
        .sort((a, b) => a - b)
      expect(found).toEqual(brute)
    }
  })

  it('leaves out segments in hidden layers', () => {
    const linework = page(
      [
        [0, 0, 10, 0, 0],
        [0, 1, 10, 1],
      ],
      [hidden],
    )
    const hiddenIndex = createLineworkIndex(linework, (id) => (id === 'F' ? false : undefined))
    expect(Array.from(hiddenIndex.visible)).toEqual([0, 1])
    expect(hiddenIndex.nearestSegments({ x: 5, y: 0 }, 2).map((h) => h.segment)).toEqual([1])
    const shown = createLineworkIndex(linework, () => true)
    expect(shown.nearestSegments({ x: 5, y: 0 }, 2).map((h) => h.segment)).toEqual([0, 1])
  })

  it('finds a joined line with the point in a gap between two dashes', () => {
    const linework = joined([...dashRows(0), [6, -20, 6, -10]])
    expect(linework.lineCount).toBe(1)
    const index = createLineworkIndex(linework, () => undefined)
    // (6, 0.5) lies in the gap from 5 to 7: no dash within 1 mm, the line is.
    expect(index.nearestSegments({ x: 6, y: 0.5 }, 1)).toEqual([])
    const [hit] = index.nearestLines({ x: 6, y: 0.5 }, 1)
    expect(hit).toMatchObject({ line: 0, point: { x: 6, y: 0 } })
    expect(hit.distanceMm).toBeCloseTo(0.5)
    expect(index.nearestLines({ x: 50, y: 30 }, 1)).toEqual([])
    // Segments name their line; `alone` leaves the dashes out and keeps the lone segment.
    const near = index.nearestSegments({ x: 3, y: -8 }, 9)
    expect(near.find((h) => h.segment === 0)?.line).toBe(0)
    expect(near.find((h) => h.segment === 15)?.line).toBe(-1)
    expect(
      index.nearestSegments({ x: 3, y: -8 }, 9, { alone: true }).map((h) => h.segment),
    ).toEqual([15])
    expect(index.linesInBox({ minX: 90, minY: -1, maxX: 95, maxY: 1 })).toEqual([0])
    expect(index.segmentsInBox({ minX: 90, minY: -1, maxX: 95, maxY: 1 })).not.toContain(15)
  })

  it('leaves hatch segments and lines out when asked', () => {
    const linework = joined([...dashRows(0), [0, 3, 100, 3]], [...dashRows(0).keys()])
    expect(linework.lineFlags[0] & LINEWORK_HATCH).toBeTruthy()
    const all = createLineworkIndex(linework, () => undefined)
    expect(all.hatch).toBe(true)
    expect(all.nearestSegments({ x: 2, y: 1 }, 3).map((h) => h.segment)).toEqual([0, 15])
    expect(all.nearestLines({ x: 6, y: 0 }, 1)).toHaveLength(1)
    const index = createLineworkIndex(linework, () => undefined, undefined, { hatch: false })
    expect(index.hatch).toBe(false)
    expect(index.visible[0]).toBe(0)
    expect(index.visibleLines[0]).toBe(0)
    expect(index.nearestSegments({ x: 2, y: 1 }, 3).map((h) => h.segment)).toEqual([15])
    expect(index.nearestLines({ x: 6, y: 0 }, 1)).toEqual([])
  })

  it('bounds the grid size on far-flung content', () => {
    const grid = buildLineworkGrid(page([[-1e6, -1e6, 1e6, 1e6]]), new Uint8Array([1]), 10)
    expect(grid.nx * grid.ny).toBeLessThanOrEqual(1_000_000)
    expect(grid.items.length).toBeGreaterThan(0)
  })
})

describe('linework cache', () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

  it('reads a page once and filters it per layer visibility, with the file defaults', async () => {
    let reads = 0
    const cache = createLineworkCache({
      read: async (pageIndex) => {
        reads++
        return page(
          [
            [0, 0, 10, 0, 0],
            [0, 1, 10, 1],
          ],
          [hidden],
          pageIndex,
        )
      },
      layerDefaults: async () => ({ F: false }),
    })
    let changes = 0
    cache.subscribe(() => changes++)
    expect(cache.state(2).status).toBe('loading')
    const byDefault = await cache.load(2)
    expect(byDefault?.nearestSegments({ x: 5, y: 0 }, 2).map((h) => h.segment)).toEqual([1])
    const shown = await cache.load(2, { F: true })
    expect(shown?.nearestSegments({ x: 5, y: 0 }, 2)).toHaveLength(2)
    expect(reads).toBe(1)
    expect(changes).toBe(1)
    const state = cache.state(2, { F: true })
    expect(state.status === 'ready' && state.index).toBe(shown)
  })

  it('keys its indexes by the hatch option', async () => {
    const cache = createLineworkCache({
      read: async () => joined(dashRows(0), [...dashRows(0).keys()]),
    })
    const withHatch = await cache.load(0)
    const withoutHatch = await cache.load(0, undefined, { hatch: false })
    expect(withHatch?.nearestLines({ x: 6, y: 0 }, 1)).toHaveLength(1)
    expect(withoutHatch?.nearestLines({ x: 6, y: 0 }, 1)).toEqual([])
    const state = cache.state(0, undefined, { hatch: false })
    expect(state.status === 'ready' && state.index).toBe(withoutHatch)
  })

  it('reports a too dense page and a failed read', async () => {
    const cache = createLineworkCache({
      read: async (pageIndex) => {
        if (pageIndex === 1) throw new Error('broken')
        return { ...page([]), tooDense: true }
      },
    })
    expect(await cache.load(0)).toBeNull()
    expect(cache.state(0)).toEqual({ status: 'too-dense', message: PDF_LINEWORK_TOO_DENSE_MESSAGE })
    await expect(cache.load(1)).rejects.toThrow('broken')
    expect(cache.state(1)).toEqual({ status: 'error' })
  })

  it('aborts a reading when its page is released or leaves the cache', async () => {
    const signals = new Map<number, AbortSignal>()
    const cache = createLineworkCache({
      maxPages: 2,
      read: (pageIndex, signal) => {
        signals.set(pageIndex, signal)
        return new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))),
        )
      },
    })
    const first = expect(cache.load(0)).rejects.toMatchObject({ name: 'AbortError' })
    cache.state(1)
    cache.release(1)
    expect(signals.get(1)?.aborted).toBe(true)
    cache.state(2)
    cache.state(3)
    await tick()
    expect(signals.get(0)?.aborted).toBe(true)
    expect(signals.get(2)?.aborted).toBe(false)
    await first
    cache.clear()
    expect(signals.get(3)?.aborted).toBe(true)
  })

  it('snap classes (SR-1): null until worked out, then the array; again when the rules change', async () => {
    const asked: string[] = []
    const pending: { basis: string; resolve: (value: Uint8Array) => void }[] = []
    const cache = createLineworkCache({
      read: async (pageIndex) => page([[0, 0, 10, 0]], [], pageIndex),
      classify: (_pageIndex, linework, request, signal) => {
        asked.push(request.basis)
        expect(signal.aborted).toBe(false)
        return new Promise((resolve) =>
          pending.push({
            basis: request.basis,
            resolve: () =>
              resolve(new Uint8Array(linework.segmentCount).fill(request.basis ? 8 : 1)),
          }),
        )
      },
    })
    let changes = 0
    cache.subscribe(() => changes++)
    // Not read yet: null, and asking does not start the reading.
    expect(cache.snapClasses(0)).toBeNull()
    expect(asked).toEqual([])
    await cache.load(0)
    expect(cache.snapClasses(0)).toBeNull()
    expect(cache.snapClasses(0)).toBeNull()
    expect(asked).toEqual([''])
    pending.shift()!.resolve(new Uint8Array())
    await tick()
    expect([...cache.snapClasses(0)!]).toEqual([1])
    const before = changes
    // The project ignores a line: classified again, the old classes meanwhile.
    const ignored = { basis: 'abc', ignore: { segments: [0], signatures: [] } }
    expect([...cache.snapClasses(0, ignored)!]).toEqual([1])
    expect(asked).toEqual(['', 'abc'])
    pending.shift()!.resolve(new Uint8Array())
    await tick()
    expect([...cache.snapClasses(0, ignored)!]).toEqual([8])
    expect(changes).toBe(before + 1)
  })

  it('snap classes: none without a classifier, on a too dense page, or after a failure', async () => {
    const plain = createLineworkCache({ read: async () => page([[0, 0, 1, 0]]) })
    await plain.load(0)
    expect(plain.snapClasses(0)).toBeNull()
    let calls = 0
    const cache = createLineworkCache({
      read: async (pageIndex) =>
        pageIndex === 1 ? { ...page([]), tooDense: true } : page([[0, 0, 1, 0]]),
      classify: async () => {
        calls++
        throw new Error('broken')
      },
    })
    await cache.load(0)
    await cache.load(1)
    expect(cache.snapClasses(1)).toBeNull()
    expect(cache.snapClasses(0)).toBeNull()
    await tick()
    expect(cache.snapClasses(0)).toBeNull()
    expect(calls).toBe(1)
  })

  it('snap classes: releasing the page aborts the classifying', async () => {
    let signal: AbortSignal | null = null
    const cache = createLineworkCache({
      read: async () => page([[0, 0, 1, 0]]),
      classify: (_i, _l, _r, s) => {
        signal = s
        return new Promise(() => {})
      },
    })
    await cache.load(0)
    cache.snapClasses(0)
    expect(signal!.aborted).toBe(false)
    cache.release(0)
    expect(signal!.aborted).toBe(true)
  })
})

/** `linework` with one path per segment, each with its index as ordinal. */
function withOrdinals(linework: PageLinework): PageLinework {
  const n = linework.segmentCount
  const all = Int32Array.from({ length: n }, (_, i) => i)
  return {
    ...linework,
    ordinalCount: n,
    paths: {
      count: n,
      firstSegment: all,
      segmentCount: new Int32Array(n).fill(1),
      style: new Int32Array(n),
      styles: [],
      ordinal: all,
    },
  }
}

describe('hidden drawing items in the index (HS-3)', () => {
  const box = { minX: -1000, minY: -1000, maxX: 1000, maxY: 1000 }

  it('leaves the mask’s segments out of every query', () => {
    const linework = withOrdinals(
      page([
        [0, 0, 100, 0],
        [0, 5, 100, 5],
      ]),
    )
    const index = createLineworkIndex(linework, () => undefined, 10, {
      hidden: hiddenMaskOf([0], 2),
    })
    expect([...index.visible]).toEqual([0, 1])
    expect(index.nearestSegments({ x: 50, y: 1 }, 10).map((hit) => hit.segment)).toEqual([1])
    expect(index.segmentsInBox(box)).toEqual([1])
  })

  it('stays as ever without a mask, without ordinals, or for another list', () => {
    const rows = [[0, 0, 100, 0]]
    const shown = (linework: PageLinework, hidden: ReturnType<typeof hiddenMaskOf>) => [
      ...createLineworkIndex(linework, () => undefined, 10, { hidden }).visible,
    ]
    expect(shown(withOrdinals(page(rows)), null)).toEqual([1])
    expect(shown(page(rows), hiddenMaskOf([0], 1))).toEqual([1])
    expect(shown(withOrdinals(page(rows)), hiddenMaskOf([0], 2))).toEqual([1])
  })

  it('a hidden dash breaks the joined line: the others answer alone', () => {
    const linework = withOrdinals(joined(dashRows(0)))
    expect(linework.lineCount).toBe(1)
    const whole = createLineworkIndex(linework, () => undefined)
    expect(whole.nearestSegments({ x: 1, y: 0 }, 2, { alone: true })).toEqual([])
    const index = createLineworkIndex(linework, () => undefined, 10, {
      hidden: hiddenMaskOf([3], linework.segmentCount),
    })
    expect(index.nearestLines({ x: 50, y: 0 }, 5)).toEqual([])
    expect(index.linesInBox(box)).toEqual([])
    expect(index.nearestSegments({ x: 1, y: 0 }, 2, { alone: true })[0]?.segment).toBe(0)
    expect(
      index.nearestSegments({ x: 22, y: 0 }, 2, { alone: true }).map((hit) => hit.segment),
    ).not.toContain(3)
  })

  it('an arc goes with its pieces', () => {
    const linework = withOrdinals(page([[0, 0, 1, 1]]))
    const arc = {
      center: { x: 0, y: 0 },
      radiusMm: 1,
      startAngle: 0,
      sweep: 1,
      group: -1,
      firstSegment: 0,
      segmentCount: 1,
    }
    const arcs = { ...linework, arcs: [arc] }
    expect(createLineworkIndex(arcs, () => undefined).visibleArcs).toEqual([0])
    const index = createLineworkIndex(arcs, () => undefined, 10, { hidden: hiddenMaskOf([0], 1) })
    expect(index.visibleArcs).toEqual([])
  })

  it('the cache keeps one index per visibility for the latest mask', async () => {
    const linework = withOrdinals(
      page([
        [0, 0, 100, 0],
        [0, 5, 100, 5],
      ]),
    )
    const cache = createLineworkCache({ read: async () => linework })
    await cache.load(0)
    const a = hiddenMaskOf([0], 2)
    const stateOf = (hidden: typeof a) => {
      const state = cache.state(0, undefined, { hidden })
      return state.status === 'ready' ? state.index : null
    }
    const plain = stateOf(null)
    const first = stateOf(a)!
    expect(stateOf(a)).toBe(first)
    expect(first).not.toBe(plain)
    expect(stateOf(hiddenMaskOf([1], 2))).not.toBe(first)
    expect(stateOf(a)).not.toBe(first)
    expect(stateOf(null)).toBe(plain)
  })
})

describe('reading a page for hiding (HS-3)', () => {
  it('the reader cache asks for ordinals only when told', async () => {
    const asked: unknown[] = []
    const reader = {
      linework: async (_i: number, _s?: AbortSignal, options?: unknown) => {
        asked.push(options)
        return page([])
      },
      layers: async () => [],
    }
    await createReaderLineworkCache(reader).load(0)
    await createReaderLineworkCache(reader, { ordinals: true }).load(0)
    expect(asked).toEqual([undefined, { ordinals: true }])
  })

  it('gives the reading itself, too dense pages too; a peek reads nothing', async () => {
    const reads: number[] = []
    const dense = { ...page([]), tooDense: true }
    const cache = createLineworkCache({
      read: async (pageIndex) => {
        reads.push(pageIndex)
        return dense
      },
    })
    expect(cache.peekLinework(0)).toBeNull()
    expect(reads).toEqual([])
    expect(await cache.linework(0)).toBe(dense)
    expect(cache.peekLinework(0)).toBe(dense)
    expect(reads).toEqual([0])
  })

  it('waits for the snap classes; null when there are none', async () => {
    const classes = new Uint8Array(1)
    const linework = page([[0, 0, 1, 1]])
    let calls = 0
    const cache = createLineworkCache({
      read: async () => linework,
      classify: async () => {
        calls++
        return classes
      },
    })
    expect(await cache.loadSnapClasses(0)).toBe(classes)
    expect(await cache.loadSnapClasses(0)).toBe(classes)
    expect(calls).toBe(1)
    const failing = createLineworkCache({
      read: async () => linework,
      classify: async () => {
        throw new Error('no')
      },
    })
    expect(await failing.loadSnapClasses(0)).toBeNull()
    const none = createLineworkCache({ read: async () => linework })
    expect(await none.loadSnapClasses(0)).toBeNull()
  })
})

describe('the reader’s linework cache and pdf.js pages', () => {
  it('frees a page dropped while its operator list is read, and a page read', async () => {
    const cleanups: number[] = []
    const lists = new Map<number, () => void>()
    const proxies = [0, 1].map((i) => ({
      view: [0, 0, 612, 792],
      userUnit: 1,
      rotate: 0,
      getOperatorList: () =>
        new Promise<{ fnArray: number[]; argsArray: unknown[] }>((resolve) =>
          lists.set(i, () => resolve({ fnArray: [], argsArray: [] })),
        ),
      cleanup: () => {
        cleanups.push(i)
        return true
      },
    }))
    const pdf = {
      numPages: 2,
      getPage: async (n: number) => proxies[n - 1],
      getOptionalContentConfig: () => Promise.reject(new Error('No layers.')),
    } as unknown as PDFDocumentProxy
    const forms = { prepare: async () => {}, setFormValues() {}, setEditingField() {} }
    const cache = createReaderLineworkCache(createPdfReader(pdf, forms))
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
    const first = cache.load(0)
    const second = cache.load(1)
    await settle()
    // Dropped while pdf.js reads its operator list: freed when the list arrives.
    cache.release(0)
    expect(cleanups).toEqual([])
    lists.get(0)!()
    await expect(first).rejects.toThrow()
    await settle()
    expect(cleanups).toEqual([0])
    // Read and kept by the cache: the page itself is freed, the linework stays.
    lists.get(1)!()
    await second
    await settle()
    expect(cleanups).toEqual([0, 1])
  })
})
