import { describe, expect, it } from 'vitest'
import { TOOLBAR_DISPLAYS } from '../../../ui/toolbar-display'
import {
  ribbonButtonsChoices,
  ribbonOptionsCrossing,
  ribbonShowChoices,
  ribbonShowCollapsed,
  ribbonShowValue,
} from './ribbon-options-menu'

describe('Ribbon options choices', () => {
  it('maps the saved collapse to a Show tile and back (RO3)', () => {
    for (const collapsed of [false, true])
      expect(ribbonShowCollapsed(ribbonShowValue(collapsed))).toBe(collapsed)
    expect(ribbonShowValue(true)).not.toBe(ribbonShowValue(false))
  })

  it('offers both Show values, disabled only while the window is narrow (RO6)', () => {
    const wide = ribbonShowChoices(false)
    expect(wide.map((choice) => ribbonShowCollapsed(choice.value)).sort()).toEqual([false, true])
    expect(wide.every((choice) => !choice.disabled)).toBe(true)
    expect(ribbonShowChoices(true).every((choice) => choice.disabled)).toBe(true)
    expect(wide.every((choice) => choice.pictureKey === `ribbon-show/${choice.value}`)).toBe(true)
  })

  it('offers the Toolbar buttons values in their menu order, each with its picture key (RO4)', () => {
    const choices = ribbonButtonsChoices()
    expect(choices.map((choice) => choice.value)).toEqual(
      TOOLBAR_DISPLAYS.map((option) => option.value),
    )
    expect(choices.every((choice) => !choice.disabled)).toBe(true)
    expect(choices.every((choice) => choice.pictureKey === `ribbon-buttons/${choice.value}`)).toBe(
      true,
    )
  })
})

describe('ribbonOptionsCrossing', () => {
  const show = [false, false]
  const buttons = [false, false, false, false, false]

  it('moves round the sections on Tab, and back on ⇧Tab', () => {
    expect(ribbonOptionsCrossing('show', 'Tab', 0, show, true)).toBe('buttons')
    expect(ribbonOptionsCrossing('buttons', 'Tab', 3, buttons, true)).toBe('badges')
    expect(ribbonOptionsCrossing('badges', 'Tab', -1, [], true)).toBe('show')
    expect(ribbonOptionsCrossing('show', 'Tab', 0, show, true, 3, true)).toBe('badges')
    expect(ribbonOptionsCrossing('badges', 'Tab', -1, [], true, 3, true)).toBe('buttons')
  })

  it('leaves a gallery by arrow only from its edge rows, and stops at the panel ends', () => {
    expect(ribbonOptionsCrossing('show', 'ArrowDown', 1, show, true, 3)).toBe('buttons')
    expect(ribbonOptionsCrossing('buttons', 'ArrowUp', 2, buttons, true, 3)).toBe('show')
    expect(ribbonOptionsCrossing('buttons', 'ArrowDown', 4, buttons, true, 3)).toBe('badges')
    expect(ribbonOptionsCrossing('badges', 'ArrowUp', -1, [], true, 3)).toBe('buttons')
    // The second row of Buttons moves up inside the gallery, its first row down.
    expect(ribbonOptionsCrossing('buttons', 'ArrowUp', 4, buttons, true, 3)).toBeNull()
    expect(ribbonOptionsCrossing('buttons', 'ArrowDown', 1, buttons, true, 3)).toBeNull()
    // The panel's ends and the sideways keys stay put.
    expect(ribbonOptionsCrossing('show', 'ArrowUp', 0, show, true, 3)).toBeNull()
    expect(ribbonOptionsCrossing('badges', 'ArrowDown', -1, [], true, 3)).toBeNull()
    expect(ribbonOptionsCrossing('show', 'ArrowRight', 1, show, true, 3)).toBeNull()
  })

  it('never enters Show while its tiles are all disabled (under 800 px)', () => {
    expect(ribbonOptionsCrossing('buttons', 'ArrowUp', 0, buttons, false)).toBeNull()
    expect(ribbonOptionsCrossing('badges', 'Tab', -1, [], false)).toBe('buttons')
    expect(ribbonOptionsCrossing('buttons', 'Tab', 0, buttons, false, 3, true)).toBe('badges')
  })
})
