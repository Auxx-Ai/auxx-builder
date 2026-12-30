import { describe, expect, it } from 'vitest'
import type { PdfDocument, PdfPage, PdfPageRotation } from './document'
import {
  createHeaderFooter,
  formatFieldDate,
  headerFooterLayout,
  headerFooterListErrors,
  headerFooterMarkups,
  headerFooterPageIds,
  type PdfFieldRun,
  type PdfHeaderFooter,
  resolveFieldText,
  slotOverlapWarning,
} from './header-footer'

const page = (n: number, rotation: PdfPageRotation = 0, size = { w: 210, h: 297 }): PdfPage => ({
  id: `p${n}`,
  sourceIndex: n - 1,
  label: n === 1 ? 'Cover' : `A-${100 + n}`,
  widthMm: size.w,
  heightMm: size.h,
  rotation,
  scaleRegions: [],
})

const doc = (count = 6, rotation: PdfPageRotation = 0) =>
  ({
    name: 'Smith Garage',
    pages: Array.from({ length: count }, (_, i) => page(i + 1, rotation)),
    records: { headerFooters: [] as PdfHeaderFooter[] },
  }) as unknown as PdfDocument

const lit = (text: string): PdfFieldRun => ({ kind: 'literal', text })
const field = (name: Extract<PdfFieldRun, { kind: 'field' }>['field'], format?: object) =>
  ({ kind: 'field', field: name, ...(format ? { format } : {}) }) as PdfFieldRun

const NOW = new Date(2026, 9, 12, 15, 30)

const setup = (patch: Partial<PdfHeaderFooter> = {}): PdfHeaderFooter => ({
  ...createHeaderFooter('hf', 'Submittal footer'),
  ...patch,
})

describe('header and footer fields', () => {
  it('resolves page number and count over the document, label, name, author and dates', () => {
    const d = doc()
    const s = setup({
      slots: {
        ...setup().slots,
        footerRight: [lit('Page '), field('page-number'), lit(' of '), field('page-count')],
        footerLeft: [
          field('document-name'),
          lit(' · '),
          field('page-label'),
          lit(' · '),
          field('author'),
        ],
        headerRight: [
          field('date', { date: 'iso' }),
          lit(' '),
          field('date', { date: 'long', dateSource: 'fixed' }),
        ],
      },
      fixedDate: '2026-01-05',
      skipFirst: true,
    })
    const layout = headerFooterLayout(d, s, d.pages[1], NOW, { author: 'Ann' })
    const text = (slot: string) => layout?.slots.find((item) => item.slot === slot)?.text
    // Skip first page does not renumber: the second page is still page 2 of 6.
    expect(text('footerRight')).toBe('Page 2 of 6')
    expect(text('footerLeft')).toBe('Smith Garage · A-102 · Ann')
    expect(text('headerRight')).toBe('2026-10-12 January 5, 2026')
    expect(headerFooterLayout(d, s, d.pages[0], NOW)).toBeNull()
  })

  it('formats dates', () => {
    const date = { year: 2026, month: 3, day: 7 }
    expect(formatFieldDate(date, 'iso')).toBe('2026-03-07')
    expect(formatFieldDate(date, 'short')).toBe('3/7/2026')
    expect(formatFieldDate(date, 'long')).toBe('March 7, 2026')
  })

  it('runs Bates numbers over the pages the setup applies to', () => {
    const d = doc(8)
    const s = setup({
      skipFirst: true,
      parity: 'odd',
      bates: { prefix: 'ABC-', start: 104, digits: 6, suffix: '' },
      slots: { ...setup().slots, footerCenter: [field('bates')] },
    })
    // Pages 2 to 8, odd page numbers: 3, 5, 7.
    expect(headerFooterPageIds(d, s)).toEqual(['p3', 'p5', 'p7'])
    const bates = ['p3', 'p5', 'p7'].map(
      (id) =>
        headerFooterLayout(d, s, d.pages.find((p) => p.id === id) as PdfPage, NOW)?.slots[0].text,
    )
    expect(bates).toEqual(['ABC-000104', 'ABC-000105', 'ABC-000106'])
  })

  it('reads ranges by number or label, saved selections, even pages and off setups', () => {
    const d = doc(6)
    expect(headerFooterPageIds(d, setup({ pages: { kind: 'range', text: '2-4, 6' } }))).toEqual([
      'p2',
      'p3',
      'p4',
      'p6',
    ])
    expect(
      headerFooterPageIds(d, setup({ pages: { kind: 'range', text: 'A-103-A-105' } })),
    ).toEqual(['p3', 'p4', 'p5'])
    expect(headerFooterPageIds(d, setup({ pages: { kind: 'range', text: '99' } }))).toEqual([])
    expect(
      headerFooterPageIds(d, setup({ pages: { kind: 'selected' }, pageIds: ['p5', 'gone', 'p1'] })),
    ).toEqual(['p1', 'p5'])
    expect(headerFooterPageIds(d, setup({ parity: 'even' }))).toEqual(['p2', 'p4', 'p6'])
    const off = setup({ enabled: false, slots: { ...setup().slots, footerLeft: [lit('x')] } })
    expect(headerFooterLayout(d, off, d.pages[0], NOW)).toBeNull()
  })

  it('resolves a slot as text', () => {
    const context = {
      pageIndex: 3,
      pageCount: 18,
      pageLabel: 'A-4',
      documentName: 'D',
      author: '',
      now: NOW,
      batesIndex: 0,
    }
    expect(
      resolveFieldText(
        [lit('Page '), field('page-number'), lit(' of '), field('page-count')],
        context,
      ),
    ).toBe('Page 4 of 18')
  })
})

describe('header and footer layout', () => {
  const slots = (texts: Partial<Record<keyof PdfHeaderFooter['slots'], string>>) => {
    const out = setup().slots
    for (const [slot, text] of Object.entries(texts))
      out[slot as keyof typeof out] = [lit(text as string)]
    return out
  }

  it('places left, center and right slots at the margins, headers hang, footers stand', () => {
    const d = doc(1)
    const s = setup({
      slots: slots({ headerLeft: 'HL', headerCenter: 'HC', footerRight: 'FR\nsecond' }),
    })
    const layout = headerFooterLayout(d, s, d.pages[0], NOW)
    if (!layout) throw new Error('no layout')
    const [hl, hc, fr] = layout.slots
    const m = 12.7
    expect(hl.lines[0].start.x).toBeCloseTo(m, 3)
    // A header's box hangs from the top margin.
    expect(hl.box.center.y + hl.box.heightMm / 2).toBeCloseTo(297 - m, 6)
    expect(hl.lines[0].start.y).toBeLessThan(297 - m)
    expect(hc.lines[0].start.x + hc.lines[0].widthMm / 2).toBeCloseTo(105, 3)
    // A footer's box stands on the bottom margin; its last line is lowest.
    expect(fr.box.center.y - fr.box.heightMm / 2).toBeCloseTo(m, 6)
    expect(fr.lines).toHaveLength(2)
    expect(fr.lines[1].start.y).toBeLessThan(fr.lines[0].start.y)
    expect(fr.lines[0].start.x + fr.lines[0].widthMm).toBeCloseTo(210 - m, 3)
    expect(layout.overlaps).toEqual([])
  })

  it('lays a turned page out as displayed and maps it back to page mm', () => {
    const d = doc(1, 90)
    const s = setup({ slots: slots({ footerLeft: 'F' }) })
    const layout = headerFooterLayout(d, s, d.pages[0], NOW)
    const slot = layout?.slots[0]
    if (!slot) throw new Error('no slot')
    // Shown 297 wide by 210 high; its bottom edge is the page's right edge (x = 210).
    expect(slot.box.rotationDeg).toBe(90)
    expect(slot.box.widthMm).toBeCloseTo(297 - 2 * 12.7, 6)
    expect(slot.box.center.x + slot.box.heightMm / 2).toBeCloseTo(210 - 12.7, 6)
    // The text runs up the page (displayed left to right), starting at the displayed left margin.
    expect(slot.lines[0].start.y).toBeCloseTo(12.7, 3)
    expect(slot.lines[0].start.x).toBeGreaterThan(210 - 12.7 - slot.box.heightMm)
  })

  it('reports overlapping neighbors on the same row', () => {
    const d = doc(3)
    const long = 'A long footer text that runs well past the middle of the page'
    const s = setup({ slots: slots({ footerLeft: long, footerCenter: 'Center' }) })
    const layout = headerFooterLayout(d, s, d.pages[0], NOW)
    expect(layout?.overlaps).toEqual([{ slot: 'footerLeft', neighbor: 'footerCenter' }])
    expect(slotOverlapWarning(d, s, 'footerLeft', { now: NOW })).toBe(
      'Overlaps the center text on page 1.',
    )
    expect(slotOverlapWarning(d, s, 'headerLeft', { now: NOW })).toBeNull()
  })

  it('draws as unlisted text boxes, dimmed in the viewer', () => {
    const d = doc(2)
    d.records.headerFooters = [setup({ slots: slots({ footerCenter: 'X' }) })]
    const [box] = headerFooterMarkups(d, d.pages[1], NOW, { opacity: 0.7 })
    expect(box.kind).toBe('text-box')
    expect(box.pageId).toBe('p2')
    expect(box.style.opacity).toBe(0.7)
    expect(box.style.strokeColor).toBeNull()
    expect(box.geometry.paddingMm).toBe(0)
  })
})

describe('header and footer validation', () => {
  const pages = [{ widthMm: 210, heightMm: 297 }]
  it('accepts a new setup and refuses bad values', () => {
    expect(headerFooterListErrors([setup()], pages)).toEqual([])
    const bad = (patch: Partial<PdfHeaderFooter> | Record<string, unknown>) =>
      headerFooterListErrors([{ ...setup(), ...patch }], pages)
    expect(
      bad({ font: { family: 'inter', sizePt: 3, color: '#000000', bold: false } }),
    ).toHaveLength(1)
    expect(
      bad({ font: { family: 'inter', sizePt: 73, color: '#000000', bold: false } }),
    ).toHaveLength(1)
    expect(bad({ marginsMm: { top: 106, bottom: 0, left: 0, right: 0 } })).toHaveLength(1)
    expect(bad({ marginsMm: { top: 105, bottom: 0, left: 0, right: 0 } })).toEqual([])
    expect(bad({ bates: { prefix: '', start: 1, digits: 13, suffix: '' } })).toHaveLength(1)
    expect(bad({ bates: { prefix: '', start: 1, digits: 12, suffix: '' } })).toEqual([])
    expect(bad({ slots: { ...setup().slots, footerLeft: [lit('x'.repeat(501))] } })).toHaveLength(1)
    expect(bad({ slots: { ...setup().slots, footerLeft: [lit('a\nb\nc\nd')] } })).toHaveLength(1)
    expect(bad({ fixedDate: '2026-02-30' })).toHaveLength(1)
    expect(bad({ pages: { kind: 'selected' } })).toHaveLength(1)
    expect(bad({ pages: { kind: 'this' } })).toHaveLength(1)
    expect(bad({ extra: 1 })).toHaveLength(1)
    expect(headerFooterListErrors([setup(), setup({ id: 'other' })], pages)).toHaveLength(1)
  })
})
