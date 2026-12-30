import { describe, expect, it } from 'vitest'
import { isSvgControl } from './dom-guards'

const SVG = 'http://www.w3.org/2000/svg'
const XHTML = 'http://www.w3.org/1999/xhtml'

/**
 * An element stand-in: `closest` answers whether a control role is at or above it, `hasAttribute`
 * whether it has its own `tabindex`.
 */
function element(namespaceURI: string, insideControl: boolean, tabindex = false) {
  return {
    nodeType: 1,
    nodeName: 'g',
    namespaceURI,
    hasAttribute: (name: string) => tabindex && name === 'tabindex',
    closest: (selector: string) => (insideControl && selector.includes('role=button') ? {} : null),
  }
}

describe('isSvgControl', () => {
  it('takes an SVG element inside a control role', () => {
    expect(isSvgControl(element(SVG, true))).toBe(true)
  })

  it('takes a focusable SVG element outside a control role (a datum grip)', () => {
    expect(isSvgControl(element(SVG, false, true))).toBe(true)
    expect(isSvgControl(element(XHTML, false, true))).toBe(false)
  })

  it('refuses SVG outside a control, an HTML control and non-elements', () => {
    expect(isSvgControl(element(SVG, false))).toBe(false)
    expect(isSvgControl(element(XHTML, true))).toBe(false)
    expect(isSvgControl({ nodeType: 3, nodeName: '#text' })).toBe(false)
    expect(isSvgControl(null)).toBe(false)
  })
})
