import { describe, expect, it } from 'vitest'
import { selectAllMarkupsOnPage } from '../edit/commands'
import type { PdfDocument } from '../model/document'
import { createGuideLine } from '../model/guide-line'
import { defaultMarkupStyle, PDF_MARKUP_KINDS, type PdfMarkup } from '../model/markup'
import { guideLinesByPage } from '../guide-lines/picking'
import { pageToStack, stackPages } from '../view/page-layout'
import {
  matchingPdfPreset,
  PDF_PICK_GROUP_IDS,
  PDF_PICK_GROUPS,
  PDF_PICK_PRESETS,
  pdfExcludedGroupsText,
  pdfPickSkip,
  pdfPresetExcluded,
  pickGroupOfMarkup,
  skipsMarkup,
  withPdfPickGroup,
} from './pick-groups'
import { markupCandidatesAt, markupsByPage, markupsInStackMarquee } from './picking'
import { createPdfSelectionStore } from './selection'

function markup(id: string, kind: 'line' | 'link', extra: Partial<PdfMarkup> = {}): PdfMarkup {
  return {
    id,
    pageId: 'p0',
    kind,
    geometry:
      kind === 'line'
        ? { start: { x: 20, y: 50 }, end: { x: 100, y: 50 }, lineEnds: ['none', 'none'] }
        : {
            shape: 'rectangle',
            box: { center: { x: 60, y: 50 }, widthMm: 80, heightMm: 10, rotationDeg: 0 },
            action: { kind: 'url', url: 'https://example.com' },
          },
    subject: 'Line',
    author: 'A',
    statusId: 'none',
    layerId: 'markups',
    comments: [],
    createdAt: '2026-10-28T00:00:00Z',
    modifiedAt: '2026-10-28T00:00:00Z',
    locked: false,
    style: defaultMarkupStyle('line'),
    ...extra,
  } as PdfMarkup
}

const stack = stackPages(
  [{ id: 'p0', sourceIndex: 0, widthMm: 210, heightMm: 297, rotation: 0 as const }],
  0,
  undefined,
  10,
)
const at = pageToStack(stack.byId.get('p0')!, { x: 60, y: 50 })

describe('the PDF pick groups (pdf-selection-options.md)', () => {
  it('puts every markup kind in exactly one group', () => {
    const listed = PDF_PICK_GROUPS.flatMap((group) => group.kinds)
    expect([...listed].sort()).toEqual([...PDF_MARKUP_KINDS].sort())
    expect(new Set(listed).size).toBe(listed.length)
    expect(pickGroupOfMarkup('zone')).toBe('zones')
    expect(pickGroupOfMarkup('link')).toBe('links')
    expect(pickGroupOfMarkup('measure-count')).toBe('measurements')
    expect(pickGroupOfMarkup('stamp')).toBe('markups')
    expect(PDF_PICK_GROUPS.map((group) => group.id)).toEqual(PDF_PICK_GROUP_IDS)
  })

  it('skips nothing with every group on and locked markups allowed', () => {
    expect(pdfPickSkip([], true)).toBeNull()
    const locked = pdfPickSkip([], false)
    expect(skipsMarkup(locked, markup('a', 'line', { locked: true }))).toBe(true)
    expect(skipsMarkup(locked, markup('b', 'line'))).toBe(false)
    expect(skipsMarkup(pdfPickSkip(['links'], true), markup('c', 'link'))).toBe(true)
  })

  it('sets and matches the presets, and keeps menu order', () => {
    const takeoff = PDF_PICK_PRESETS.find((preset) => preset.id === 'takeoff-only')!
    const excluded = pdfPresetExcluded(takeoff)
    expect(excluded).not.toContain('zones')
    expect(excluded).toContain('markups')
    expect(matchingPdfPreset(excluded)).toBe('takeoff-only')
    expect(matchingPdfPreset([])).toBe('everything')
    expect(matchingPdfPreset(['zones'])).toBeNull()
    expect(withPdfPickGroup(['links'], 'zones', false)).toEqual(['zones', 'links'])
    expect(withPdfPickGroup(['zones', 'links'], 'zones', true)).toEqual(['links'])
    expect(pdfExcludedGroupsText(['zones', 'links', 'markups', 'guide-lines'])).toBe(
      'Markups, Zones, Links and 1 more',
    )
  })

  it('makes skipped markups and guide lines Tab-only and leaves them out of the marquee', () => {
    const lineMarkup = markup('l', 'line')
    const link = markup('k', 'link')
    const guide = createGuideLine({
      id: 'g',
      pageId: 'p0',
      direction: 'vertical',
      point: { x: 60, y: 0 },
    })
    const base = {
      byPage: markupsByPage([lineMarkup, link]),
      guideLines: { byPage: guideLinesByPage([guide]) },
    }
    const all = markupCandidatesAt(stack, base, at, 0.25)
    expect(all.every((c) => !c.cycleOnly)).toBe(true)
    const skipped = markupCandidatesAt(
      stack,
      { ...base, skip: pdfPickSkip(['links', 'guide-lines'], true) },
      at,
      0.25,
    )
    // Tab still lists them; hover and click take only the line.
    expect(skipped.map((c) => c.itemId).sort()).toEqual(['g', 'k', 'l'])
    expect(skipped.filter((c) => !c.cycleOnly).map((c) => c.itemId)).toEqual(['l'])
    const slot = stack.byId.get('p0')!
    const page = { minX: slot.left, minY: slot.bottom, maxX: slot.right, maxY: slot.top }
    expect(markupsInStackMarquee(stack, base, page, 'crossing').sort()).toEqual(['g', 'k', 'l'])
    expect(
      markupsInStackMarquee(
        stack,
        { ...base, skip: pdfPickSkip(['links', 'guide-lines'], true) },
        page,
        'crossing',
      ),
    ).toEqual(['l'])
  })

  it('skips locked markups in click, hover, marquee and Select All with Allow selecting locked off (PSO15)', () => {
    const open = markup('l', 'line')
    const locked = markup('x', 'line', { locked: true })
    const base = { byPage: markupsByPage([open, locked]) }
    const skip = pdfPickSkip([], false)
    const list = markupCandidatesAt(stack, { ...base, skip }, at, 0.25)
    // Tab still reaches the locked one; a click and hover take only the open one.
    expect(list.map((c) => c.itemId).sort()).toEqual(['l', 'x'])
    expect(list.filter((c) => !c.cycleOnly).map((c) => c.itemId)).toEqual(['l'])
    const slot = stack.byId.get('p0')!
    const page = { minX: slot.left, minY: slot.bottom, maxX: slot.right, maxY: slot.top }
    expect(markupsInStackMarquee(stack, { ...base, skip }, page, 'crossing')).toEqual(['l'])
    const document = { records: { markups: [open, locked] } } as unknown as PdfDocument
    const selection = createPdfSelectionStore()
    expect(selectAllMarkupsOnPage(document, selection, 'p0', new Set(), skip)).toBe(1)
    expect(selection.get().ids).toEqual(['l'])
  })

  it('leaves skipped groups out of Select All', () => {
    const document = {
      records: { markups: [markup('l', 'line'), markup('k', 'link')] },
    } as unknown as PdfDocument
    const selection = createPdfSelectionStore()
    expect(selectAllMarkupsOnPage(document, selection, 'p0')).toBe(2)
    expect(
      selectAllMarkupsOnPage(document, selection, 'p0', new Set(), pdfPickSkip(['links'], true)),
    ).toBe(1)
    expect(selection.get().ids).toEqual(['l'])
  })
})
