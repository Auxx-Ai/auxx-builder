import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS } from '../../../editor/snap/settings'
import { markupHistory, testLine, testRectangle } from '../../commands/test-fixtures'
import { pdfSnapCandidates, pdfSnapPoint } from '../../snap/provider'
import { pageToStack, stackPages } from '../../view/page-layout'
import type { PdfToolPreview } from '../common'
import {
  cycledSnapSettings,
  cycledToolPointer,
  endsAcquiredPoints,
  pdfModKeyChange,
  previewSnappedCursor,
  toolCursorKey,
} from './use-pdf-tool-snap-assist'

describe('drawing tool snap assist (pdf-edit-snapping.md, PES-4)', () => {
  // The rectangle spans (80, 90)–(120, 110): near its lower-left corner lie the corner, and the
  // nearest points of two sides.
  const document = markupHistory([testLine('a'), testRectangle('b')]).document
  const query = { document, pageId: 'page-1', point: { x: 80.3, y: 90.2 }, mmPerPixel: 0.1 }

  it('gives the tool a pointer that snaps to the Tab choice', () => {
    const stack = stackPages(document.pages, 0)
    const slot = stack.byId.get('page-1')!
    const candidates = pdfSnapCandidates(query)
    expect(candidates.length).toBeGreaterThan(1)
    expect(candidates[0].glyph).toBe('endpoint')
    for (const candidate of candidates) {
      const pointer = cycledToolPointer(
        { stack: pageToStack(slot, query.point), mmPerPixel: 0.1, shift: true },
        candidate,
        slot,
        DEFAULT_SNAP_SETTINGS,
      )
      expect(pointer.stack).toEqual(pageToStack(slot, candidate.point))
      expect(pointer.shift).toBe(true)
      // The tool snaps with the pointer's settings at the pointer's place: it lands on the choice.
      const snapped = pdfSnapPoint({ ...query, point: candidate.point }, { settings: pointer.snap })
      expect(snapped.glyph).toBe(candidate.glyph)
      expect(snapped.point.x).toBeCloseTo(candidate.point.x, 6)
      expect(snapped.point.y).toBeCloseTo(candidate.point.y, 6)
    }
  })

  it('leaves only the chosen kind on, whatever the user switched', () => {
    const settings = cycledSnapSettings({ ...DEFAULT_SNAP_SETTINGS, master: false }, 'midpoint')
    expect(settings.master).toBe(true)
    expect(settings.kinds.midpoint).toBe(true)
    expect(Object.entries(settings.kinds).filter(([, on]) => on)).toEqual([['midpoint', true]])
  })

  it('reads the snapped cursor of a preview and keys it by its place', () => {
    const preview = (glyph: 'endpoint' | null): PdfToolPreview => ({
      pageId: 'page-1',
      drafts: [],
      markers: [
        { at: { x: 1, y: 2 }, role: 'vertex' },
        { at: { x: 80, y: 90 }, role: 'cursor', glyph },
      ],
      guides: [],
      measurements: [],
    })
    expect(previewSnappedCursor(preview('endpoint'))).toEqual({
      pageId: 'page-1',
      point: { x: 80, y: 90 },
      glyph: 'endpoint',
    })
    expect(previewSnappedCursor(preview(null))).toBeNull()
    expect(previewSnappedCursor(null)).toBeNull()
    expect(toolCursorKey('page-1', { x: 80, y: 90 })).toBe(
      toolCursorKey('page-1', { x: 80.00000001, y: 90 }),
    )
    expect(toolCursorKey('page-1', { x: 80, y: 90 })).not.toBe(
      toolCursorKey('page-2', { x: 80, y: 90 }),
    )
  })

  it('never takes a crossing of tracking lines as a snapped cursor (it would become a cross)', () => {
    const acquired = [
      { key: 'a', point: { x: 200, y: 200 }, order: 0 },
      { key: 'b', point: { x: 220, y: 220 }, order: 1 },
    ]
    const snapped = pdfSnapPoint({ ...query, point: { x: 220.1, y: 200.1 } }, { acquired })
    expect(snapped.glyph).toBe('intersection')
    const marker = { at: snapped.point, role: 'cursor', glyph: snapped.glyph } as const
    const preview = (targetKey: string | null): PdfToolPreview => ({
      pageId: 'page-1',
      drafts: [],
      markers: [{ ...marker, targetKey }],
      guides: [],
      measurements: [],
    })
    expect(previewSnappedCursor(preview(snapped.targetKey))).toBeNull()
    // A real crossing of two lines is another key, and can be acquired.
    expect(previewSnappedCursor(preview('crossing:a|b'))?.glyph).toBe('intersection')
  })

  it('drops the crosses on a placed point and a finished object, not on a move', () => {
    const pointer = { stack: { x: 0, y: 0 }, mmPerPixel: 1 }
    expect(endsAcquiredPoints({ type: 'click', pointer })).toBe(true)
    expect(endsAcquiredPoints({ type: 'drag-end', pointer })).toBe(true)
    expect(endsAcquiredPoints({ type: 'double-click' })).toBe(true)
    expect(endsAcquiredPoints({ type: 'enter' })).toBe(true)
    expect(endsAcquiredPoints({ type: 'move', pointer })).toBe(false)
    expect(endsAcquiredPoints({ type: 'drag', pointer })).toBe(false)
  })
})

describe('the ⌘/Ctrl key for a tool that asks (pdf-detect-follow.md, DF39)', () => {
  const key = (name: string, down = false) => ({
    key: name,
    metaKey: down && name === 'Meta',
    ctrlKey: down && name === 'Control',
  })

  it('says a press of either, and not from a field', () => {
    expect(pdfModKeyChange('keydown', key('Meta', true), false)).toBe(true)
    expect(pdfModKeyChange('keydown', key('Control', true), false)).toBe(true)
    expect(pdfModKeyChange('keydown', key('Meta', true), true)).toBe(null)
  })

  it('says a release with neither left down, from a field too', () => {
    expect(pdfModKeyChange('keyup', key('Meta'), false)).toBe(false)
    expect(pdfModKeyChange('keyup', key('Meta'), true)).toBe(false)
    expect(pdfModKeyChange('keyup', { key: 'Meta', metaKey: false, ctrlKey: true }, false)).toBe(
      null,
    )
  })

  it('says nothing of other keys: a shortcut pressed with ⌘ leaves the held state alone', () => {
    expect(pdfModKeyChange('keydown', { key: 's', metaKey: true, ctrlKey: false }, false)).toBe(
      null,
    )
    expect(pdfModKeyChange('keyup', { key: 's', metaKey: true, ctrlKey: false }, false)).toBe(null)
  })
})
