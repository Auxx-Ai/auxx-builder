import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '../../../ui/components/tooltip'
import { createPreferenceStore } from '../../preferences/store'
import { preferenceValueText, withPickGroup } from './preference-controls'
import { PreferenceRow } from './preference-row'
import { applyPreset, preferencePreset } from '../../preferences/presets'
import { PresetTiles } from './preset-tiles'

const memoryStorage = () => {
  const items = new Map<string, string>()
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  }
}

const render = (store: ReturnType<typeof createPreferenceStore>) =>
  renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(PreferenceRow, { id: 'selection.excludedGroups', store, close: () => {} }),
    ),
  )

/** The pick groups whose checkbox is checked, in the row's order. */
const checkedGroups = (html: string) =>
  [...html.matchAll(/<button[^>]*>/g)]
    .map((match) => match[0])
    .filter((tag) => tag.includes('data-pick-group'))
    .filter((tag) => tag.includes('data-state="checked"'))
    .map((tag) => /data-pick-group="([^"]+)"/.exec(tag)![1])

describe('the Pickable row (selection-options.md, SO14)', () => {
  it('checks the pickable groups, the inverse of the stored list', () => {
    const store = createPreferenceStore({ storage: memoryStorage() })
    expect(checkedGroups(render(store))).toHaveLength(11)
    store.set('selection.excludedGroups', ['gridlines', 'dimensions'], 'builder')
    const checked = checkedGroups(render(store))
    expect(checked).toHaveLength(9)
    expect(checked).not.toContain('gridlines')
    expect(checked).not.toContain('dimensions')
  })

  it('writes the excluded list from a checkbox, in the groups’ order', () => {
    expect(withPickGroup([], 'levels', false)).toEqual(['levels'])
    expect(withPickGroup(['levels'], 'gridlines', false)).toEqual(['gridlines', 'levels'])
    expect(withPickGroup(['gridlines', 'levels'], 'gridlines', true)).toEqual(['levels'])
    expect(withPickGroup(['levels'], 'levels', false)).toEqual(['levels'])
  })

  it('names the groups turned off for the This device chip', () => {
    expect(preferenceValueText('selection.excludedGroups', [])).toBe('Every group')
    expect(preferenceValueText('selection.excludedGroups', ['levels', 'gridlines'])).toBe(
      'Not picking: Gridlines, Levels',
    )
  })
})

describe("the PDF app's Pickable row (pdf-selection-options.md PSO14; PSO-4)", () => {
  it('checks the pickable PDF groups and names those turned off', () => {
    const store = createPreferenceStore({ storage: memoryStorage() })
    const html = () =>
      renderToStaticMarkup(
        createElement(
          TooltipProvider,
          null,
          createElement(PreferenceRow, {
            id: 'selection.pdfExcludedGroups',
            store,
            close: () => {},
          }),
        ),
      )
    expect(checkedGroups(html())).toHaveLength(8)
    store.set('selection.pdfExcludedGroups', ['zones'], 'pdf')
    expect(checkedGroups(html())).not.toContain('zones')
    expect(checkedGroups(html())).toHaveLength(7)
    expect(preferenceValueText('selection.pdfExcludedGroups', ['links', 'zones'])).toBe(
      'Not picking: Zones, Links',
    )
  })
})

describe('preset-tiles', () => {
  const memoryStorage = () => {
    const items = new Map<string, string>()
    return {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
    }
  }

  const render = (store: ReturnType<typeof createPreferenceStore>) =>
    renderToStaticMarkup(createElement(PresetTiles, { store }))

  describe('preset tiles (preferences.md, UP10)', () => {
    it('checks the matching preset', () => {
      const store = createPreferenceStore({ storage: memoryStorage() })
      expect(render(store)).toMatch(/data-preference-preset="auxx" data-preset-state="on"/)
      applyPreset(preferencePreset('bluebeam'), store)
      const html = render(store)
      expect(html).toMatch(/data-preference-preset="bluebeam" data-preset-state="on"/)
      expect(html).toMatch(/data-preference-preset="revit" data-preset-state="off"/)
    })

    it('reads Custom · based on Revit with Back to Revit once a row differs', () => {
      const store = createPreferenceStore({ storage: memoryStorage() })
      applyPreset(preferencePreset('revit'), store)
      store.split('selection.modifiers')
      store.set('selection.modifiers', 'toggle', 'pdf')
      const html = render(store)
      expect(html).toMatch(/data-preference-preset="revit" data-preset-state="based-on"/)
      expect(html).toContain('Custom · based on Revit')
      expect(html).toContain('Back to Revit')
    })
  })
})
