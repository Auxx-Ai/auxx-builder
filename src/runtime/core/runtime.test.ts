import { describe, expect, it, vi } from 'vitest'
import { flushMicrotasks } from '../../test-support/async'
import { createEditorRuntime } from './runtime'

describe('feedback', () => {
  it('showError shows an error and keeps the channel on success', () => {
    const { feedback } = createEditorRuntime()
    feedback.showError('Too short.')
    feedback.showError(null)
    feedback.showError('')
    expect(feedback.gestureError.get()).toBe('Too short.')
    feedback.showError('Moved.', 'message')
    expect(feedback.message.get()).toBe('Moved.')
  })

  it('reportOrClear clears the channel on success', () => {
    const { feedback } = createEditorRuntime()
    feedback.reportOrClear('Too short.')
    expect(feedback.gestureError.get()).toBe('Too short.')
    feedback.reportOrClear(null)
    expect(feedback.gestureError.get()).toBe('')
  })
})

describe('selection', () => {
  it('takes values and updater functions, as React setters do', () => {
    const { selection } = createEditorRuntime()
    selection.setSelection(['a'])
    selection.setSelection((current) => [...current, 'b'])
    expect(selection.selection.get()).toEqual(['a', 'b'])
    expect(selection.selected.get()).toBe('b')
    selection.setSelectMultiple((on) => !on)
    expect(selection.selectMultiple.get()).toBe(true)
  })

  it('keeps the current list for the same ids', () => {
    const { selection } = createEditorRuntime()
    selection.setSelection(['a', 'b'])
    const list = selection.selection.get()
    selection.setSelection(['a', 'b'])
    selection.setCheckedViewIds(['v'])
    const checked = selection.checkedViewIds.get()
    selection.setCheckedViewIds(() => ['v'])
    expect(selection.selection.get()).toBe(list)
    expect(selection.checkedViewIds.get()).toBe(checked)
  })

  it('leaves a refused selection as it was and reports the reason after the update', async () => {
    const { selection } = createEditorRuntime()
    const refused = vi.fn()
    selection.selectionGuard.current = {
      allows: (next) => (next.includes('outside') ? 'Not in the group.' : null),
      refused,
    }
    selection.setSelection(['inside'])
    selection.setSelection((current) => [...current, 'outside'])
    expect(selection.selection.get()).toEqual(['inside'])
    expect(refused).not.toHaveBeenCalled()
    await flushMicrotasks()
    expect(refused).toHaveBeenCalledWith('Not in the group.')
    selection.setSelectionUnguarded(['outside'])
    expect(selection.selection.get()).toEqual(['outside'])
  })

  it('setSelected selects one item on the Properties tab with no clearance item', () => {
    const { selection, panels } = createEditorRuntime()
    panels.setPropertyTab('issues')
    selection.setClearanceItem('wall-1')
    selection.setSelection(['a', 'b'])
    selection.setSelected('c')
    expect(selection.selection.get()).toEqual(['c'])
    expect(selection.clearanceItem.get()).toBeNull()
    expect(panels.propertyTab.get()).toBe('properties')
    selection.setSelected(null)
    expect(selection.selection.get()).toEqual([])
  })
})

describe('panels', () => {
  it('selectInInspector clears the checked views, selects and shows the properties', () => {
    const { selection, panels, store } = createEditorRuntime()
    selection.setCheckedViewIds(['v1'])
    panels.setPropertyTab('views')
    const listener = vi.fn()
    store.subscribe(panels.showProperties, listener)
    panels.selectInInspector('wall-1')
    expect(selection.checkedViewIds.get()).toEqual([])
    expect(selection.selection.get()).toEqual(['wall-1'])
    expect(panels.showProperties.get()).toBe(true)
    expect(panels.propertyTab.get()).toBe('properties')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('selectInInspector runs its own select step instead of selecting the id', () => {
    const { selection, panels } = createEditorRuntime()
    panels.selectInInspector(null, { select: () => selection.setSelection(['a', 'b']) })
    expect(selection.selection.get()).toEqual(['a', 'b'])
    expect(panels.showProperties.get()).toBe(true)
  })
})

describe('event log', () => {
  it('records cell writes and command calls in order, in development', () => {
    let time = 0
    const runtime = createEditorRuntime<{
      commands: { undo: () => string }
      surface: unknown
      constraintNotice: unknown
      candidate: unknown
      gateSurface: string
    }>({ dev: true, now: () => (time += 1) })
    runtime.commands.bind({ undo: () => 'undone' })
    runtime.feedback.setMessage('Saved.')
    runtime.commands.undo()
    expect(runtime.debug().entries()).toEqual([
      { kind: 'write', name: 'feedback.message', previous: '', next: 'Saved.', time: 1 },
      { kind: 'command', name: 'undo', result: '"undone"', time: 2 },
    ])
  })

  it('keeps only the newest entries past its capacity', () => {
    const runtime = createEditorRuntime({ log: { enabled: true, capacity: 3 } })
    for (let i = 1; i <= 5; i += 1) runtime.feedback.setMessage(`m${i}`)
    const entries = runtime.debug().entries()
    expect(entries.map((entry) => (entry.kind === 'write' ? entry.next : null))).toEqual([
      'm3',
      'm4',
      'm5',
    ])
  })

  it('records nothing when off', () => {
    const runtime = createEditorRuntime({ dev: false })
    runtime.feedback.setMessage('Saved.')
    expect(runtime.debug().entries()).toEqual([])
  })
})

describe('window.editor', () => {
  it('is the attached runtime in development, until it is disposed', () => {
    const win: { editor?: unknown } = {}
    vi.stubGlobal('window', win)
    const first = createEditorRuntime({ dev: true })
    const second = createEditorRuntime({ dev: true })
    const disposeFirst = first.attach()
    second.attach()
    disposeFirst()
    expect(win.editor).toBe(second)
    second.dispose()
    second.dispose()
    expect('editor' in win).toBe(false)
  })

  it('goes on the named global, so two apps can be attached at once', () => {
    const win: { editor?: unknown; pdfApp?: unknown } = {}
    vi.stubGlobal('window', win)
    const editor = createEditorRuntime({ dev: true })
    const pdfApp = createEditorRuntime({ dev: true, globalName: 'pdfApp' })
    editor.attach()
    const disposePdfApp = pdfApp.attach()
    expect(win.editor).toBe(editor)
    expect(win.pdfApp).toBe(pdfApp)
    disposePdfApp()
    expect('pdfApp' in win).toBe(false)
    expect(win.editor).toBe(editor)
  })

  it('is not set outside development', () => {
    const win: { editor?: unknown } = {}
    vi.stubGlobal('window', win)
    createEditorRuntime({ dev: false }).attach()
    expect('editor' in win).toBe(false)
  })
})
