import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { RibbonGroupModel } from '../../actions/ribbon-places'
import {
  type FoldObserver,
  type FoldReading,
  RibbonFoldMeasurer,
  ribbonLayoutSignature,
  sameRibbonLayoutSignature,
} from './ribbon-fold'
import type { RibbonPresentation } from './ribbon-layout'
import type { CanvasCandidate } from './ribbon-escape'
import { focusShownCanvas } from './ribbon-escape'

/** A row with a protected first group and a stacked alternative for the last. */
function setup(rowWidth: number) {
  let layout: RibbonPresentation[] = ['full', 'full', 'full']
  const options = [
    { full: 300, compact: 300, menu: 60 },
    { full: 300, compact: 300, menu: 60 },
    { full: 300, compact: 160, menu: 80 },
  ]
  let callback = () => {}
  const observer: FoldObserver = { observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() }
  const read = vi.fn(
    (): FoldReading => ({
      groups: options.map((widths, i) => ({
        id: String(i),
        key: String(widths.full),
        state: layout[i],
        width: widths[layout[i]],
        compact: i === 2,
        menu: true,
      })),
      rowWidth,
    }),
  )
  const measurer: RibbonFoldMeasurer = new RibbonFoldMeasurer(
    {
      read,
      apply: (next) => {
        layout = next
        measurer.request()
      },
    },
    (fire) => {
      callback = fire
      return observer
    },
  )
  const element = {} as Element
  measurer.attach(element)
  return {
    measurer,
    observer,
    read,
    element,
    fire: () => callback(),
    layout: () => layout,
    resize: (width: number) => {
      rowWidth = width
      callback()
    },
    options,
  }
}

describe('RibbonFoldMeasurer', () => {
  it('waits for layout, batches changes and reuses measurements on resize', () => {
    const { measurer, observer, read, element, fire, layout, resize, options } = setup(800)
    measurer.request()
    expect(read).not.toHaveBeenCalled()
    expect(observer.unobserve).toHaveBeenCalledWith(element)
    expect(observer.observe).toHaveBeenLastCalledWith(element)
    const observed = vi.mocked(observer.observe).mock.calls.length
    fire()
    expect(layout()).toEqual(['full', 'full', 'compact'])
    expect(observer.observe).toHaveBeenCalledTimes(observed)
    resize(706)
    expect(layout()).toEqual(['full', 'full', 'menu'])
    read.mockClear()
    resize(786)
    expect(layout()).toEqual(['full', 'full', 'compact'])
    expect(read).toHaveBeenCalledTimes(1)
    // A changed label in a compact group makes its full presentation fit.
    options[2].full = 150
    fire()
    expect(layout()).toEqual(['full', 'full', 'full'])
  })
})

describe('ribbonLayoutSignature', () => {
  const group = (over: Partial<RibbonGroupModel> = {}): RibbonGroupModel => ({
    id: 'model',
    label: 'Model',
    buttons: [
      {
        kind: 'item',
        size: 'large',
        item: {
          id: 'wall',
          group: 'model',
          label: 'Wall',
          disabled: false,
          pressed: false,
          run: () => {},
        },
      },
    ],
    list: [],
    ...over,
  })

  const sig = (groups: RibbonGroupModel[], extra: Record<string, unknown> = {}) =>
    ribbonLayoutSignature({
      tabId: 'build',
      mode: 'dense',
      fold: true,
      badges: true,
      shown: groups,
      revealedList: null,
      ...extra,
    })

  it('stays equal when only disabled, pressed, or handler state toggles', () => {
    const base = sig([group()])
    const toggled = sig([
      group({
        buttons: [
          {
            kind: 'item',
            size: 'large',
            item: {
              id: 'wall',
              group: 'model',
              label: 'Wall',
              disabled: true,
              disabledReason: 'Unavailable in 3D',
              pressed: true,
              run: () => {},
            },
          },
        ],
      }),
    ])
    expect(sameRibbonLayoutSignature(base, toggled)).toBe(true)
  })

  it('changes when groups, buttons, labels, sizes, badge preference, or custom content identity change', () => {
    const base = sig([group()])
    expect(sameRibbonLayoutSignature(base, sig([group()], { badges: false }))).toBe(false)
    // Relabeled button
    expect(
      sameRibbonLayoutSignature(
        base,
        sig([
          group({
            buttons: [
              {
                kind: 'item',
                size: 'large',
                item: {
                  id: 'wall',
                  group: 'model',
                  label: 'Curtain Wall',
                  disabled: false,
                  run: () => {},
                },
              },
            ],
          }),
        ]),
      ),
    ).toBe(false)
    // Resized button
    expect(
      sameRibbonLayoutSignature(
        base,
        sig([
          group({
            buttons: [
              {
                kind: 'item',
                size: 'small',
                item: { id: 'wall', group: 'model', label: 'Wall', disabled: false, run: () => {} },
              },
            ],
          }),
        ]),
      ),
    ).toBe(false)
    // Added group
    expect(
      sameRibbonLayoutSignature(base, sig([group(), group({ id: 'edit', label: 'Edit' })])),
    ).toBe(false)
    // Revealed list state
    expect(
      sameRibbonLayoutSignature(
        base,
        sig([group()], { revealedList: { group: 'model', serial: 1 } }),
      ),
    ).toBe(false)
    // Custom group content identity
    const contentA = createElement('span', null, 'A')
    const contentB = createElement('span', null, 'B')
    const withA = sig([group()], { content: { 'build:model': contentA } })
    expect(
      sameRibbonLayoutSignature(withA, sig([group()], { content: { 'build:model': contentA } })),
    ).toBe(true)
    expect(
      sameRibbonLayoutSignature(withA, sig([group()], { content: { 'build:model': contentB } })),
    ).toBe(false)
  })
})

describe('ribbon-escape', () => {
  /** A stand-in element: in the page or not, shown (one client rect) or not; records its focus. */
  function candidate(isConnected: boolean, shown: boolean) {
    const calls: (FocusOptions | undefined)[] = []
    const element: CanvasCandidate = {
      isConnected,
      getClientRects: () => ({ length: shown ? 1 : 0 }),
      focus: (options) => calls.push(options),
    }
    return { element, calls }
  }

  describe('focusShownCanvas', () => {
    it('focuses the first shown canvas without scrolling, skipping missing, detached and hidden ones', () => {
      const detached = candidate(false, true)
      const hidden = candidate(true, false)
      const shown = candidate(true, true)
      const later = candidate(true, true)
      expect(
        focusShownCanvas([
          null,
          undefined,
          detached.element,
          hidden.element,
          shown.element,
          later.element,
        ]),
      ).toBe(true)
      expect(detached.calls).toEqual([])
      expect(hidden.calls).toEqual([])
      expect(shown.calls).toEqual([{ preventScroll: true }])
      expect(later.calls).toEqual([])
    })

    it('reports false when no canvas is shown, so the ribbon blurs its control instead', () => {
      const hidden = candidate(true, false)
      expect(focusShownCanvas([hidden.element])).toBe(false)
      expect(focusShownCanvas([])).toBe(false)
      expect(hidden.calls).toEqual([])
    })
  })
})
