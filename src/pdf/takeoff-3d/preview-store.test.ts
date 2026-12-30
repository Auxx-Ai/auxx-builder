import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DRAG_PREVIEW } from '../../config/editor-policy'
import { testMarkup } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import {
  clearTakeoff3dPreview,
  readTakeoff3dPreview,
  restTakeoff3dPreview,
  subscribeTakeoff3dPreview,
  withPreviewedMarkups,
} from './preview-store'

const line = (id: string, x = 0) =>
  testMarkup(
    'polyline',
    {
      points: [
        { x, y: 0 },
        { x: x + 10, y: 0 },
      ],
    },
    id,
  )

describe('the Takeoff in 3D preview store', () => {
  let stop: (() => void) | null = null
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    stop?.()
    stop = null
    vi.useRealTimers()
  })

  it('publishes only when the pushes rest, the latest push', () => {
    const listener = vi.fn()
    stop = subscribeTakeoff3dPreview(listener)
    restTakeoff3dPreview(() => [line('a', 1)])
    vi.advanceTimersByTime(DRAG_PREVIEW.restMs - 1)
    restTakeoff3dPreview(() => [line('a', 2)])
    vi.advanceTimersByTime(DRAG_PREVIEW.restMs - 1)
    expect(listener).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(readTakeoff3dPreview()).toEqual([line('a', 2)])
  })

  it('reads nothing without a subscriber', () => {
    const read = vi.fn(() => [line('a')])
    restTakeoff3dPreview(read)
    vi.advanceTimersByTime(DRAG_PREVIEW.restMs * 2)
    expect(read).not.toHaveBeenCalled()
    expect(readTakeoff3dPreview()).toBeNull()
  })

  it('tells nothing for the same markups, and keeps them when the read gives null', () => {
    const listener = vi.fn()
    stop = subscribeTakeoff3dPreview(listener)
    for (const read of [() => [line('a')], () => [line('a')], () => null]) {
      restTakeoff3dPreview(read)
      vi.advanceTimersByTime(DRAG_PREVIEW.restMs)
    }
    expect(listener).toHaveBeenCalledTimes(1)
    expect(readTakeoff3dPreview()).toEqual([line('a')])
  })

  it('clears at once and drops a rest still waiting', () => {
    const listener = vi.fn()
    stop = subscribeTakeoff3dPreview(listener)
    restTakeoff3dPreview(() => [line('a')])
    vi.advanceTimersByTime(DRAG_PREVIEW.restMs)
    restTakeoff3dPreview(() => [line('b')])
    clearTakeoff3dPreview()
    expect(readTakeoff3dPreview()).toBeNull()
    expect(listener).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(DRAG_PREVIEW.restMs)
    expect(readTakeoff3dPreview()).toBeNull()
    expect(listener).toHaveBeenCalledTimes(2)
  })
})

describe('withPreviewedMarkups', () => {
  const documentOf = (markups: PdfMarkup[]) =>
    ({ records: { markups } }) as unknown as Pick<PdfDocument, 'records'>

  it('is the same document without a preview', () => {
    const document = documentOf([line('a')])
    expect(withPreviewedMarkups(document, null)).toBe(document)
    expect(withPreviewedMarkups(document, [])).toBe(document)
  })

  it('replaces by id in place, adds a new id and leaves the document alone', () => {
    const document = documentOf([line('a'), line('b')])
    const shown = withPreviewedMarkups(document, [line('a', 5), line('a:copy', 9)])
    expect(shown.records.markups.map((markup) => markup.id)).toEqual(['a', 'b', 'a:copy'])
    expect(shown.records.markups[0]).toEqual(line('a', 5))
    expect(document.records.markups[0]).toEqual(line('a'))
  })
})
