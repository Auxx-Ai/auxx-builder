/**
 * Guide lines and ruler settings on project Sheets as session aids: in the views, undoable in the
 * project history, shared by every tab over the store and by a store made again in the same window,
 * never saved, dirty, live or exported.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addGuideLinesMutation,
  moveGuideLinesMutation,
  setRulerOriginMutation,
  setRulerUnitsMutation,
} from '../commands/guide-lines'
import { clonePdfDocument } from '../model/document'
import { createGuideLine, guideLinesOf } from '../model/guide-line'
import { PROJECT_LIVE_SPEC } from '../live/project-live'
import { PROJECT_VIEW_MESSAGES, scopedProjectStore } from './project-store'
import {
  EMPTY_SESSION_GUIDES,
  forgetSessionGuides,
  keptSessionGuides,
  withoutSessionRulers,
} from './project-session-guides'
import { PROJECT_ID, projectFixture, SHEETS } from './project-test-fixtures'
import { sheetDocumentPage } from './sheet-page-document'

const line = (id: string, pageId = 'page-1') =>
  createGuideLine({ id, pageId, direction: 'horizontal', point: { x: 0, y: 100 } })

async function opened() {
  const fixture = await projectFixture()
  const onDirty = vi.fn()
  const store = fixture.open({ onDirty })
  await store.ready
  await store.load([SHEETS.a])
  return { ...fixture, store, onDirty }
}

beforeEach(() => forgetSessionGuides())

describe('project Sheets: session guide lines and ruler settings (SGL-1)', () => {
  it('adds, moves, undoes and redoes guide lines in the project history', async () => {
    const { store } = await opened()
    expect(store.capabilities).not.toHaveProperty('guideLines')
    expect(store.run(addGuideLinesMutation([line('g1')])).status).toBe('committed')
    expect(guideLinesOf(store.viewOf()).map((l) => l.id)).toEqual(['g1'])
    expect(store.run(moveGuideLinesMutation(['g1'], { x: 0, y: 20 })).status).toBe('committed')
    expect(guideLinesOf(store.viewOf())[0].point.y).toBe(120)
    expect(store.undo()).toBe(true)
    expect(guideLinesOf(store.viewOf())[0].point.y).toBe(100)
    expect(store.undo()).toBe(true)
    expect(guideLinesOf(store.viewOf())).toEqual([])
    expect(store.redo()).toBe(true)
    expect(guideLinesOf(store.viewOf()).map((l) => l.id)).toEqual(['g1'])
  })

  it('sets the ruler origin and units on the page view, undoable, other page edits refused', async () => {
    const { store } = await opened()
    expect(store.run(setRulerOriginMutation('page-2', { x: 10, y: 20 })).status).toBe('committed')
    expect(store.run(setRulerUnitsMutation(['page-2'], 'paper')).status).toBe('committed')
    const page = store.viewOf().pages.find((p) => p.id === 'page-2')!
    expect(page.rulerOrigin).toEqual({ x: 10, y: 20 })
    expect(page.rulerUnits).toBe('paper')
    expect(store.undo()).toBe(true)
    expect(store.viewOf().pages.find((p) => p.id === 'page-2')!.rulerUnits).toBeUndefined()
    // A page edit other than the two ruler fields stays refused.
    const now = store.viewOf()
    const relabel = clonePdfDocument(now)
    relabel.pages[0].label = 'X'
    relabel.pages[0].rulerOrigin = { x: 1, y: 1 }
    expect(store.applyView(now, relabel)).toEqual({
      status: 'rejected',
      errors: [PROJECT_VIEW_MESSAGES.pages],
    })
    // A page entry leaving the store for a document of its own drops them.
    const out = sheetDocumentPage(now.pages.find((p) => p.id === 'page-2')!, 0)
    expect(out.rulerOrigin).toBeUndefined()
    expect(withoutSessionRulers(out)).toBe(out)
  })

  it('is shared by every tab over the store and by a store made again in the window', async () => {
    const fixture = await opened()
    const { store } = fixture
    const a = scopedProjectStore(store, { scroll: () => ({}), documentId: 'sheets.a' })
    const b = scopedProjectStore(store, {
      scroll: () => ({ issueIds: ['bulletin-1'] }),
      documentId: 'sheets.b',
    })
    expect(a.run(addGuideLinesMutation([line('g1', 'page-2')])).status).toBe('committed')
    expect(guideLinesOf(b.viewOf()).map((l) => l.id)).toEqual(['g1'])
    // B's scroll shows page-2 only: its edit leaves the lines of other pages as they are.
    expect(a.run(addGuideLinesMutation([line('g0', 'page-1')])).status).toBe('committed')
    expect(b.run(moveGuideLinesMutation(['g1'], { x: 0, y: 5 })).status).toBe('committed')
    expect(
      guideLinesOf(a.viewOf())
        .map((l) => l.id)
        .sort(),
    ).toEqual(['g0', 'g1'])
    expect(keptSessionGuides(PROJECT_ID).guideLines).toHaveLength(2)
    // Another store of the project in this window (a Sheets tab opened again) starts with them.
    const again = fixture.open()
    await again.ready
    expect(
      guideLinesOf(again.viewOf())
        .map((l) => l.id)
        .sort(),
    ).toEqual(['g0', 'g1'])
    // A reload (a new window) has none.
    forgetSessionGuides()
    expect(keptSessionGuides(PROJECT_ID)).toBe(EMPTY_SESSION_GUIDES)
  })

  it('writes nothing, dirties no sheet and sends nothing live', async () => {
    const { store, storage, onDirty } = await opened()
    const noteLocalChange = vi.fn()
    store.attachLive(() => ({
      role: () => 'off',
      sheetLoaded: () => {},
      sheetEvicted: () => true,
      noteLocalChange,
      plan: () => ({ load: [], save: {} }),
      stored: () => {},
    }))
    const storedBefore = structuredClone(storage.stored(PROJECT_ID, SHEETS.a))
    expect(store.run(addGuideLinesMutation([line('g1')])).status).toBe('committed')
    expect(store.run(setRulerOriginMutation('page-1', { x: 5, y: 5 })).status).toBe('committed')
    expect(store.dirty()).toEqual({ sheets: [], setup: false, register: false })
    expect(onDirty).not.toHaveBeenCalled()
    expect(noteLocalChange).not.toHaveBeenCalled()
    await store.flush()
    expect(storage.stored(PROJECT_ID, SHEETS.a)).toEqual(storedBefore)
    expect(store.undo()).toBe(true)
    expect(noteLocalChange).not.toHaveBeenCalled()
    // The live document never syncs them.
    expect(PROJECT_LIVE_SPEC.ignore).toContain('sessionGuides')
  })

  it('a step with markups and guide lines saves the markups only', async () => {
    const { store, storage, single } = await opened()
    const first = single.records.markups.find((m) => m.pageId === 'page-1')!
    const result = store.run((candidate) => {
      candidate.records.markups = candidate.records.markups.filter((m) => m.id !== first.id)
      addGuideLinesMutation([line('g1')])(candidate, candidate)
    })
    expect(result.status).toBe('committed')
    expect(store.dirty().sheets).toEqual([SHEETS.a])
    await store.flush()
    const stored = storage.stored(PROJECT_ID, SHEETS.a) as unknown as Record<string, unknown>
    expect(stored.guideLines).toBeUndefined()
    expect(JSON.stringify(stored)).not.toContain('g1')
    expect(store.undo()).toBe(true)
    expect(guideLinesOf(store.viewOf())).toEqual([])
  })
})
