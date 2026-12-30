import { describe, expect, it, vi } from 'vitest'
import {
  createPdfSelectionStore,
  EMPTY_PDF_SELECTION,
  mergeSelection,
  pdfSelectionContentSnapshot,
  pdfSelectionStore,
  reduceSelection,
  releasePdfSelectionStore,
  withoutSessionMarkup,
} from './selection'

describe('mergeSelection', () => {
  it('replaces, adds and toggles, keeping the order of selection', () => {
    expect(mergeSelection(['a', 'b'], ['c', 'c'])).toEqual(['c'])
    expect(mergeSelection(['a', 'b'], ['b', 'c'], 'add')).toEqual(['a', 'b', 'c'])
    expect(mergeSelection(['a', 'b'], ['b', 'c'], 'toggle')).toEqual(['a', 'c'])
    expect(mergeSelection([], [], 'replace')).toEqual([])
  })
})

describe('reduceSelection', () => {
  it('returns the same state when nothing changes', () => {
    const state = reduceSelection(EMPTY_PDF_SELECTION, { type: 'select', ids: ['a'] })
    expect(reduceSelection(state, { type: 'select', ids: ['a'] })).toBe(state)
    expect(reduceSelection(state, { type: 'hover', id: null })).toBe(state)
    expect(reduceSelection(EMPTY_PDF_SELECTION, { type: 'clear' })).toBe(EMPTY_PDF_SELECTION)
    expect(reduceSelection(state, { type: 'retain', exists: () => true })).toBe(state)
  })

  it('retain drops deleted markups from the selection and the hover', () => {
    let state = reduceSelection(EMPTY_PDF_SELECTION, { type: 'select', ids: ['a', 'b', 'c'] })
    state = reduceSelection(state, { type: 'hover', id: 'b' })
    state = reduceSelection(state, { type: 'retain', exists: (id) => id !== 'b' })
    expect(state).toEqual({ ids: ['a', 'c'], hoveredId: null })
  })

  it('clear keeps the hover', () => {
    let state = reduceSelection(EMPTY_PDF_SELECTION, { type: 'select', ids: ['a'] })
    state = reduceSelection(state, { type: 'hover', id: 'a' })
    expect(reduceSelection(state, { type: 'clear' })).toEqual({ ids: [], hoveredId: 'a' })
  })
})

describe('selection store', () => {
  it('notifies only on change and answers has()', () => {
    const store = createPdfSelectionStore()
    const listener = vi.fn()
    store.subscribe(listener)
    store.select(['a'])
    store.select(['a'])
    store.select(['b'], 'add')
    expect(listener).toHaveBeenCalledTimes(2)
    expect(store.has('a') && store.has('b')).toBe(true)
    store.select(['a'], 'toggle')
    expect(store.has('a')).toBe(false)
    store.setHovered('b')
    expect(store.get()).toEqual({ ids: ['b'], hoveredId: 'b' })
  })

  it('keeps one store per presentation until released', () => {
    const first = pdfSelectionStore('pres-1')
    expect(pdfSelectionStore('pres-1')).toBe(first)
    expect(pdfSelectionStore('pres-2')).not.toBe(first)
    releasePdfSelectionStore('pres-1')
    expect(pdfSelectionStore('pres-1')).not.toBe(first)
    releasePdfSelectionStore('pres-1')
    releasePdfSelectionStore('pres-2')
  })
})

describe('what PdfApp subscribes to (pdfSelectionContentSnapshot)', () => {
  it('stays the same object through every hover action, and the listener is told', () => {
    const store = createPdfSelectionStore()
    store.select(['a', 'b'])
    const read = pdfSelectionContentSnapshot(store)
    const before = read()
    const told = vi.fn()
    store.subscribe(told)
    store.setHovered('c')
    expect(read()).toBe(before)
    store.setHovered('c', ['c', 'd'])
    expect(read()).toBe(before)
    store.setHovered(null)
    expect(read()).toBe(before)
    // Whatever shows hover still hears of it.
    expect(told).toHaveBeenCalledTimes(3)
    expect(store.get().hoveredId).toBeNull()
  })

  it('stays the same object when only the hovered markup goes (retain)', () => {
    const store = createPdfSelectionStore()
    store.select(['a'])
    store.setHovered('gone')
    const read = pdfSelectionContentSnapshot(store)
    const before = read()
    store.dispatch({ type: 'retain', exists: (id) => id !== 'gone' })
    expect(store.get().hoveredId).toBeNull()
    expect(read()).toBe(before)
  })

  it('changes with the ids and the edited group', () => {
    const store = createPdfSelectionStore()
    const read = pdfSelectionContentSnapshot(store)
    const empty = read()
    expect(empty).toEqual({ ids: [], editGroupId: null })
    store.select(['a'])
    const one = read()
    expect(one).not.toBe(empty)
    expect(one.ids).toEqual(['a'])
    store.dispatch({ type: 'edit-group', groupId: 'g', select: ['a'] })
    expect(read()).toEqual({ ids: ['a'], editGroupId: 'g' })
    expect(read()).not.toBe(one)
  })
})

describe('the markup a session edits (setUnselectable)', () => {
  it('drops it when set and keeps every route from selecting it', () => {
    const store = createPdfSelectionStore()
    store.select(['area', 'wall'])
    store.setUnselectable('area')
    expect(store.get().ids).toEqual(['wall'])
    // A plain row click replaces: the other selection goes and the markup does not come in.
    store.select(['area'])
    expect(store.get().ids).toEqual([])
    store.select(['area', 'wall'])
    expect(store.get().ids).toEqual(['wall'])
    store.select(['area'], 'add')
    store.select(['area'], 'toggle')
    expect(store.get().ids).toEqual(['wall'])
    store.selectPicked(['area'], 'add')
    expect(store.get().ids).toEqual(['wall'])
    store.editGroup('group', ['area'])
    expect(store.get().ids).toEqual([])
    expect(store.has('area')).toBe(false)
  })

  it('selects it again once the session has ended', () => {
    const store = createPdfSelectionStore()
    store.setUnselectable('area')
    store.setUnselectable(null)
    store.select(['area'])
    expect(store.get().ids).toEqual(['area'])
  })

  it('tells nobody when a refused pick changes nothing', () => {
    const store = createPdfSelectionStore()
    store.setUnselectable('area')
    const listener = vi.fn()
    store.subscribe(listener)
    store.select(['area'])
    expect(listener).not.toHaveBeenCalled()
  })
})

describe('withoutSessionMarkup', () => {
  it('takes the markup out, and answers the same list when it is not there', () => {
    const ids = ['a', 'b']
    expect(withoutSessionMarkup(ids, 'a')).toEqual(['b'])
    expect(withoutSessionMarkup(ids, 'c')).toBe(ids)
    expect(withoutSessionMarkup(ids, null)).toBe(ids)
  })
})
