import { describe, expect, it } from 'vitest'
import { panelRoom, panelsAtStart, panelsToSave, withPanels } from './device-panels'

describe('side panels on a phone and a tablet', () => {
  const both = { leftOpen: true, rightOpen: true, width: 280 }

  it('keeps a desktop window as it was saved, whatever its width', () => {
    const room = panelRoom('desktop', 700)
    expect(panelsAtStart(both, room)).toEqual(both)
    expect(withPanels<typeof both>({ ...both, leftOpen: false }, { leftOpen: true }, room)).toEqual(
      both,
    )
  })

  it('starts with the document in view and opens one panel at a time', () => {
    for (const room of [panelRoom('phone', 844), panelRoom('tablet', 744)])
      expect(panelsAtStart(both, room)).toEqual({ ...both, leftOpen: false, rightOpen: false })
    const room = panelRoom('tablet', 1180)
    const start = panelsAtStart(both, room)
    expect(start).toEqual({ ...both, rightOpen: false })
    const right = withPanels(start, { rightOpen: true }, room)
    expect(right).toEqual({ ...both, leftOpen: false })
    expect(withPanels(right, { leftOpen: true }, room)).toEqual(start)
    expect(withPanels(start, { width: 300 }, room)).toEqual({ ...start, width: 300 })
  })

  it('saves only what is opened or closed where both panels fit', () => {
    const saved = { leftOpen: true, rightOpen: true }
    for (const room of [0, 1] as const)
      for (const patch of [{}, { leftOpen: true }, { rightOpen: false }])
        expect(panelsToSave(both, patch, room)).toEqual(saved)
    // Started small with both closed, then widened: the other panel stays as it was saved.
    expect(panelsToSave(both, { leftOpen: false }, 2)).toEqual({ ...saved, leftOpen: false })
    expect(panelsToSave(both, {}, 2)).toEqual(saved)
  })
})
