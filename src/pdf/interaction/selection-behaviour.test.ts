import { describe, expect, it } from 'vitest'
import { onModifierSelect } from '../../shell/setup-moments'
import type { GroupRecords } from '../commands/group-rules'
import { createPdfSelectionStore } from './selection'
import {
  DEFAULT_PDF_SELECTION_BEHAVIOUR,
  pdfClickMerge,
  pdfEmptyClickClears,
  pdfPressDrags,
  selectClickedMarkup,
  selectClickedString,
  takesLengthString,
} from './selection-behaviour'

/** a, b in g1; c loose. */
const records: GroupRecords = {
  groups: [{ id: 'g1', pageId: 'p', name: 'Group', rotationDeg: 0 }],
  markups: [{ id: 'a', groupId: 'g1' }, { id: 'b', groupId: 'g1' }, { id: 'c' }],
}
const multiple = { ...DEFAULT_PDF_SELECTION_BEHAVIOUR, selectMultiple: true }
const members = { ...DEFAULT_PDF_SELECTION_BEHAVIOUR, selectGroupMembers: true }

describe('Select Multiple (PSO3)', () => {
  it('toggles a plain click and keeps held keys first', () => {
    expect(pdfClickMerge(undefined, DEFAULT_PDF_SELECTION_BEHAVIOUR)).toBe('replace')
    expect(pdfClickMerge(undefined, multiple)).toBe('toggle')
    expect(pdfClickMerge('remove', multiple)).toBe('remove')
    expect(pdfClickMerge('add', DEFAULT_PDF_SELECTION_BEHAVIOUR)).toBe('add')
  })

  it('keeps the selection on a click on nothing', () => {
    expect(pdfEmptyClickClears(undefined, DEFAULT_PDF_SELECTION_BEHAVIOUR)).toBe(true)
    expect(pdfEmptyClickClears(undefined, multiple)).toBe(false)
    expect(pdfEmptyClickClears('add', DEFAULT_PDF_SELECTION_BEHAVIOUR)).toBe(false)
  })

  it('adds a unit and takes a selected one out', () => {
    const store = createPdfSelectionStore()
    store.setGroupRecords(records)
    selectClickedMarkup(store, 'c', pdfClickMerge(undefined, multiple), multiple)
    selectClickedMarkup(store, 'a', pdfClickMerge(undefined, multiple), multiple)
    expect(store.get().ids).toEqual(['c', 'a', 'b'])
    selectClickedMarkup(store, 'b', pdfClickMerge(undefined, multiple), multiple)
    expect(store.get().ids).toEqual(['c'])
  })
})

describe('Select group members (PSO15)', () => {
  it('selects the markup itself, not its unit', () => {
    const store = createPdfSelectionStore()
    store.setGroupRecords(records)
    selectClickedMarkup(store, 'a', 'replace', members)
    expect(store.get().ids).toEqual(['a'])
    expect(store.get().editGroupId ?? null).toBeNull()
    selectClickedMarkup(store, 'a', 'replace', DEFAULT_PDF_SELECTION_BEHAVIOUR)
    expect(store.get().ids).toEqual(['a', 'b'])
  })

  it('toggles members one by one with Select Multiple', () => {
    const store = createPdfSelectionStore()
    store.setGroupRecords(records)
    const both = { ...members, selectMultiple: true }
    selectClickedMarkup(store, 'a', pdfClickMerge(undefined, both), both)
    selectClickedMarkup(store, 'c', pdfClickMerge(undefined, both), both)
    selectClickedMarkup(store, 'a', pdfClickMerge(undefined, both), both)
    expect(store.get().ids).toEqual(['c'])
  })
})

it('signals a click that merges, not a plain one (H20)', () => {
  const store = createPdfSelectionStore()
  let signals = 0
  const stop = onModifierSelect(() => (signals += 1))
  selectClickedMarkup(store, 'a', 'replace', DEFAULT_PDF_SELECTION_BEHAVIOUR)
  expect(signals).toBe(0)
  selectClickedMarkup(store, 'c', 'add', DEFAULT_PDF_SELECTION_BEHAVIOUR)
  stop()
  expect(signals).toBe(1)
})

describe('Drag on selection (PSO15)', () => {
  it('lets only a selected item drag when off', () => {
    const off = { ...DEFAULT_PDF_SELECTION_BEHAVIOUR, dragOnSelection: false }
    expect(pdfPressDrags(false, DEFAULT_PDF_SELECTION_BEHAVIOUR)).toBe(true)
    expect(pdfPressDrags(false, off)).toBe(false)
    expect(pdfPressDrags(true, off)).toBe(true)
  })
})

describe('selectClickedString (pdf-dimension-strings.md, DS1)', () => {
  const off = { selectGroupMembers: false }
  it('selects every segment, and a modifier merges', () => {
    const store = createPdfSelectionStore()
    selectClickedString(store, ['a', 'b'], 'replace', off)
    expect(store.get().ids).toEqual(['a', 'b'])
    selectClickedString(store, ['c', 'd'], 'add', off)
    expect(store.get().ids).toEqual(['a', 'b', 'c', 'd'])
    selectClickedString(store, ['c', 'd'], 'remove', off)
    expect(store.get().ids).toEqual(['a', 'b'])
  })

  it('toggles the string as one', () => {
    const store = createPdfSelectionStore()
    store.select(['a'])
    selectClickedString(store, ['a', 'b'], 'toggle', off)
    expect(store.get().ids).toEqual(['a', 'b'])
    selectClickedString(store, ['a', 'b'], 'toggle', off)
    expect(store.get().ids).toEqual([])
  })
})

describe('takesLengthString (pdf-dimension-strings.md, DS2)', () => {
  it('keeps a Length in a markup group to its group, unless the click takes the member', () => {
    const store = createPdfSelectionStore()
    store.setGroupRecords(records)
    expect(takesLengthString(store, 'a', DEFAULT_PDF_SELECTION_BEHAVIOUR)).toBe(false)
    expect(takesLengthString(store, 'c', DEFAULT_PDF_SELECTION_BEHAVIOUR)).toBe(true)
    expect(takesLengthString(store, 'a', members)).toBe(true)
    store.editGroup('g1')
    expect(takesLengthString(store, 'a', DEFAULT_PDF_SELECTION_BEHAVIOUR)).toBe(true)
  })
})
