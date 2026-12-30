import { Square } from 'lucide-react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '../../../ui/components/tooltip'
import { splitButtonItem } from '../../../ui/toolbar-split-button'
import type { ToolbarItem } from '../../actions/registry'
import {
  RibbonItemButton,
  ribbonButtonClass,
  ribbonIcon,
  splitGalleryVariants,
} from './ribbon-button'
import { ribbonBadgeKeys } from './ribbon-badge'
import { RibbonChromeContext } from './ribbon-context'
import { type RibbonButtonMode, ribbonButtonIconPx } from './ribbon-layout'
import { lendRibbon, shownRibbonTabs } from './contracts'
import type { RibbonAppSpec } from './contracts'

const ICON_ID = 'wall'

/** The pixel sizes the markup's icon svgs draw at (`style="width:Npx;height:Npx"`). */
const drawnSizes = (html: string) =>
  [...html.matchAll(/<svg[^>]*style="width:(\d+)px;height:(\d+)px"/g)].map(([, w, h]) => [
    Number(w),
    Number(h),
  ])

const button = (mode: RibbonButtonMode, small: boolean, icon: unknown = ICON_ID) => {
  const item: ToolbarItem = {
    id: 'wall',
    group: 'g',
    label: 'Wall',
    disabled: false,
    run: () => {},
    icon,
  }
  return renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(
        RibbonChromeContext.Provider,
        { value: { mode, largeRow: mode === 'large', collapsed: false, embed: false } },
        createElement(RibbonItemButton, { item, small }),
      ),
    ),
  )
}

describe('ribbon icons at explicit sizes (colour-icons.md CI4, CI11)', () => {
  it('draws a button’s colour icon at its mode’s size: large 32 px, larger than dense, small smallest', () => {
    const large = ribbonButtonIconPx('large', false)
    const dense = ribbonButtonIconPx('dense', false)
    const small = ribbonButtonIconPx('large', true)
    expect(large).toBe(32)
    expect(dense).toBeLessThan(large)
    expect(small).toBeLessThan(dense)
    // Small buttons draw small at every mode.
    expect(ribbonButtonIconPx('dense', true)).toBe(small)
    expect(drawnSizes(button('large', false))).toEqual([[large, large]])
    expect(drawnSizes(button('dense', false))).toEqual([[dense, dense]])
    expect(drawnSizes(button('large', true))).toEqual([[small, small]])
  })

  it('draws a generic control’s Lucide icon at the size given, an unknown id as nothing', () => {
    const html = renderToStaticMarkup(createElement('span', null, ribbonIcon(Square, 16)))
    expect(html).toMatch(/<svg[^>]*width="16"[^>]*height="16"/)
    expect(renderToStaticMarkup(createElement('span', null, ribbonIcon('no-such-icon', 16)))).toBe(
      '<span></span>',
    )
    expect(ribbonIcon(undefined, 16)).toBeNull()
  })
})

describe('splitButtonItem', () => {
  it('shows the pressed, else the last used, else the first variant, but a fixed default always', () => {
    const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    expect(splitButtonItem(items, null)?.id).toBe('a')
    expect(splitButtonItem(items, 'b')?.id).toBe('b')
    expect(splitButtonItem([...items.slice(0, 2), { id: 'c', pressed: true }], 'b')?.id).toBe('c')
    expect(
      splitButtonItem(
        [
          { id: 'a', menuDefault: true },
          { id: 'b', pressed: true },
        ],
        'b',
      )?.id,
    ).toBe('a')
  })
})

describe('splitGalleryVariants (gallery-picker.md GP6)', () => {
  const detail = [
    { id: 'detail-coarse', picture: 'detail-level/Coarse' },
    { id: 'detail-medium', picture: 'detail-level/Medium' },
    { id: 'detail-fine', picture: 'detail-level/Fine' },
    { id: 'detail-auto' },
  ]

  it('draws the variants with a picture as tiles and the rest as rows under them, in order', () => {
    const gallery = splitGalleryVariants(detail)
    expect(gallery?.tiles.map((item) => item.id)).toEqual([
      'detail-coarse',
      'detail-medium',
      'detail-fine',
    ])
    expect(gallery?.rows.map((item) => item.id)).toEqual(['detail-auto'])
  })

  it('keeps a row between tiles in the rows, the tiles in their order', () => {
    const gallery = splitGalleryVariants([
      { id: 'a', picture: 'x/a' },
      { id: 'b' },
      { id: 'c', picture: 'x/c' },
    ])
    expect(gallery?.tiles.map((item) => item.id)).toEqual(['a', 'c'])
    expect(gallery?.rows.map((item) => item.id)).toEqual(['b'])
  })

  it('leaves a menu without pictures as rows (null)', () => {
    expect(splitGalleryVariants([{ id: 'wall' }, { id: 'floor', picture: '' }])).toBeNull()
    expect(splitGalleryVariants([])).toBeNull()
  })
})

describe('contracts', () => {
  interface State {
    sheet: boolean
    wall: boolean
  }

  const SPEC: RibbonAppSpec<State> = {
    app: 'design',
    tabs: [
      { id: 'build', label: 'Build', groups: [], visible: (s) => !s.sheet },
      { id: 'sheet', label: 'Sheet', groups: [], visible: (s) => s.sheet },
      { id: 'view', label: 'View', groups: [] },
    ],
    contextual: [{ id: 'modify-wall', label: 'Modify | Wall', groups: [], when: (s) => s.wall }],
  }

  describe('shownRibbonTabs', () => {
    it('shows the visible app tabs, then the active contextual tabs (R10)', () => {
      expect(shownRibbonTabs(SPEC, { sheet: false, wall: false }).map((t) => t.id)).toEqual([
        'build',
        'view',
      ])
      const onSheet = shownRibbonTabs(SPEC, { sheet: true, wall: true })
      expect(onSheet.map((t) => [t.id, t.contextual])).toEqual([
        ['sheet', false],
        ['view', false],
        ['modify-wall', true],
      ])
    })
  })

  describe('lendRibbon', () => {
    it('carries the app, the shown tabs and the actions, without the app state', () => {
      const actions = { toolbar: [], menu: [] }
      const lent = lendRibbon(SPEC, { sheet: false, wall: true }, actions)
      expect(lent.app).toBe('design')
      expect(lent.actions).toBe(actions)
      expect(lent.tabs.map((t) => t.id)).toEqual(['build', 'view', 'modify-wall'])
      expect('docksEnd' in lent).toBe(false)
      expect('exclusiveRow' in lent).toBe(false)
    })

    it("carries a mode's own row (Walk)", () => {
      const exclusiveRow = { id: 'walk', label: 'Walk', content: null }
      const lent = lendRibbon(
        { ...SPEC, exclusiveRow },
        { sheet: false, wall: false },
        {
          toolbar: [],
          menu: [],
        },
      )
      expect(lent.exclusiveRow).toBe(exclusiveRow)
    })
  })
})

describe('pressed toggle visual state (OW-29)', () => {
  it('applies distinct active ring and tint classes when pressed is true', () => {
    const off = ribbonButtonClass('large', false, false)
    const on = ribbonButtonClass('large', true, false)
    expect(on).not.toBe(off)
    expect(on).toContain('ring-1')
    expect(on).toContain('bg-info/15')
  })
})

describe('shortcut badges (ribbon-shortcut-badges.md RSB-D1 to RSB-D8)', () => {
  it('shows the first alternative, a modifier chord as its keys, and marks only a two-letter chord', () => {
    expect(ribbonBadgeKeys(undefined)).toBeNull()
    expect(ribbonBadgeKeys('')).toBeNull()
    // Two chords (Copy `CO`, `CC`) show the first.
    expect(ribbonBadgeKeys('CO or CC')).toEqual({ parts: ['CO'], chord: 'co' })
    expect(ribbonBadgeKeys('L3')).toEqual({ parts: ['L3'], chord: 'l3' })
    // A modifier chord keeps its keys as the menus split them, and is no typed chord.
    expect(ribbonBadgeKeys('⌘/Ctrl Z or ⌘/Ctrl Y')).toEqual({ parts: ['⌘/Ctrl', 'Z'] })
    for (const shortcut of ['V', '⌘Z', 'Ctrl+Z', 'Delete', 'WAL'])
      expect(ribbonBadgeKeys(shortcut)?.chord, shortcut).toBeUndefined()
  })

  const render = (
    mode: RibbonButtonMode,
    small: boolean,
    badges: boolean | undefined,
    shortcut?: string,
  ) => {
    const item: ToolbarItem = {
      id: 'wall',
      group: 'g',
      label: 'Wall',
      disabled: false,
      run: () => {},
      icon: ICON_ID,
      ...(shortcut ? { shortcut } : {}),
    }
    return renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(
          RibbonChromeContext.Provider,
          {
            value: { mode, largeRow: mode === 'large', collapsed: false, embed: false, badges },
          },
          createElement(RibbonItemButton, { item, small }),
        ),
      ),
    )
  }

  /** The badge's opening tag and its inner markup, or null without one. */
  const badgeOf = (html: string) => {
    const match = html.match(/(<kbd[^>]*data-ribbon-badge=""[^>]*>)(.*?)<\/kbd>/)
    return match ? { tag: match[1], inner: match[2], text: match[2].replace(/<[^>]*>/g, '') } : null
  }

  it('draws the chord on the button in every mode while badges are on, and nothing while off', () => {
    const cases: [RibbonButtonMode, boolean][] = [
      ['large', false],
      ['dense', false],
      ['large', true],
      ['small', true],
      ['text', true],
      ['icons', true],
    ]
    for (const [mode, small] of cases) {
      const key = `${mode}${small ? ' small' : ''}`
      const badge = badgeOf(render(mode, small, true, 'WA or WW'))
      expect(badge?.text, key).toBe('WA')
      expect(badge?.tag, key).toContain('data-badge-chord="wa"')
      expect(badge?.tag, key).toContain('aria-hidden="true"')
      expect(badge?.inner, key).toContain('<span data-badge-lead="">W</span>')
      // Off (or absent), the button is today's: the same markup, no badge.
      const off = render(mode, small, false, 'WA')
      expect(badgeOf(off), key).toBeNull()
      expect(render(mode, small, undefined, 'WA'), key).toBe(off)
      // No chord, no badge.
      expect(badgeOf(render(mode, small, true)), key).toBeNull()
    }
  })

  it('draws a modifier chord without the typed-chord hooks', () => {
    const badge = badgeOf(render('large', false, true, '⌘/Ctrl Z'))
    expect(badge?.tag).not.toContain('data-badge-chord')
    expect(badge?.inner).not.toContain('data-badge-lead')
    expect(badge?.inner.match(/data-slot="kbd"/g)).toHaveLength(2)
  })

  it('draws Enter and Delete as symbol icons instead of words', () => {
    for (const [shortcut, word] of [
      ['⌘/Ctrl Enter', 'Enter'],
      ['⌘/Ctrl Delete', 'Delete'],
    ] as const) {
      const badge = badgeOf(render('large', false, true, shortcut))
      expect(badge?.inner.match(/data-slot="kbd"/g), shortcut).toHaveLength(2)
      expect(badge?.inner.match(/<svg\b/g)?.length, shortcut).toBeGreaterThanOrEqual(3)
      expect(badge?.text, shortcut).not.toContain(word)
    }
  })
})
