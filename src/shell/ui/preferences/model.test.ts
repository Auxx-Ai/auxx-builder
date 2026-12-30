import { describe, expect, it } from 'vitest'
import { createPreferenceStore } from '../../preferences'
import {
  changedPreferencesOfPage,
  isPreferenceChanged,
  matchesSearch,
  preferenceGroups,
  resetPreferencePage,
  rowsOfPage,
  searchPreferences,
  searchWords,
} from './model'

function memoryStorage(): Storage {
  const data = new Map<string, string>()
  return {
    get length() {
      return data.size
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, value),
  }
}

const store = () => createPreferenceStore({ storage: memoryStorage(), now: () => 1000 })

describe('preferenceGroups (UP7)', () => {
  it('cards a page by group in registry order', () => {
    expect(
      preferenceGroups('snapping').map((group) => [group.title, group.rows.map((row) => row.id)]),
    ).toEqual([
      ['Snaps', ['snapping.builderModes', 'snapping.pdfModes']],
      [
        'PDF linework',
        [
          'snapping.joinDashed',
          'snapping.snapHatching',
          'snapping.snapToAnnotation',
          'snapping.snapGuideLines',
        ],
      ],
    ])
  })

  it('puts the action rows after the registry rows of their group', () => {
    const markups = preferenceGroups('pdf-markup').find((group) => group.title === 'Markups')
    expect(markups?.rows.map((row) => row.id)).toEqual([
      'pdfMarkup.authorName',
      'pdfMarkup.drawingTags',
      'pdfMarkup.signatures',
    ])
  })

  it('every page has rows', () => {
    for (const page of [
      'general',
      'selection',
      'snapping',
      'units',
      'pdf-markup',
      'saving',
    ] as const)
      expect(rowsOfPage(page).length).toBeGreaterThan(0)
  })
})

describe('the page dot and Reset page (UP9)', () => {
  it('marks a page with a changed row, a split row included, and resets it', () => {
    const preferences = store()
    expect(changedPreferencesOfPage(preferences, 'selection')).toEqual([])
    preferences.set('selection.selectByFace', true)
    preferences.split('selection.modifiers')
    expect(changedPreferencesOfPage(preferences, 'selection')).toEqual([
      'selection.modifiers',
      'selection.selectByFace',
    ])
    expect(changedPreferencesOfPage(preferences, 'general')).toEqual([])
    resetPreferencePage(preferences, 'selection')
    expect(changedPreferencesOfPage(preferences, 'selection')).toEqual([])
    expect(preferences.get('selection.modifiers', 'pdf')).toBe('revit')
  })

  it('writing the default is no change; a device override is not the dot’s', () => {
    const preferences = store()
    preferences.set('pdfMarkup.linkPreviews', true)
    expect(isPreferenceChanged(preferences, 'pdfMarkup.linkPreviews')).toBe(false)
    preferences.setOverride('pdfMarkup.linkPreviews', false)
    expect(isPreferenceChanged(preferences, 'pdfMarkup.linkPreviews')).toBe(false)
  })
})

describe('searchPreferences (UP5)', () => {
  it('needs every word, in any case, in a label, description or group', () => {
    expect(searchWords('  Select  BY ')).toEqual(['select', 'by'])
    expect(matchesSearch(['by', 'face'], ['Select by face'])).toBe(true)
    expect(matchesSearch(['by', 'wall'], ['Select by face'])).toBe(false)
    expect(matchesSearch([], [])).toBe(true)
  })

  it('lists the matching rows grouped by page, in sidebar order', () => {
    expect(
      searchPreferences('select').map(({ page, rows }) => [page.id, rows.map((row) => row.id)]),
    ).toEqual([
      [
        'selection',
        [
          'selection.modifiers',
          'selection.selectLocked',
          'selection.selectByFace',
          'selection.selectThrough',
          'selection.semiTransparent',
          'selection.excludedGroups',
          'selection.dragOnSelection',
          'selection.selectGroupMembers',
          'selection.pdfExcludedGroups',
          'selection.pdfSelectLocked',
          'selection.pdfDragOnSelection',
          'selection.pdfSelectGroupMembers',
          'selection.featureCandidates',
          'selection.featureChip',
          'doubleClick.sketch',
          'doubleClick.wall',
          'doubleClick.object',
          'doubleClick.group',
          'doubleClick.detailComponent',
          'doubleClick.sheetView',
          'navigation.wheel',
          'navigation.familyWheel',
        ],
      ],
    ])
    expect(searchPreferences('hatching')[0]?.rows.map((row) => row.id)).toEqual([
      'snapping.snapHatching',
    ])
  })

  it('finds descriptions and action rows; a page name lists the whole page', () => {
    expect(searchPreferences('floor').map(({ rows }) => rows[0]?.id)).toEqual([
      'selection.selectByFace',
    ])
    expect(searchPreferences('signatures')[0]?.rows.map((row) => row.id)).toEqual([
      'pdfMarkup.signatures',
    ])
    expect(searchPreferences('startup')[0]?.rows.map((row) => row.id)).toEqual(['startup.openLast'])
    expect(searchPreferences('')).toEqual([])
    expect(searchPreferences('no such thing')).toEqual([])
  })
})
