import { describe, expect, it } from 'vitest'
import {
  DEFAULT_VIEW_BACKGROUND,
  mixColors,
  resolveViewBackground,
  VIEW_BACKGROUND_PRESETS,
  viewBackgroundPreference,
} from './view-background'

describe('view background', () => {
  it('defaults to the gradient: Soft in light, Slate in dark', () => {
    expect(resolveViewBackground(DEFAULT_VIEW_BACKGROUND, false)).toEqual({
      top: '#fbfcfc',
      bottom: '#d9e0e5',
      middle: mixColors('#fbfcfc', '#d9e0e5'),
      classic: false,
      dark: false,
    })
    expect(resolveViewBackground(DEFAULT_VIEW_BACKGROUND, true)).toMatchObject({
      top: '#2a333e',
      bottom: '#12161c',
      classic: false,
      dark: true,
    })
  })

  it('keeps the grid only for the Classic presets, with their theme palette', () => {
    const classic = VIEW_BACKGROUND_PRESETS.filter((p) => p.classic).map((p) => p.id)
    expect(classic).toEqual(['classic', 'classic-dark'])
    const pref = {
      light: { kind: 'preset', id: 'classic' },
      dark: { kind: 'preset', id: 'classic-dark' },
    } as const
    expect(resolveViewBackground(pref, false)).toMatchObject({
      middle: '#f0f3ef',
      classic: true,
      dark: false,
    })
    expect(resolveViewBackground(pref, true)).toMatchObject({
      middle: '#181d24',
      classic: true,
      dark: true,
    })
  })

  it('picks the palette by the background, not the app theme', () => {
    const black = { light: { kind: 'solid', color: '#000000' }, dark: DEFAULT_VIEW_BACKGROUND.dark }
    expect(resolveViewBackground(black as never, false).dark).toBe(true)
    const white = {
      light: DEFAULT_VIEW_BACKGROUND.light,
      dark: { kind: 'solid', color: '#ffffff' },
    }
    expect(resolveViewBackground(white as never, true).dark).toBe(false)
    expect(
      resolveViewBackground(
        {
          light: { kind: 'gradient', top: '#ffffff', bottom: '#000000' },
          dark: DEFAULT_VIEW_BACKGROUND.dark,
        },
        false,
      ).middle,
    ).toBe('#808080')
  })

  it('validates stored values, defaulting only the theme that is unreadable', () => {
    expect(viewBackgroundPreference(null)).toBeUndefined()
    expect(viewBackgroundPreference('soft')).toBeUndefined()
    expect(
      viewBackgroundPreference({
        light: { kind: 'gradient', top: '#ABCDEF', bottom: '#000000' },
        dark: { kind: 'solid', color: 'red' },
      }),
    ).toEqual({
      light: { kind: 'gradient', top: '#abcdef', bottom: '#000000' },
      dark: DEFAULT_VIEW_BACKGROUND.dark,
    })
    expect(
      viewBackgroundPreference({
        light: { kind: 'preset', id: 'gone' },
        dark: { kind: 'preset', id: 'black' },
      }),
    ).toEqual({ light: DEFAULT_VIEW_BACKGROUND.light, dark: { kind: 'preset', id: 'black' } })
  })
})
