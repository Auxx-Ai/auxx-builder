import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createActivityStore } from '../../../activity/activity-store'
import {
  ACTIVITY_NOTIFY_INTERVAL_MS,
  ACTIVITY_SHOW_DELAY_MS,
  type ActivityPresenter,
  type ActivityView,
  createActivityPresenter,
} from '../../../activity/presenter'
import { ribbonBarPick, sameBarPick } from './selections'
import { followActivitySelection } from './use-activity'

const app = { kind: 'app' } as const
let presenter: ActivityPresenter | undefined

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  presenter?.dispose()
  presenter = undefined
  vi.useRealTimers()
})

function setup() {
  const store = createActivityStore(() => Date.now())
  presenter = createActivityPresenter(store, {
    now: () => Date.now(),
    setTimeout: (callback, ms) => setTimeout(callback, ms),
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  })
  let rendered: ActivityView = presenter.snapshot()
  const onChange = vi.fn((view: ActivityView) => {
    rendered = view
  })
  const select = (view: ActivityView) => ribbonBarPick(view, null)
  followActivitySelection(
    presenter,
    () => ({ view: rendered, select, equal: sameBarPick }),
    onChange,
  )
  return { store, onChange, picked: () => select(rendered) }
}

describe('following an activity surface selection', () => {
  it('passes a view on only when what the surface shows changed', () => {
    const { store, onChange, picked } = setup()
    const handle = store.start({ kind: 'job', scope: app, done: 0, total: 1000 })
    vi.advanceTimersByTime(ACTIVITY_SHOW_DELAY_MS)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(picked()).toMatchObject({ kind: 'job', value: 0 })
    // Under one percent: the presenter notifies, the surface does not render.
    handle.update({ done: 5 })
    vi.advanceTimersByTime(ACTIVITY_NOTIFY_INTERVAL_MS)
    expect(onChange).toHaveBeenCalledTimes(1)
    handle.update({ done: 500 })
    vi.advanceTimersByTime(ACTIVITY_NOTIFY_INTERVAL_MS)
    expect(onChange).toHaveBeenCalledTimes(2)
    expect(picked()?.value).toBe(0.5)
  })

  it('ignores tasks outside the surface', () => {
    const { store, onChange } = setup()
    store.start({ kind: 'view.draw', scope: { kind: 'view', documentId: 'd', viewKey: 'v' } })
    vi.advanceTimersByTime(ACTIVITY_SHOW_DELAY_MS + ACTIVITY_NOTIFY_INTERVAL_MS)
    expect(onChange).not.toHaveBeenCalled()
  })
})
