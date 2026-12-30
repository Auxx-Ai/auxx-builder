import { describe, expect, it } from 'vitest'
import { testRectangle } from '../commands/test-fixtures'
import {
  addHiddenEntries,
  EMPTY_HIDE_ISOLATE,
  type HiddenEntry,
  hideCategory,
  markupEntryMode,
  removeHiddenEntries,
  resolveMarkup,
  setMarkupsEye,
} from '../view/hide-isolate'
import { zoneEyeClick, zoneEyeMode } from './zone-eyes'

const ids = ['a', 'b', 'c', 'd']
const hide = (markupId: string, mode: 'hide' | 'dim' = 'hide'): HiddenEntry => ({
  kind: 'markup',
  markupId,
  mode,
})

describe('the Zones section eyes (ZS3, ZS10)', () => {
  it('with the layer on, writes one markup entry per zone and never turns the layer on', () => {
    const { state, turnLayerOn } = zoneEyeClick(EMPTY_HIDE_ISOLATE, {
      layerOff: false,
      zoneIds: ['a', 'b'],
      eye: 'hidden',
      everyZoneId: ids,
    })
    expect(turnLayerOn).toBe(false)
    expect(state.entries).toEqual([hide('a'), hide('b')])
  })

  it('moves a zone from dimmed to hidden and back to shown, leaving others', () => {
    const start = addHiddenEntries(EMPTY_HIDE_ISOLATE, [hide('a', 'dim'), hide('b')])
    const hidden = zoneEyeClick(start, {
      layerOff: false,
      zoneIds: ['a'],
      eye: 'hidden',
      everyZoneId: ids,
    }).state
    expect(markupEntryMode(hidden, 'a')).toBe('hide')
    const shown = zoneEyeClick(hidden, {
      layerOff: false,
      zoneIds: ['a'],
      eye: 'shown',
      everyZoneId: ids,
    }).state
    expect(shown.entries).toEqual([hide('b')])
  })

  it('with the layer off, turns it on and hides every other zone whatever the eye asked', () => {
    for (const eye of ['shown', 'dimmed', 'hidden'] as const) {
      const { state, turnLayerOn } = zoneEyeClick(EMPTY_HIDE_ISOLATE, {
        layerOff: true,
        zoneIds: ['b', 'c'],
        eye,
        everyZoneId: ids,
      })
      expect(turnLayerOn).toBe(true)
      expect(state.entries).toEqual([hide('a'), hide('d')])
    }
  })

  it('with the layer off, shows a clicked zone that had an entry, and hardens a dimmed other', () => {
    const start = addHiddenEntries(EMPTY_HIDE_ISOLATE, [hide('a'), hide('b', 'dim')])
    const { state } = zoneEyeClick(start, {
      layerOff: true,
      zoneIds: ['a'],
      eye: 'shown',
      everyZoneId: ['a', 'b', 'c'],
    })
    expect(markupEntryMode(state, 'a')).toBeNull()
    expect(markupEntryMode(state, 'b')).toBe('hide')
    expect(markupEntryMode(state, 'c')).toBe('hide')
  })

  it('keeps the entries of other kinds', () => {
    const start = hideCategory(EMPTY_HIDE_ISOLATE, 'pour', 'Pour 1')
    const { state } = zoneEyeClick(start, {
      layerOff: false,
      zoneIds: ['a'],
      eye: 'hidden',
      everyZoneId: ids,
    })
    expect(state.entries.map((entry) => entry.kind)).toEqual(['category', 'markup'])
  })

  it('every eye reads hidden while the layer is off; on, its own entry', () => {
    const state = setMarkupsEye(EMPTY_HIDE_ISOLATE, ['a'], 'dimmed')
    expect(zoneEyeMode(state, true, 'b')).toBe('hide')
    expect(zoneEyeMode(state, true, 'a')).toBe('hide')
    expect(zoneEyeMode(state, false, 'a')).toBe('dim')
    expect(zoneEyeMode(state, false, 'b')).toBeNull()
  })

  it('a zone drawn later starts shown, and an entry resolves whichever sheet holds the markup', () => {
    const state = setMarkupsEye(EMPTY_HIDE_ISOLATE, ['on-a-sheet-loaded-later'], 'hidden')
    expect(resolveMarkup(state, testRectangle('drawn-later')).visibility).toBe('shown')
    expect(resolveMarkup(state, testRectangle('on-a-sheet-loaded-later')).visibility).toBe('hidden')
    expect(removeHiddenEntries(state, ['markup:on-a-sheet-loaded-later'])).toBe(EMPTY_HIDE_ISOLATE)
  })
})
