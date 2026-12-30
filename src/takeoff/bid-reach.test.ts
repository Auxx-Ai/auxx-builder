/** What keeps the bids current while the workbook is open (WB70, WB73). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TakeoffBookFollow } from '../platform/project-mode'
import type { EstimateAutoBindOutcome, EstimateBookCopies } from '../shell/estimate-link'
import { bidReach, bidReachText, bookFollowText } from './bid-reach'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

const settle = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms)
}

describe('bidReach', () => {
  it('takes a burst of words as one run', async () => {
    const run = vi.fn(async () => {})
    const reach = bidReach(run, 100)
    reach.ask()
    reach.ask()
    await settle(50)
    reach.ask()
    await settle(100)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('never runs twice at once, and a word during a run asks once more', async () => {
    let finish = () => {}
    const run = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    const reach = bidReach(run, 10)
    reach.ask()
    await settle(10)
    reach.ask()
    reach.ask()
    await settle(50)
    expect(run).toHaveBeenCalledTimes(1)
    finish()
    await settle(10)
    expect(run).toHaveBeenCalledTimes(2)
    finish()
    await settle(100)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('asks nothing by itself: a run that writes nothing ends it', async () => {
    const run = vi.fn(async () => {})
    bidReach(run, 10).ask()
    await settle(1000)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('a failed run stops nothing, and asks nothing', async () => {
    const run = vi.fn(async () => {
      throw new Error('refused')
    })
    const reach = bidReach(run, 10)
    reach.ask()
    await settle(100)
    expect(run).toHaveBeenCalledTimes(1)
    reach.ask()
    await settle(100)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('does nothing once disposed', async () => {
    const run = vi.fn(async () => {})
    const reach = bidReach(run, 10)
    reach.ask()
    reach.dispose()
    reach.ask()
    await settle(100)
    expect(run).not.toHaveBeenCalled()
  })
})

const none: EstimateAutoBindOutcome = {
  created: [],
  bound: [],
  left: [],
  copies: [],
}

const copies = (over: Partial<EstimateBookCopies>): EstimateBookCopies => ({
  bidId: 'b',
  name: 'Bid',
  currency: 'USD',
  arrives: 'taken',
  moved: [],
  delta: 0,
  edited: [],
  unbased: [],
  held: [],
  ...over,
})

describe('what a bid’s copies did (WB73)', () => {
  const said = (over: Partial<EstimateBookCopies>) =>
    bidReachText({ ...none, copies: [copies(over)] })

  it('says what followed with its $ effect', () => {
    expect(said({ moved: ['A.BM · Beam'], delta: 40 })).toBe(
      '“Bid” follows the book: A.BM · Beam, +$40.',
    )
  })

  it('counts past three names', () => {
    expect(said({ moved: ['a', 'b', 'c', 'd'], delta: -1200 })).toBe(
      '“Bid” follows the book: 4 copies, -$1,200.',
    )
  })

  it('says a bid open elsewhere takes it there, and one that may be takes it when opened', () => {
    expect(said({ arrives: 'open', moved: ['a'], delta: 5 })).toBe(
      '“Bid” follows in its open tab: a, +$5.',
    )
    expect(said({ arrives: 'later', moved: ['a'], delta: 5 })).toBe(
      '“Bid” follows when it is opened: a, +$5.',
    )
  })

  it('says a Frozen estimate waits, with its $ effect', () => {
    expect(said({ arrives: 'waits', moved: ['a', 'b'], delta: 90 })).toBe(
      '“Bid” is Frozen and does not change: 2 updates wait in its Source changes, +$90.',
    )
  })

  it('never reads an unknown effect as none', () => {
    expect(said({ moved: ['a'], delta: null })).toBe('“Bid” follows the book: a, effect not known.')
  })

  it('says what stays, and why', () => {
    expect(said({ edited: ['a'] })).toBe('“Bid” keeps your edit of a, flagged in Source changes.')
    expect(said({ unbased: ['a'] })).toBe(
      '“Bid” was saved before copies had a base, so a stays in its Source changes.',
    )
    expect(said({ held: [{ name: 'a', reason: 'A code clash.' }] })).toBe(
      '“Bid” could not follow a: A code clash.',
    )
  })

  it('bookFollowText says them after the project, and alone when the project took nothing', () => {
    const entry = copies({ moved: ['a'], delta: 5 })
    expect(bookFollowText({ moved: [], bids: [], copies: [entry] })).toBe(
      '“Bid” follows the book: a, +$5.',
    )
    expect(bookFollowText({ moved, bids: [], copies: [entry] })).toBe(
      'The project follows: Walls › Beams (Inputs). “Bid” follows the book: a, +$5.',
    )
    expect(bookFollowText({ moved: [], bids: [] })).toBe('Nothing this project holds changed.')
  })
})

describe('bidReachText', () => {
  it('says nothing of a read that took nothing, or of takeoff changes taken', () => {
    expect(bidReachText(none)).toBe('')
    expect(
      bidReachText({
        ...none,
        bound: [{ estimateId: 'b', name: 'Bid', workItems: [], accepted: 3 }],
      }),
    ).toBe('')
  })

  it('names one work item and counts several', () => {
    expect(
      bidReachText({
        ...none,
        bound: [{ estimateId: 'b', name: 'Bid', workItems: ['Formwork'], accepted: 0 }],
      }),
    ).toBe('“Bid” took Formwork.')
    expect(
      bidReachText({
        ...none,
        bound: [{ estimateId: 'b', name: 'Bid', workItems: ['A', 'B', 'C'], accepted: 0 }],
      }),
    ).toBe('“Bid” took 3 work items.')
  })
})

const bid = (
  over: Partial<TakeoffBookFollow['bids'][number]>,
): TakeoffBookFollow['bids'][number] => ({
  id: 'b',
  name: 'Bid',
  state: 'live',
  currency: 'USD',
  readsPdf: false,
  delta: 1200,
  changes: 1,
  held: 0,
  ...over,
})
const moved = [{ name: 'Walls › Beams', what: 'Inputs' }]

describe('bookFollowText', () => {
  it('says what moved with no bid', () => {
    expect(bookFollowText({ moved, bids: [] })).toBe('The project follows: Walls › Beams (Inputs).')
  })

  it('gives a Live bid’s $ effect, and what waits on it', () => {
    expect(bookFollowText({ moved, bids: [bid({ held: 1 })] })).toContain(
      '“Bid” follows, +$1,200. One waits for you in its Source changes.',
    )
  })

  it('says a Frozen estimate does not change, and where the update waits with its $ effect', () => {
    expect(bookFollowText({ moved, bids: [bid({ state: 'frozen', delta: -50 })] })).toContain(
      '“Bid” is Frozen and does not change: the update waits in its Source changes, -$50.',
    )
  })

  it('counts more than one update, and more than one held', () => {
    expect(bookFollowText({ moved, bids: [bid({ state: 'frozen', changes: 2 })] })).toContain(
      '2 updates wait in its Source changes',
    )
    expect(bookFollowText({ moved, bids: [bid({ held: 2 })] })).toContain(
      '2 wait for you in its Source changes.',
    )
  })

  it('never reads an unknown effect as none', () => {
    expect(bookFollowText({ moved, bids: [bid({ state: 'frozen', delta: null })] })).toContain(
      'effect not known',
    )
  })

  it('says when the project could not follow, and where the change is', () => {
    expect(bookFollowText({ moved: [], bids: [], refusal: 'Read only.' })).toContain(
      'The project has not followed: Read only.',
    )
  })
})
