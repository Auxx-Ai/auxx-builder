import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { markup } from '../../../test-support/markup'
import { TooltipProvider } from '../../../ui/components/tooltip'
import { createMenuStructure } from '../../actions/menu-structure'
import type { AppBarMenus } from '../../app-bar'
import { RibbonRow } from './ribbon-row'

describe('RibbonRow (R17, M13)', () => {
  const title = { name: 'Garage', hasDocument: true, editable: true, onRename: () => null }
  const menus: AppBarMenus = {
    menus: ['File'],
    structure: createMenuStructure([], []),
    onPaletteOpenChange: () => {},
    actions: [],
  }
  const render = (embed?: object, switcher: object = {}, lent?: AppBarMenus) =>
    renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(RibbonRow, {
          values: {
            kind: 'design',
            switcher: { current: 'design', ...switcher },
            title,
            embed,
            ...(lent ? { menus: lent } : {}),
          },
        }),
      ),
    )

  it('lays out the workspace tile, the ribbon panel and the settings tile in one row', () => {
    const html = render(undefined, {}, menus)
    const page = markup(html)
    const [row] = page.root.children
    expect(typeof row !== 'string' && [row.tag, row.attrs['data-ribbon-row']]).toEqual([
      'header',
      'design',
    ])
    const nodes = page.all({})
    const at = (attr: string, value?: string) =>
      nodes.findIndex((node) =>
        value === undefined ? attr in node.attrs : node.attrs[attr] === value,
      )
    const tile = at('data-workspace-tile', 'design')
    const panel = nodes.findIndex((node) => /\bribbon-panel\b/.test(node.attrs.class ?? ''))
    const settings = at('data-settings-tile', 'design')
    expect(tile).toBeGreaterThanOrEqual(0)
    expect(tile).toBeLessThan(panel)
    expect(panel).toBeLessThan(settings)
    // File is the workspace tile (WTF1): the tab row has no File button of its own.
    expect(nodes[tile]!.attrs['data-file-menu']).toBe('')
    expect(nodes[tile]!.attrs['data-ribbon-home']).toBe('file')
    expect(nodes.filter((node) => 'data-file-menu' in node.attrs)).toHaveLength(1)
    expect(html).toContain('data-ribbon-home="settings"')
  })

  it('has no settings tile in the embed and puts its expand control in the tab row', () => {
    const html = render({ connected: true, expanded: false })
    expect(html).toContain('data-embed=""')
    expect(html).not.toContain('data-settings-tile')
    expect(html).toContain('aria-label="Expand builder"')
  })

  it("passes the app's recent documents to the workspace tile's hub, never in the embed (R17, M13)", () => {
    const recent = [{ key: 'd1', name: 'Mission Bay', kind: 'pdf' as const, open: () => {} }]
    // The tile's element: a menu trigger (a button) or a plain block (a div).
    const tile = (html: string) =>
      markup(html).find({ attrs: { 'data-workspace-tile': true } })?.tag
    // Recent documents alone give the tile a menu (no app switching, no Library here).
    expect(tile(render())).toBe('div')
    expect(tile(render(undefined, { recent }))).toBe('button')
    expect(tile(render({ connected: true }, { recent }))).toBe('div')
    // The app's menus make the embed's tile File (M13, WTF6).
    expect(tile(render({ connected: true }, {}, menus))).toBe('button')
  })
})
