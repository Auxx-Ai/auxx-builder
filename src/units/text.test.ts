import { describe, expect, it } from 'vitest'
import { capitalize, escapeRegExp } from './text'

describe('text', () => {
  it('escapes a pattern', () => {
    expect(new RegExp(escapeRegExp('a.b*(c)')).test('a.b*(c)')).toBe(true)
    expect(new RegExp(escapeRegExp('a.b')).test('axb')).toBe(false)
  })

  it('capitalizes the first character', () => {
    expect(capitalize('slab')).toBe('Slab')
    expect(capitalize('')).toBe('')
  })
})
