/**
 * The takeoff sheet's stale tab: a summary asked before a click cannot bounce the clicked tab back to
 * Summary; one asked after the click, or a tab no one clicked, does (`stale-tab.ts`).
 */
import { describe, expect, it } from 'vitest'
import { staleTabBounce } from './stale-tab'

describe('staleTabBounce', () => {
  const clicked = { elementId: 'decks', asked: 4 }

  it('leaves a listed tab, and the Summary, where they are', () => {
    expect(staleTabBounce({ elementId: 'decks', listed: true, summaryAsked: 9, clicked })).toBe(
      false,
    )
    expect(staleTabBounce({ elementId: null, listed: false, summaryAsked: 9, clicked })).toBe(false)
  })

  it('keeps a clicked tab against a summary asked before the click (a refresh in flight)', () => {
    expect(staleTabBounce({ elementId: 'decks', listed: false, summaryAsked: 4, clicked })).toBe(
      false,
    )
    expect(staleTabBounce({ elementId: 'decks', listed: false, summaryAsked: 3, clicked })).toBe(
      false,
    )
  })

  it('bounces a clicked tab a summary asked after the click no longer lists', () => {
    expect(staleTabBounce({ elementId: 'decks', listed: false, summaryAsked: 5, clicked })).toBe(
      true,
    )
  })

  it('bounces a stale tab no one clicked (a link, a saved tile, Unsorted emptied)', () => {
    expect(
      staleTabBounce({ elementId: 'unsorted', listed: false, summaryAsked: 1, clicked: null }),
    ).toBe(true)
    expect(staleTabBounce({ elementId: 'unsorted', listed: false, summaryAsked: 1, clicked })).toBe(
      true,
    )
  })
})
