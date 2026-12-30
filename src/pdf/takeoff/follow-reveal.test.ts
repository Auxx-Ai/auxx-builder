/**
 * How long a reveal watches the list: over elements and a window of plain objects, since these
 * tests run without a browser. A row in view with nothing moving ends soon; a folder opening, a row
 * not rendered yet or a row to scroll to keep the wait to the settled height.
 */
import { describe, expect, it, vi } from 'vitest'
import { focusTakeoffRow, rowListPlace, revealWhileFoldersOpen } from './follow-reveal'

// Elements here are plain objects, each knowing its window.
vi.mock('../../app-windows/owner', () => ({
  ownerWindow: (element: { win: unknown }) => element.win,
}))

const OPENING_CAP_MS = 1000
const FRAME_MS = 16
/** Reads of a reveal that goes the old way: the first, then six frames held still. */
const SETTLED_READS = 7
const QUIET_READS = 4

/** A list, its scroller and one row, with the frames run by hand. */
function listOf(start: { rowTop: number; viewHeight?: number; height?: number }) {
  const state = {
    rowTop: start.rowTop,
    rowRendered: true,
    treeHeight: start.height ?? 500,
    scrollTop: 0,
    viewHeight: start.viewHeight ?? 300,
    collapsingRow: false,
    collapsingOther: false,
    heightReads: 0,
    now: 0,
  }
  const frames = new Map<number, () => void>()
  let nextFrame = 1
  const listeners = new Map<string, Set<() => void>>()
  const win = {
    performance: { now: () => state.now },
    requestAnimationFrame: (run: () => void) => {
      frames.set(nextFrame, run)
      return nextFrame++
    },
    cancelAnimationFrame: (id: number) => {
      frames.delete(id)
    },
    getComputedStyle: (element: { overflowY?: string }) => ({
      overflowY: element.overflowY ?? 'visible',
    }),
  }
  const node = { win }
  const scroller = {
    ...node,
    overflowY: 'auto',
    parentElement: null,
    get scrollTop() {
      return state.scrollTop
    },
    set scrollTop(value: number) {
      state.rowTop -= value - state.scrollTop
      state.scrollTop = value
    },
    getBoundingClientRect: () => ({ top: 0, bottom: state.viewHeight, height: state.viewHeight }),
    addEventListener: (type: string, run: () => void) => {
      const set = listeners.get(type) ?? new Set()
      set.add(run)
      listeners.set(type, set)
    },
    removeEventListener: (type: string, run: () => void) => {
      listeners.get(type)?.delete(run)
    },
  }
  const tree = {
    ...node,
    parentElement: scroller,
    getBoundingClientRect: () => {
      state.heightReads++
      return { height: state.treeHeight }
    },
    querySelector: (selector: string) =>
      selector === '[data-collapsing]' && (state.collapsingOther || state.collapsingRow)
        ? {}
        : null,
  }
  const row = {
    ...node,
    parentElement: tree,
    closest: (selector: string) =>
      selector === '[data-collapsing]' && state.collapsingRow ? {} : null,
    getBoundingClientRect: () => ({ top: state.rowTop, bottom: state.rowTop + 20 }),
  }
  const reveal = (scrollToUnrendered?: () => boolean) =>
    revealWhileFoldersOpen(
      tree as unknown as HTMLElement,
      () => (state.rowRendered ? (row as unknown as HTMLElement) : null),
      scrollToUnrendered,
    )
  /** Runs the frame waiting; false when the reveal has none waiting: it has ended. */
  const frame = () => {
    const [entry] = frames
    if (!entry) return false
    frames.delete(entry[0])
    state.now += FRAME_MS
    entry[1]()
    return true
  }
  const framesLeft = () => {
    let count = 0
    while (frame() && count < 1000) count++
    return count
  }
  const input = (type: string) => {
    for (const run of [...(listeners.get(type) ?? [])]) run()
  }
  return { state, reveal, frame, framesLeft, input, listeners, row }
}

describe('revealWhileFoldersOpen', () => {
  it('a row in view with nothing moving ends in a few frames, and scrolls nothing', () => {
    const list = listOf({ rowTop: 100 })
    list.reveal()
    list.framesLeft()
    expect(list.state.heightReads).toBe(QUIET_READS)
    expect(list.state.scrollTop).toBe(0)
    expect(QUIET_READS).toBeLessThan(SETTLED_READS)
    expect([...list.listeners.values()].every((set) => !set.size)).toBe(true)
  })

  it('a folder above the row opening keeps the wait until the height has settled', () => {
    const list = listOf({ rowTop: 100 })
    list.reveal()
    list.frame()
    let growing = 6
    let reads = list.state.heightReads
    while (growing-- > 0) {
      list.state.treeHeight += 10
      list.frame()
      expect(list.state.heightReads).toBe(++reads)
    }
    // It settles: six more frames held still, not the few of a list that never moved.
    list.framesLeft()
    expect(list.state.heightReads - reads).toBe(SETTLED_READS - 1)
  })

  it('an opening that shows only on a frame after the first still counts', () => {
    const list = listOf({ rowTop: 100 })
    list.reveal()
    list.frame()
    list.frame()
    list.state.treeHeight += 1
    const reads = list.state.heightReads
    expect(list.frame()).toBe(true)
    list.framesLeft()
    expect(list.state.heightReads - reads).toBe(SETTLED_READS)
  })

  it('an opening pushing the row out of view scrolls back to it, and to the end of the opening', () => {
    const list = listOf({ rowTop: 270 })
    list.reveal()
    list.state.rowTop = 400
    list.state.treeHeight += 130
    list.frame()
    expect(list.state.rowTop + 20).toBe(300)
    const reads = list.state.heightReads
    list.framesLeft()
    expect(list.state.heightReads - reads).toBe(SETTLED_READS - 1)
  })

  it('a row out of view is scrolled to, and watched as long as ever', () => {
    const list = listOf({ rowTop: 1000 })
    list.reveal()
    expect(list.state.rowTop + 20).toBe(300)
    list.framesLeft()
    expect(list.state.heightReads).toBe(SETTLED_READS)
  })

  it('a row not rendered yet waits for its folder, then for the opening to settle', () => {
    const list = listOf({ rowTop: 100 })
    list.state.rowRendered = false
    list.reveal()
    list.frame()
    list.frame()
    expect(list.state.heightReads).toBe(0)
    list.state.rowRendered = true
    list.framesLeft()
    expect(list.state.heightReads).toBe(SETTLED_READS)
  })

  it('a folder closing elsewhere in the tree is no quiet list', () => {
    const list = listOf({ rowTop: 100 })
    list.state.collapsingOther = true
    list.reveal()
    list.framesLeft()
    expect(list.state.heightReads).toBe(SETTLED_READS)
  })

  it('ends when the row’s folder closes, or goes away', () => {
    const closing = listOf({ rowTop: 100 })
    closing.reveal()
    closing.state.collapsingRow = true
    closing.frame()
    expect(closing.framesLeft()).toBe(0)

    const gone = listOf({ rowTop: 100 })
    gone.reveal()
    gone.state.rowRendered = false
    gone.frame()
    expect(gone.framesLeft()).toBe(0)
  })

  it('ends at a person’s input, on the cancel, and at the cap', () => {
    const scrolled = listOf({ rowTop: 100 })
    scrolled.reveal()
    scrolled.input('wheel')
    expect(scrolled.framesLeft()).toBe(0)

    const cancelled = listOf({ rowTop: 100 })
    cancelled.reveal()()
    expect(cancelled.framesLeft()).toBe(0)

    const opening = listOf({ rowTop: 100 })
    opening.reveal()
    let frames = 0
    while (frames < 1000) {
      opening.state.treeHeight += 1
      if (!opening.frame()) break
      frames++
    }
    expect(frames * FRAME_MS).toBeGreaterThanOrEqual(OPENING_CAP_MS - FRAME_MS)
    expect(frames * FRAME_MS).toBeLessThanOrEqual(OPENING_CAP_MS + FRAME_MS)
  })

  it('a virtualized row is scrolled to by index, each frame until it renders, then settles', () => {
    const list = listOf({ rowTop: 100 })
    list.state.rowRendered = false
    const byIndex = vi.fn(() => true)
    list.reveal(byIndex)
    expect(byIndex).toHaveBeenCalledTimes(1)
    list.frame()
    list.frame()
    expect(byIndex).toHaveBeenCalledTimes(3)
    list.state.rowRendered = true
    list.framesLeft()
    expect(byIndex).toHaveBeenCalledTimes(3)
    expect(list.state.heightReads).toBe(SETTLED_READS)
  })

  it('a row its list drops from the window after being seen is reached again, not given up', () => {
    const list = listOf({ rowTop: 100 })
    const byIndex = vi.fn(() => true)
    list.reveal(byIndex)
    list.state.rowRendered = false
    expect(list.frame()).toBe(true)
    expect(byIndex).toHaveBeenCalledTimes(1)
    expect(list.frame()).toBe(true)
    list.state.rowRendered = true
    list.framesLeft()
    expect(byIndex).toHaveBeenCalledTimes(2)
  })

  it('a seen row whose list is gone ends the wait: its folder closed', () => {
    const list = listOf({ rowTop: 100 })
    list.reveal(() => false)
    list.state.rowRendered = false
    list.frame()
    expect(list.framesLeft()).toBe(0)
  })

  it('a row whose folder is still opening waits, with no list to reach it by', () => {
    const list = listOf({ rowTop: 100 })
    list.state.rowRendered = false
    const byIndex = vi.fn(() => false)
    list.reveal(byIndex)
    expect(list.frame()).toBe(true)
    list.state.rowRendered = true
    list.framesLeft()
    expect(list.state.heightReads).toBe(SETTLED_READS)
  })
})

describe('rowListPlace', () => {
  const rows = new Map<string | null, { id: string }[]>([
    [null, [{ id: 'folder' }, { id: 'top' }]],
    ['folder', [{ id: 'a' }, { id: 'b' }, { id: 'c' }]],
  ])
  it("finds a row's list and index among the rows shown", () => {
    expect(rowListPlace(rows, 'top')).toEqual({ parentId: null, index: 1 })
    expect(rowListPlace(rows, 'c')).toEqual({ parentId: 'folder', index: 2 })
  })
  it('has no place for a row filtered away', () => {
    expect(rowListPlace(rows, 'gone')).toBeNull()
  })
  it('follows a new list: the index is of the rows shown now', () => {
    const narrowed = new Map([['folder', [{ id: 'c' }]]])
    expect(rowListPlace(narrowed, 'c')).toEqual({ parentId: 'folder', index: 0 })
  })
})

describe('focusTakeoffRow', () => {
  /** A virtualized list scrolled to row 50 of 150: it renders a row once the scroll has reached it. */
  const scrolledList = () => {
    vi.stubGlobal('CSS', { escape: (text: string) => text })
    const frames: (() => void)[] = []
    const win = {
      requestAnimationFrame: (run: () => void) => frames.push(run),
      getComputedStyle: (element: { overflowY?: string }) => ({
        overflowY: element.overflowY ?? 'visible',
      }),
    }
    const scroller = {
      win,
      overflowY: 'auto',
      parentElement: null,
      scrollTop: 1450,
      clientHeight: 300,
      getBoundingClientRect: () => ({ top: 0 }),
    }
    const rows = new Map([[null, Array.from({ length: 150 }, (_, at) => ({ id: `row-${at}` }))]])
    const focused: string[] = []
    const rendered = (id: string) => {
      const at = Number(id.slice(4))
      const first = Math.floor(scroller.scrollTop / 29)
      return at >= first && at < first + 10
    }
    const list = {
      win,
      parentElement: scroller,
      dataset: { treeRowPitch: '29' },
      getBoundingClientRect: () => ({ top: -scroller.scrollTop }),
    }
    const tree = {
      win,
      querySelector: (selector: string) => {
        if (selector.startsWith('[data-takeoff-list')) return list
        const id = /data-takeoff-row="([^"]+)"/.exec(selector)?.[1] ?? ''
        return rendered(id) ? { focus: () => focused.push(id) } : null
      },
    } as unknown as HTMLElement
    return { tree, rows, focused, frames, scroller }
  }

  it('the first row of a scrolled list: scrolled to by index, then focused', () => {
    const { tree, rows, focused, frames, scroller } = scrolledList()
    focusTakeoffRow(tree, rows, 'row-0')
    expect(focused).toEqual([])
    expect(scroller.scrollTop).toBe(0)
    frames.shift()?.()
    expect(focused).toEqual(['row-0'])
    expect(frames).toHaveLength(0)
    vi.unstubAllGlobals()
  })

  it('a rendered row takes the focus at once, with nothing scrolled', () => {
    const { tree, rows, focused, frames, scroller } = scrolledList()
    focusTakeoffRow(tree, rows, 'row-52')
    expect(focused).toEqual(['row-52'])
    expect(scroller.scrollTop).toBe(1450)
    expect(frames).toHaveLength(0)
    vi.unstubAllGlobals()
  })

  it('stops after a few frames if the row never renders', () => {
    const { tree, rows, focused, frames } = scrolledList()
    focusTakeoffRow(tree, rows, 'row-0', 0)
    expect(frames).toHaveLength(0)
    expect(focused).toEqual([])
    vi.unstubAllGlobals()
  })
})
