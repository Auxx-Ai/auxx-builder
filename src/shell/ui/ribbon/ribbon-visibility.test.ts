import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TileWindowContext } from '../../../app-windows/tile-window-context'
import { RibbonPreferenceStore } from '../../../ui/ribbon-preference'
import { ribbonCollapsedAt } from './ribbon-layout'
import { useRibbonButtonsShowing } from './ribbon-visibility'

const memory = (): Pick<Storage, 'getItem' | 'setItem'> => {
  const values = new Map<string, string>()
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  }
}

const storeWith = (collapsed: boolean) => {
  const store = new RibbonPreferenceStore(memory(), () => {})
  store.setCollapsed(collapsed)
  return store
}

function Probe({ store }: { store: RibbonPreferenceStore }) {
  return createElement('i', null, String(useRibbonButtonsShowing(store)))
}

const shown = (store: RibbonPreferenceStore, tileWindow = false) =>
  renderToStaticMarkup(
    createElement(
      TileWindowContext.Provider,
      { value: tileWindow ? ({} as never) : null },
      createElement(Probe, { store }),
    ),
  ) === '<i>true</i>'

const atWidth = (innerWidth: number) =>
  vi.stubGlobal('window', { innerWidth, addEventListener() {}, removeEventListener() {} })

afterEach(() => vi.unstubAllGlobals())

describe('ribbonCollapsedAt', () => {
  it('is collapsed when saved so or under 800 px, and never in the embed', () => {
    expect(ribbonCollapsedAt(false, 800)).toBe(false)
    expect(ribbonCollapsedAt(true, 1600)).toBe(true)
    expect(ribbonCollapsedAt(false, 799)).toBe(true)
    expect(ribbonCollapsedAt(true, 500, true)).toBe(false)
  })
})

describe('useRibbonButtonsShowing', () => {
  it('is true in the main window with the ribbon open', () => {
    atWidth(1440)
    expect(shown(storeWith(false))).toBe(true)
  })

  it('is false in a tile window, even while the main window shows its ribbon', () => {
    atWidth(1440)
    expect(shown(storeWith(false), true)).toBe(false)
  })

  it('is false for a saved collapse', () => {
    atWidth(1440)
    expect(shown(storeWith(true))).toBe(false)
  })

  it('is false under 800 px, the phone layout included', () => {
    atWidth(799)
    expect(shown(storeWith(false))).toBe(false)
    atWidth(390)
    expect(shown(storeWith(false))).toBe(false)
  })
})
