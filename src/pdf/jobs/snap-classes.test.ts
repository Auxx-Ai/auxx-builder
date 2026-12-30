/**
 * The `pdf.snap-classes` job and its wiring: a reader's page classified in process, through the
 * linework cache, to the snap content.
 */
import { describe, expect, it, vi } from 'vitest'
import { PDF_SNAP_RELEVANCE, PDF_WALL_PAIRS, snapClassesTimeoutMs } from '../../config/pdf-policy'
import { inProcessJobRunner } from '../../jobs'
import { MM_PER_POINT } from '../../units/paper'
import { snapClassesOf } from '../drawing/snap-classes'
import { DrawnPage, framingPlan, run } from '../drawing/test-fixtures'
import { readSheetFurniture } from '../drawing/sheet-furniture'
import { readWallPairs } from '../drawing/wall-pairs'
import { snapClassesRequestOf, pageLineworkSnapContent } from '../snap/content'
import { SNAP_CLASS } from '../snap/snap-class'
import { createReaderLineworkCache } from '../view/linework-cache'
import type { JobRunner } from '../../jobs'
import { flushMacrotasks } from '../../test-support/async'
import {
  prepareWallPairs,
  readerSnapClasses,
  registerSnapClassesJob,
  runSnapClasses,
} from './snap-classes'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('pdf.snap-classes (SR-1)', () => {
  it('classifies a reader’s page through the cache; the snap content hands the classes out', async () => {
    registerSnapClassesJob()
    const { linework, runs } = framingPlan()
    const reads: unknown[] = []
    const reader = {
      linework: async (
        _pageIndex: number,
        _signal?: AbortSignal,
        options?: { paths?: boolean },
      ) => {
        reads.push(options)
        return linework
      },
      layers: async () => [],
      pageText: async (pageIndex: number) => ({ pageIndex, runs }),
    }
    const cache = createReaderLineworkCache(reader, {
      classify: readerSnapClasses(reader, { runner: inProcessJobRunner() }),
    })
    // The pages are read with their paths (styles) when the cache classifies.
    expect(reads).toEqual([])
    const content = pageLineworkSnapContent(() => ({ cache, pageIndex: 0 }), {
      snapRules: () => snapClassesRequestOf({ ignore: { segments: [0], signatures: [] } }),
    })
    expect(content.linework?.('p1')?.status).toBe('loading')
    expect(reads).toEqual([{ paths: true }])
    await cache.load(0)
    expect(content.snapClasses?.('p1')).toBeNull()
    for (let i = 0; i < 20 && !content.snapClasses?.('p1'); i++) await tick()
    const classes = content.snapClasses!('p1')!
    expect(classes).toHaveLength(linework.segmentCount)
    // The ignore of the project applies.
    expect(classes[0]).toBe(SNAP_CLASS.ignored)
    expect(classes.some((value) => value === SNAP_CLASS.dimension)).toBe(true)
  })

  it('gives a dense page more time, by its segments, up to a cap', () => {
    const p = PDF_SNAP_RELEVANCE
    expect(snapClassesTimeoutMs(0)).toBe(p.classesTimeoutMs)
    expect(snapClassesTimeoutMs(10_000)).toBe(
      p.classesTimeoutMs + p.classesTimeoutPer100kSegmentsMs / 10,
    )
    // 100 Main Binding 1B A4.01, 307,786 segments: 12.7 s.
    expect(snapClassesTimeoutMs(307_786)).toBeCloseTo(12_694.65, 1)
    expect(snapClassesTimeoutMs(5_000_000)).toBe(p.classesTimeoutMaxMs)
  })

  it('cancels a job running past its time limit, counted from its start, not the queue', async () => {
    const { linework, runs } = framingPlan()
    let start: (() => void) | null = null
    // A runner whose job waits until `start`, then runs until cancelled.
    const runner = {
      run: (
        _kind: string,
        _input: unknown,
        options: { signal?: AbortSignal; onProgress?: () => void },
      ) =>
        new Promise((_resolve, reject) => {
          start = () => options.onProgress?.()
          options.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          )
        }),
    } as unknown as JobRunner
    const timers = vi.spyOn(globalThis, 'setTimeout')
    const limitArmed = () => timers.mock.calls.some(([, ms]) => ms === 20)
    const job = runSnapClasses({ linework, runs }, { runner, timeoutMs: 20 })
    let settled = false
    job.catch(() => {}).finally(() => (settled = true))
    await flushMacrotasks(2)
    // Queued: no limit yet, however long the queue takes.
    expect(limitArmed()).toBe(false)
    expect(settled).toBe(false)
    start!()
    expect(limitArmed()).toBe(true)
    timers.mockRestore()
    await expect(job).rejects.toMatchObject({ name: 'TimeoutError' })
    // The caller's own cancel stays an abort.
    const controller = new AbortController()
    const other = runSnapClasses({ linework, runs }, { runner, signal: controller.signal })
    controller.abort()
    await expect(other).rejects.toMatchObject({ name: 'AbortError' })
  })
})

/** Stroke glyphs in a unit box (0.7 wide, 1 high), as SHX draws them: one path per glyph. */
const GLYPHS: Record<string, [number, number][][]> = {
  '4': [
    [
      [0.5, 0],
      [0.5, 1],
      [0, 0.3],
      [0.7, 0.3],
    ],
  ],
  N: [
    [
      [0, 0],
      [0, 1],
      [0.7, 0],
      [0.7, 1],
    ],
  ],
  E: [
    [
      [0.7, 1],
      [0, 1],
      [0, 0],
      [0.7, 0],
    ],
    [
      [0, 0.5],
      [0.5, 0.5],
    ],
  ],
  W: [
    [
      [0, 1],
      [0.18, 0],
      [0.35, 0.6],
      [0.52, 0],
      [0.7, 1],
    ],
  ],
  A: [
    [
      [0, 0],
      [0.35, 1],
      [0.7, 0],
    ],
    [
      [0.17, 0.45],
      [0.53, 0.45],
    ],
  ],
  L: [
    [
      [0, 1],
      [0, 0],
      [0.6, 0],
    ],
  ],
}

/** `text` drawn in SHX strokes from (x, y), 2.5 mm high; the segments drawn. */
function drawShx(page: DrawnPage, text: string, x: number, y: number, h = 2.5): number[] {
  const first = page.segmentCount
  ;[...text].forEach((ch, k) => {
    const at = ([u, v]: [number, number]): [number, number] => [x + k * h * 0.95 + u * h, y + v * h]
    for (const line of GLYPHS[ch]) page.line(line.map(at))
  })
  return Array.from({ length: page.segmentCount - first }, (_, k) => first + k)
}

/** A page frame whose user space unit is one millimetre. */
const MM_FRAME = { view: [0, 0, 300, 300], userUnit: 1 / MM_PER_POINT }

describe('prepareWallPairs', () => {
  const RATIO = 100
  const wallPage = (clutter = 0) => {
    const page = new DrawnPage()
    page.segment(10, 10, 110, 10)
    page.segment(10, 13, 110, 13)
    for (let i = 0; i < clutter; i++) {
      const x = 300 + (i % 200) * 2
      const y = 300 + Math.floor(i / 200) * 2
      page.segment(x, y, x + 0.5, y)
    }
    return page.linework()
  }
  const counting = () => {
    const runner = inProcessJobRunner()
    const run = vi.fn(runner.run.bind(runner)) as JobRunner['run']
    return { ...runner, run } as JobRunner
  }

  it('makes a page over the inline limit readable, classifying it in the job', async () => {
    const linework = wallPage(PDF_WALL_PAIRS.inlineSegments)
    expect(readWallPairs(linework, RATIO).truncated).toBe(true)
    await prepareWallPairs(linework, RATIO, [], { runner: inProcessJobRunner() })
    const read = readWallPairs(linework, RATIO)
    expect(read.truncated).toBe(false)
    expect(read.walls).toHaveLength(1)
  })
  it('classifies once per page and scale, and shares a reading already running', async () => {
    const linework = wallPage()
    const runner = counting()
    await Promise.all([
      prepareWallPairs(linework, RATIO, [], { runner }),
      prepareWallPairs(linework, RATIO, [], { runner }),
    ])
    await prepareWallPairs(linework, RATIO, [], { runner })
    expect(runner.run).toHaveBeenCalledTimes(1)
    await prepareWallPairs(linework, RATIO * 2, [], { runner })
    expect(runner.run).toHaveBeenCalledTimes(2)
  })
  it('classifies again when text is added to a reading made without it', async () => {
    const linework = wallPage()
    const runner = counting()
    await prepareWallPairs(linework, RATIO, [], { runner })
    await prepareWallPairs(linework, RATIO, [run('A', 0, 0)], { runner })
    expect(runner.run).toHaveBeenCalledTimes(2)
  })
  it('classifies again for other furniture, and leaves furniture out of the walls', async () => {
    const page = new DrawnPage()
    page.segment(10, 10, 110, 10)
    page.segment(10, 13, 110, 13)
    const linework = page.linework()
    const runner = counting()
    await prepareWallPairs(linework, RATIO, [], { runner })
    expect(readWallPairs(linework, RATIO).walls).toHaveLength(1)
    const pages = Array.from({ length: 6 }, () => linework)
    const furniture = readSheetFurniture(pages)!
    await prepareWallPairs(linework, RATIO, [], { runner, furniture })
    await prepareWallPairs(linework, RATIO, [], { runner, furniture })
    expect(runner.run).toHaveBeenCalledTimes(2)
    expect(readWallPairs(linework, RATIO).walls).toEqual([])
  })
  it('leaves a page it cannot classify to readWallPairs, without rejecting', async () => {
    const linework = wallPage(PDF_WALL_PAIRS.inlineSegments)
    const runner = { run: () => Promise.reject(new Error('worker gone')) } as unknown as JobRunner
    await expect(prepareWallPairs(linework, RATIO, [], { runner })).resolves.toBeUndefined()
    expect(readWallPairs(linework, RATIO).truncated).toBe(true)
  })
  it('does not start on a page past the prepared limit', async () => {
    const linework = {
      ...wallPage(),
      segmentCount: PDF_WALL_PAIRS.preparedSegments + 1,
    }
    const runner = counting()
    await prepareWallPairs(linework, RATIO, [], { runner })
    expect(runner.run).not.toHaveBeenCalled()
  })
})

describe('pdf.snap-classes with SHX text (SR-4)', () => {
  const plan = () => {
    let boxed: number[] = []
    let detected: number[] = []
    const fixture = framingPlan({
      extra: (page) => {
        boxed = drawShx(page, '4', 120, 60)
        detected = drawShx(page, 'NEWWALL', 55, 28)
      },
    })
    return { ...fixture, boxed, detected }
  }
  /** AutoCAD's annotation over the boxed label, as pdf.js lists it. */
  const shxAnnotation = {
    subtype: 'Square',
    titleObj: { str: 'AutoCAD SHX Text' },
    contentsObj: { str: '4' },
    rect: [119.8, 59.8, 122.2, 62.7],
  }

  it('marks the strokes of an SHX annotation box and of detected rows shx, end to end', async () => {
    registerSnapClassesJob()
    const { linework, runs, boxed, detected } = plan()
    const annotationReads: number[] = []
    const reader = {
      linework: async () => linework,
      layers: async () => [],
      pageText: async (pageIndex: number) => ({ pageIndex, runs }),
      pageAnnotations: async (pageIndex: number) => {
        annotationReads.push(pageIndex)
        return {
          annotations: [shxAnnotation, { subtype: 'Link', rect: [0, 0, 1, 1] }],
          frame: MM_FRAME,
        }
      },
    }
    const classify = readerSnapClasses(reader, { runner: inProcessJobRunner() })
    const signal = new AbortController().signal
    // Before SHX (no shx input): the glyph strokes are drawing linework.
    const before = snapClassesOf(linework, { runs })
    expect([...boxed, ...detected].some((s) => before[s] === SNAP_CLASS.shx)).toBe(false)

    const classes = await classify(0, linework, { basis: 'a' }, signal)
    for (const s of [...boxed, ...detected]) expect(classes[s]).toBe(SNAP_CLASS.shx)
    // Gridlines and the dimension line stay what they were.
    expect(classes.filter((value) => value === SNAP_CLASS.shx)).toHaveLength(
      boxed.length + detected.length,
    )
    const rows = classify.shx(0)!
    expect(rows.rows.map((row) => row.text ?? 'detected')).toEqual(['4', 'detected'])
    // The box's strokes are told apart from the detector's (R16).
    expect(Array.from(rows.boxed ?? [])).toEqual([...boxed].sort((x, y) => x - y))

    // Classifying again with other rules uses the SHX found, without reading the annotations;
    // an ignored SHX stroke stays ignored.
    const again = await classify(
      0,
      linework,
      { basis: 'b', ignore: { segments: [boxed[0]], signatures: [] } },
      signal,
    )
    expect(annotationReads).toEqual([0])
    expect(again[boxed[0]]).toBe(SNAP_CLASS.ignored)
    for (const s of [...boxed.slice(1), ...detected]) expect(again[s]).toBe(SNAP_CLASS.shx)
  })

  it('finds detected rows when the reader cannot list annotations', async () => {
    const { linework, runs, detected, boxed } = plan()
    const classify = readerSnapClasses(
      { layers: async () => [], pageText: async (pageIndex: number) => ({ pageIndex, runs }) },
      { runner: inProcessJobRunner() },
    )
    const classes = await classify(0, linework, { basis: '' }, new AbortController().signal)
    for (const s of detected) expect(classes[s]).toBe(SNAP_CLASS.shx)
    // A lone character without its box is a known miss of the detector.
    expect(classes[boxed[0]]).not.toBe(SNAP_CLASS.shx)
  })
})
