/**
 * The `commit` field's input over its typed text (`commitInputActions`, what `StatusCommitInput`
 * does with its edits and keys): Escape never commits, Enter runs the field's command even when
 * the text is unchanged, and a live field emits while it is typed.
 */
import { describe, expect, it, vi } from 'vitest'
import { commitInputActions, type CommitInputOptions } from './status-commit-input'

const reads = (text: string) => (/^-?\d+(\.\d*)?$/.test(text.trim()) ? Number(text) : null)

const field = (options: Partial<CommitInputOptions> = {}) => {
  const session = { text: null as string | null }
  const onCommit = vi.fn()
  const actions = commitInputActions(session, () => {}, {
    value: '100',
    parse: reads,
    onCommit,
    ...options,
  })
  return { session, onCommit, actions }
}

describe('the commit field', () => {
  it('commits nothing on Escape, also in the blur it causes', () => {
    const onEscape = vi.fn()
    const { session, onCommit, actions } = field({ onEscape })
    actions.change('250')
    actions.escape(() => actions.blur())
    expect(onCommit).not.toHaveBeenCalled()
    expect(session.text).toBeNull()
    expect(onEscape).toHaveBeenCalledOnce()
  })

  it('commits nothing on Escape without an Escape command', () => {
    const { onCommit, actions } = field()
    actions.change('250')
    actions.escape(() => actions.blur())
    expect(onCommit).not.toHaveBeenCalled()
  })

  it('commits typed text on blur', () => {
    const { onCommit, actions } = field()
    actions.change('250')
    actions.blur()
    expect(onCommit).toHaveBeenCalledWith('250')
  })

  it('commits then runs its Enter command', () => {
    const order: string[] = []
    const { actions } = field({
      onCommit: (text) => order.push(`commit ${text}`),
      onEnter: () => order.push('enter'),
    })
    actions.change('-40')
    expect(actions.enter()).toBe(true)
    expect(order).toEqual(['commit -40', 'enter'])
  })

  it('runs its Enter command on the value shown, untouched or retyped as is', () => {
    const onEnter = vi.fn()
    const { onCommit, actions } = field({ onEnter })
    actions.enter()
    actions.change('100')
    actions.enter()
    expect(onEnter).toHaveBeenCalledTimes(2)
    expect(onCommit).not.toHaveBeenCalled()
  })

  it('keeps text that does not read on Enter, without running the command', () => {
    const onEnter = vi.fn()
    const { session, actions } = field({ onEnter })
    actions.change('abc')
    expect(actions.enter()).toBe(false)
    expect(onEnter).not.toHaveBeenCalled()
    expect(session.text).toBe('abc')
  })

  it('emits each edit that reads while live, committing nothing', () => {
    const onLive = vi.fn()
    const { onCommit, actions } = field({ onLive })
    actions.change('-')
    actions.change('-4')
    actions.change('-45')
    expect(onLive.mock.calls).toEqual([['-4'], ['-45']])
    expect(onCommit).not.toHaveBeenCalled()
  })
})
