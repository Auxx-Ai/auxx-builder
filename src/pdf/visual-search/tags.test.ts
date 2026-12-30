import { describe, expect, it } from 'vitest'
import { run, DrawnPage } from '../drawing/test-fixtures'
import type { VisualHit } from './model'
import {
  doorTagHit,
  doorTagTemplate,
  doorTagText,
  poseAt,
  runCentredAt,
  TAG_OFFSET,
} from './tag-fixtures'
import {
  excludeOtherTags,
  filterByTagLiteral,
  fitsTag,
  markHits,
  posePoint,
  readMark,
  tagPatternOf,
  tagLiteralsOf,
  tagPatternSource,
  tagPlaceholder,
  withMark,
} from './tags'
import type { PdfReader } from '../../integrations/pdf'
import { inProcessJobRunner } from '../../jobs'
import type { PdfReadTarget } from '../agent/document-reader-core'
import { drawnPageContent } from '../agent/page-content'
import { markupHistory, testMarkup } from '../commands/test-fixtures'
import { hitPageId } from './count-as'
import { VisualSearchStore } from './results-store'
import { runVisualSearch, type VisualSearchSources } from './run'
import { visualSearchJob } from './search-job'
import { findSimilarBox, findSimilarReason, templateFromBox } from './template-request'

describe('tag patterns by character class (P6)', () => {
  it('turns letters, digits and punctuation into a pattern', () => {
    expect(tagPatternSource('D1')).toBe('^[A-Z]\\d+$')
    expect(tagPatternSource('F-3a')).toBe('^[A-Z]\\-\\d+[a-z]$')
    expect(tagPatternSource('SW 12')).toBe('^[A-Z]{2}\\s*\\d+$')
    expect(tagPatternSource('101A')).toBe('^\\d+[A-Z]$')
    expect(tagPatternSource('(3)')).toBe('^\\(\\d+\\)$')
  })

  it('fits marks of the same shape, not others', () => {
    const tag = { pattern: tagPatternSource('D1') }
    expect(fitsTag(tag, 'D1')).toBe(true)
    expect(fitsTag(tag, 'D12')).toBe(true)
    expect(fitsTag(tag, ' W3 ')).toBe(true)
    expect(fitsTag(tag, 'DR1')).toBe(false)
    expect(fitsTag(tag, 'd1')).toBe(false)
    expect(fitsTag(tag, 'D1A')).toBe(false)
    expect(fitsTag({ pattern: tagPatternSource('F-3a') }, 'G-12b')).toBe(true)
    expect(fitsTag({ pattern: '(' }, 'D1')).toBe(false)
  })

  it("reads a template's text, joined in reading order, and its offset from the centroid", () => {
    // "D" and "1" as two runs on one baseline; centroid at (100, 100).
    const tag = tagPatternOf([run('D', 100, 101, 2), run('1', 101.2, 101, 2)], { x: 100, y: 100 })
    expect(tag?.literal).toBe('D1')
    expect(tag?.pattern).toBe('^[A-Z]\\d+$')
    expect(tag?.offset.x).toBeCloseTo(1.2)
    expect(tag?.offset.y).toBeCloseTo(2)
    // For the pictures: the font's height and the reading direction.
    expect(tag?.heightMm).toBeCloseTo(2)
    expect(tag?.angle).toBeCloseTo(0)
    // Two lines: the upper reads first.
    const twoLines = tagPatternOf([run('3-0', 100, 98, 1.5), run('D1', 100, 101, 1.5)], {
      x: 100,
      y: 100,
    })
    expect(twoLines?.literal).toBe('D1 3-0')
    expect(tagPatternOf([], { x: 0, y: 0 })).toBeNull()
    expect(tagPatternOf([run('  ', 0, 0)], { x: 0, y: 0 })).toBeNull()
  })
})

describe('marks read at hits (P10)', () => {
  const template = doorTagTemplate()

  it('poses template points: mirror, scale, turn, then move', () => {
    const p = posePoint(poseAt(10, 20, 90, true, 2), { x: 1, y: 0 })
    expect(p.x).toBeCloseTo(10)
    expect(p.y).toBeCloseTo(18)
  })

  it('reads an upright, a turned, a mirrored and a scaled tag', () => {
    for (const pose of [
      poseAt(200, 150),
      poseAt(300, 150, 90),
      poseAt(400, 150, 217),
      poseAt(500, 150, 0, true),
      poseAt(600, 150, 135, true),
      poseAt(700, 150, 30, false, 2),
    ]) {
      const hit = doorTagHit(pose)
      for (const turned of [true, false]) {
        const reading = readMark([doorTagText(pose, 'D7', turned)], hit, template)
        expect(reading).toEqual({ mark: 'D7', fits: true, found: true })
      }
    }
  })

  it('takes the fitting text nearest the tag, and ignores text outside the outline', () => {
    const pose = poseAt(200, 150, 90)
    const hit = doorTagHit(pose)
    const runs = [
      // A room name beside the tag, outside its outline.
      runCentredAt('D9', { x: 210, y: 150 }),
      // Two fitting marks inside: the one at the tag's place wins.
      runCentredAt('D3', posePoint(pose, { x: -TAG_OFFSET.x, y: -TAG_OFFSET.y }), 1.2),
      doorTagText(pose, 'D2'),
    ]
    expect(readMark(runs, hit, template).mark).toBe('D2')
  })

  it('reads a wrong tag as a mark that does not fit, and no text as none', () => {
    const pose = poseAt(200, 150, 45, true)
    const hit = doorTagHit(pose)
    expect(readMark([doorTagText(pose, 'WIN')], hit, template)).toEqual({
      mark: 'WIN',
      fits: false,
      found: true,
    })
    expect(readMark([runCentredAt('D1', { x: 260, y: 150 })], hit, template)).toEqual({
      mark: '',
      fits: false,
      found: false,
    })
    // A template without text reads nothing, and fits.
    expect(readMark([doorTagText(pose, 'D1')], hit, { ...template, tag: null })).toEqual({
      mark: '',
      fits: true,
      found: false,
    })
  })

  it('falls back to the template radius when the hit has no outline', () => {
    const pose = poseAt(200, 150, 180)
    const hit = { ...doorTagHit(pose), outlineMm: [] }
    expect(readMark([doorTagText(pose, 'D4')], hit, template).mark).toBe('D4')
  })

  it('lowers a hit with a different or missing tag to Review, once', () => {
    const pose = poseAt(200, 150)
    const hit = doorTagHit(pose)
    expect(withMark(hit, { mark: 'D1', fits: true, found: true })).toMatchObject({
      mark: 'D1',
      band: 'exact',
    })
    const lowered = withMark(hit, { mark: 'WIN', fits: false, found: true })
    expect(lowered).toMatchObject({ mark: 'WIN', band: 'review', notes: ['different-tag'] })
    expect(withMark(lowered, { mark: 'WIN', fits: false, found: true }).notes).toEqual([
      'different-tag',
    ])
    expect(hit.band).toBe('exact')

    const poses = [poseAt(200, 150), poseAt(300, 150, 90), poseAt(400, 150)]
    const runs = [doorTagText(poses[0], 'D1'), doorTagText(poses[1], 'D2')]
    const marked = markHits(
      runs,
      poses.map((p) => doorTagHit(p)),
      template,
    )
    expect(marked.map((h) => [h.mark, h.band])).toEqual([
      ['D1', 'exact'],
      ['D2', 'exact'],
      ['', 'review'],
    ])
    expect(markHits(runs, [doorTagHit(poses[0])], { ...template, tag: null })[0].mark).toBe('')
  })

  it('filters by the literal only when asked (off by default)', () => {
    const hits = [{ mark: 'D1' }, { mark: 'd1 ' }, { mark: 'D2' }, {}]
    expect(filterByTagLiteral(hits, undefined)).toHaveLength(4)
    expect(filterByTagLiteral(hits, '')).toHaveLength(4)
    expect(filterByTagLiteral(hits, 'D1')).toEqual([{ mark: 'D1' }, { mark: 'd1 ' }])
    // Several tags, separated by commas (the Only value).
    expect(filterByTagLiteral(hits, 'D1, D2')).toHaveLength(3)
    expect(filterByTagLiteral(hits, ' , ')).toHaveLength(4)
  })
})

describe('the Only switch (SSR-7)', () => {
  it("shows a tag's shape as its placeholder", () => {
    expect(tagPlaceholder('FS2-3')).toBe('AA0-0')
    expect(tagPlaceholder('F-3a')).toBe('A-0a')
    expect(tagPlaceholder(' SW  12 ')).toBe('AA 00')
  })

  it('reads its value as tags separated by commas', () => {
    expect(tagLiteralsOf('FS2-3, FS2-4,,FS2-3 ')).toEqual(['FS2-3', 'FS2-4'])
    expect(tagLiteralsOf(undefined)).toEqual([])
  })

  it('leaves out hits with other tags as Not counted, keeping other reasons', () => {
    const at = (mark: string, excluded?: 'legend') =>
      ({ id: mark, mark, ...(excluded && { excluded }) }) as unknown as VisualHit
    const page = {
      documentId: 'd',
      pageIndex: 0,
      hits: [at('FS2-3'), at('FS2-4'), at('FS1-1', 'legend')],
      similar: [],
      ms: 0,
    }
    expect(excludeOtherTags(page, undefined)).toBe(page)
    const only = excludeOtherTags(page, 'fs2-3')
    expect(only.hits.map((hit) => hit.excluded)).toEqual([undefined, 'other-tag', 'legend'])
    expect(excludeOtherTags(page, 'FS2-3, FS2-4').hits.map((hit) => hit.excluded)).toEqual([
      undefined,
      undefined,
      'legend',
    ])
  })
})

describe('template-request', () => {
  /** An asymmetric flag: a mast and a triangle, turned by `turn` and mirrored, at (x, y). */
  function flag(page: DrawnPage, x: number, y: number, turn = 0, mirrored = false) {
    const at = (px: number, py: number): [number, number] => {
      const mx = mirrored ? -px : px
      return [
        x + mx * Math.cos(turn) - py * Math.sin(turn),
        y + mx * Math.sin(turn) + py * Math.cos(turn),
      ]
    }
    page.line([at(0, 0), at(0, 4), at(2, 3), at(0, 2)])
  }

  function drawnSheet() {
    const page = new DrawnPage()
    flag(page, 20, 20)
    flag(page, 60, 20, Math.PI / 2)
    flag(page, 100, 20, 0, true)
    page.line([
      [20, 60],
      [24, 60],
      [24, 64],
    ])
    page.segment(0, 100, 200, 100)
    return page.linework()
  }

  describe('Visual Search from the section (SSR-1 UI over the set walk)', () => {
    const linework = drawnSheet()
    const document = markupHistory().document
    const fileReader = async () => ({ linework: async () => linework }) as unknown as PdfReader
    const target: PdfReadTarget = {
      documentId: document.documentId,
      source: 'screen',
      document,
      activePageId: document.pages[0].id,
      pageText: async () => ({ pageIndex: 0, runs: [] }),
      renderPage: () => Promise.reject(new Error('none')),
      contentOf: (pageId) => drawnPageContent(document, pageId, fileReader),
      fileReader,
    }
    const sources: VisualSearchSources = {
      target: async () => target,
      index: async () => null,
      runner: inProcessJobRunner({ handlers: { 'pdf.visual-search': visualSearchJob } }),
    }

    it('makes a template from a box and finds it turned and mirrored through the walk', async () => {
      const pageId = document.pages[0].id
      const template = await templateFromBox({
        document,
        pageId,
        box: { minX: 18, minY: 18, maxX: 24, maxY: 26 },
        sources,
      })
      if (typeof template === 'string') throw new Error(template)
      expect(template.segments).toHaveLength(12)
      expect(template.originMm?.x).toBeGreaterThan(18)
      expect(
        typeof (await templateFromBox({
          document,
          pageId,
          box: { minX: 150, minY: 150, maxX: 160, maxY: 160 },
          sources,
        })),
      ).toBe('string')
      const store = new VisualSearchStore()
      store.setTemplate(template, pageId)
      const options = { ...store.getState().options, scope: { kind: 'page' as const } }
      const runId = store.begin(0)
      await runVisualSearch(
        {
          templates: [template],
          options,
          origin: { documentId: document.documentId, pageId },
          signal: new AbortController().signal,
          status: false,
          thumbnails: 400,
          onPage: ({ result, thumbnails }) => store.addPage(runId, result, thumbnails),
          onProgress: (done, total) => store.setProgress(runId, done, total),
        },
        sources,
      )
      store.finish(runId)
      const state = store.getState()
      expect(state.phase).toBe('done')
      expect(state.progress).toEqual({ done: 1, total: 1 })
      const hits = state.pages[0].hits
      expect(hits).toHaveLength(3)
      const byX = [...hits].sort((a, b) => a.pose.x - b.pose.x)
      expect(byX.map((hit) => hit.pose.mirrored)).toEqual([false, false, true])
      expect(byX[1].pose.rotation).toBeCloseTo(Math.PI / 2, 5)
      expect(state.thumbnails.get(byX[0].id)?.length).toBeGreaterThanOrEqual(12)
      expect(hitPageId(document, byX[0])).toBe(pageId)
    })

    it('offers Find similar on one count or rectangle', () => {
      const count = testMarkup(
        'measure-count' as never,
        {
          points: [
            { x: 5, y: 5 },
            { x: 50, y: 50 },
          ],
        } as never,
      )
      const rectangle = testMarkup('rectangle', {
        box: { x: 10, y: 10, widthMm: 4, heightMm: 6 },
      } as never)
      expect(findSimilarReason([count])).toBeNull()
      expect(findSimilarReason([count, rectangle])).not.toBeNull()
      expect(findSimilarBox(count, { x: 49, y: 49 })?.box).toEqual({
        minX: 44,
        minY: 44,
        maxX: 56,
        maxY: 56,
      })
    })
  })
})
