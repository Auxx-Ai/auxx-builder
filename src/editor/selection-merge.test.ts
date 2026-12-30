import { afterEach, describe, expect, it } from 'vitest'
import { resetPreferenceStoreForTests, setPreference, splitPreference } from '../shell/preferences'
import {
  clickMerge,
  mergeSelection,
  mergeSelectionAsOne,
  modifierMerge,
  pickMerge,
  selectionModifiers,
} from './selection-merge'

describe('selection merge', () => {
  it('replaces the selection with the picked IDs', () => {
    expect(mergeSelection(['a', 'b'], ['c', 'a'], 'replace')).toEqual(['c', 'a'])
    expect(mergeSelection(['a'], [], 'replace')).toEqual([])
  })

  it('adds new IDs once after the current ones', () => {
    expect(mergeSelection(['a', 'b'], ['b', 'c', 'c'], 'add')).toEqual(['a', 'b', 'c'])
    expect(mergeSelection([], ['a'], 'add')).toEqual(['a'])
  })

  it('toggles picked IDs, keeping order and appending newly selected ones last', () => {
    expect(mergeSelection(['a', 'b', 'c'], ['b', 'd'], 'toggle')).toEqual(['a', 'c', 'd'])
    expect(mergeSelection(['a'], ['a'], 'toggle')).toEqual([])
    expect(mergeSelection([], ['a'], 'toggle')).toEqual(['a'])
  })

  it('toggles ids picked as one item (a dimension string) as a whole', () => {
    const string = ['s1', 's2', 's3']
    expect(mergeSelectionAsOne(['w'], string, 'toggle')).toEqual(['w', ...string])
    // Part of the string selected (one segment by Tab): the toggle adds the rest, not drops it.
    expect(mergeSelectionAsOne(['s2', 'w'], string, 'toggle')).toEqual(['s2', 'w', 's1', 's3'])
    expect(mergeSelectionAsOne(['s1', 'w', 's3', 's2'], string, 'toggle')).toEqual(['w'])
    expect(mergeSelectionAsOne(['w'], string, 'add')).toEqual(['w', ...string])
    expect(mergeSelectionAsOne(['w', 's1'], string, 'replace')).toEqual(string)
  })

  it('removes picked IDs, keeping the order of the rest', () => {
    expect(mergeSelection(['a', 'b', 'c'], ['b', 'd'], 'remove')).toEqual(['a', 'c'])
    expect(mergeSelection([], ['a'], 'remove')).toEqual([])
  })

  it('does not mutate its inputs', () => {
    const current = ['a'],
      picked = ['b']
    for (const mode of ['replace', 'add', 'remove', 'toggle'] as const) {
      const result = mergeSelection(current, picked, mode)
      expect(result).not.toBe(current)
      expect(result).not.toBe(picked)
    }
    expect(current).toEqual(['a'])
    expect(picked).toEqual(['b'])
  })
})

describe('selection modifiers', () => {
  const none = { shiftKey: false, ctrlKey: false, metaKey: false }
  const shift = { ...none, shiftKey: true }
  const ctrl = { ...none, ctrlKey: true }
  const meta = { ...none, metaKey: true }
  const both = { ...none, metaKey: true, shiftKey: true }

  it('adds with ⌘/Ctrl and removes with Shift under the Revit scheme', () => {
    expect(modifierMerge(none, 'add', 'revit')).toBeUndefined()
    expect(modifierMerge(ctrl, 'add', 'revit')).toBe('add')
    expect(modifierMerge(meta, 'toggle', 'revit')).toBe('add')
    expect(modifierMerge(shift, 'add', 'revit')).toBe('remove')
    expect(modifierMerge(both, 'add', 'revit')).toBe('add')
  })

  it('toggles with ⌘/Ctrl and keeps each site’s Shift under the toggle scheme', () => {
    expect(modifierMerge(none, 'add', 'toggle')).toBeUndefined()
    expect(modifierMerge(ctrl, 'add', 'toggle')).toBe('toggle')
    expect(modifierMerge(shift, 'add', 'toggle')).toBe('add')
    expect(modifierMerge(shift, 'toggle', 'toggle')).toBe('toggle')
  })

  it('merges a builder click by its keys, else toggles with Select multiple', () => {
    expect(clickMerge(none, false, 'revit')).toBe('replace')
    expect(clickMerge(none, true, 'revit')).toBe('toggle')
    expect(clickMerge(shift, true, 'revit')).toBe('remove')
    expect(clickMerge(ctrl, false, 'revit')).toBe('add')
    expect(clickMerge(shift, false, 'toggle')).toBe('toggle')
    expect(clickMerge(meta, false, 'toggle')).toBe('toggle')
  })

  it('toggles a pick that keeps the selection without a modifier', () => {
    expect(pickMerge('replace')).toBe('toggle')
    expect(pickMerge('add')).toBe('add')
    expect(pickMerge('remove')).toBe('remove')
  })
})

describe('selection keys from the preference (preferences.md, UP1)', () => {
  const shift = { shiftKey: true, ctrlKey: false, metaKey: false }
  afterEach(() => resetPreferenceStoreForTests())

  it('reads Revit by default in both apps', () => {
    expect(selectionModifiers('builder')).toBe('revit')
    expect(selectionModifiers('pdf')).toBe('revit')
    expect(clickMerge(shift)).toBe('remove')
  })

  it('follows a change at once, linked or split per app', () => {
    setPreference('selection.modifiers', 'toggle')
    expect(selectionModifiers('pdf')).toBe('toggle')
    expect(clickMerge(shift)).toBe('toggle')
    expect(modifierMerge(shift, 'add')).toBe('add')
    splitPreference('selection.modifiers')
    setPreference('selection.modifiers', 'revit', 'builder')
    expect(selectionModifiers('builder')).toBe('revit')
    expect(selectionModifiers('pdf')).toBe('toggle')
    expect(clickMerge(shift)).toBe('remove')
  })
})
