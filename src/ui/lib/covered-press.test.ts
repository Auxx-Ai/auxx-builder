import { describe, expect, it } from 'vitest'
import { strayCanvasClick } from './covered-press'

const element = (localName: string) =>
  ({ nodeType: 1, nodeName: localName, localName }) as unknown as Element
const click = (target: Element, detail = 1) => ({ target, detail }) as unknown as MouseEvent

describe('strayCanvasClick', () => {
  const canvas = element('canvas')
  const button = element('button')

  it("takes a popover button's tap that the canvas behind it got", () => {
    expect(strayCanvasClick(button, click(canvas))).toBe(true)
  })

  it('leaves the canvas its own taps, and every other element its clicks', () => {
    expect(strayCanvasClick(canvas, click(canvas))).toBe(false)
    expect(strayCanvasClick(null, click(canvas))).toBe(false)
    expect(strayCanvasClick(button, click(canvas, 0))).toBe(false)
    expect(strayCanvasClick(element('svg'), click(button))).toBe(false)
  })
})
