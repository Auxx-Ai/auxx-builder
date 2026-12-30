import { describe, expect, it } from 'vitest'
import { defaultMarkupStyle } from '../../model/markup'
import { boxTextSurface } from './shared'

describe('what an inline editor’s text sits on', () => {
  const style = defaultMarkupStyle('text-box')

  it('is the box’s fill when it has one that covers', () => {
    expect(
      boxTextSurface({ ...style, fillColor: '#1f5fd1', fillOpacity: 1, strokeColor: '#000000' }),
    ).toEqual({ surface: { color: '#1f5fd1', opacity: 1, role: 'surface' } })
  })

  it('is ink when the line has the same color, as the page draws it', () => {
    expect(
      boxTextSurface({ ...style, fillColor: '#1f5fd1', fillOpacity: 1, strokeColor: '#1f5fd1' }),
    ).toEqual({ surface: { color: '#1f5fd1', opacity: 1, role: 'ink' } })
  })

  it('is the paper without a fill, or under a thin one', () => {
    expect(boxTextSurface({ ...style, fillColor: null, fillOpacity: 1 })).toEqual({})
    expect(boxTextSurface({ ...style, fillColor: '#1f5fd1', fillOpacity: 0.2 })).toEqual({})
  })
})
