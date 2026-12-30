/**
 * A varying badge's editor and a click off it (the VF10 amendment of November 5): when its text
 * writes, and the field session a click elsewhere commits through.
 */
import { describe, expect, it, vi } from 'vitest'
import { MeasurementFieldSession } from '../../ui/measurement-field'
import { edgeBadgeTextWrites } from './edge-badge'

describe('edgeBadgeTextWrites', () => {
  const entry = { touched: true, text: '6', opened: '8', writesSameText: false }

  it('writes changed text, and a blank over a value, which clears', () => {
    expect(edgeBadgeTextWrites(entry)).toBe(true)
    expect(edgeBadgeTextWrites({ ...entry, text: '  ' })).toBe(true)
  })

  it('leaves untouched text and text as it opened: a rounded value or a link stays as saved', () => {
    expect(edgeBadgeTextWrites({ ...entry, touched: false })).toBe(false)
    expect(edgeBadgeTextWrites({ ...entry, text: ' 8 ' })).toBe(false)
  })

  it('writes the same text on several targets once typed, and not untouched', () => {
    expect(edgeBadgeTextWrites({ ...entry, text: '8', writesSameText: true })).toBe(true)
    expect(edgeBadgeTextWrites({ ...entry, touched: false, writesSameText: true })).toBe(false)
  })
})

describe('a click off the editor commits through the field session', () => {
  const open = (commit: (text: string) => string | null) => {
    const onClose = vi.fn()
    const session = new MeasurementFieldSession(() => ({
      lifecycle: 'editor',
      displayText: '8',
      commit,
      onClose,
    }))
    return { session, onClose }
  }

  it('commits once and closes; Enter then has nothing left to write', () => {
    const commit = vi.fn(() => null)
    const { session, onClose } = open(commit)
    session.change('6')
    session.blur()
    expect(commit).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledWith('blur')
    session.key('Enter', false)
    session.blur()
    expect(commit).toHaveBeenCalledTimes(1)
  })

  it('after Enter, a click off writes nothing', () => {
    const commit = vi.fn(() => null)
    const { session } = open(commit)
    session.change('6')
    session.key('Enter', false)
    session.blur()
    expect(commit).toHaveBeenCalledTimes(1)
  })

  it('a refusal keeps the editor, with the message, and the text', () => {
    const { session, onClose } = open(() => 'Type a length.')
    session.change('abc')
    session.blur()
    expect(session.error).toBe('Type a length.')
    expect(session.text).toBe('abc')
    expect(session.closed).toBe(false)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('after Escape, a click off writes nothing', () => {
    const commit = vi.fn(() => null)
    const { session } = open(commit)
    session.change('6')
    session.key('Escape', false)
    session.blur()
    expect(commit).not.toHaveBeenCalled()
  })
})
