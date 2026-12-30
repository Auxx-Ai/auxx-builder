import { ShaderLib } from 'three'
import { describe, expect, it } from 'vitest'
import type { LiveOverlayView } from './live-overlay'
import { withPageTone } from '../appearance/tone'
import {
  overlayPageTint,
  PAGE_INK_ALPHA_UNIFORM,
  PAGE_TINT_UNIFORM,
  withPageCompare,
  withPageTint,
} from './overlay-blend'

const view = (sources: number): LiveOverlayView =>
  ({ sources: Array.from({ length: sources }, () => ({})) }) as unknown as LiveOverlayView

describe('overlayPageTint', () => {
  it('covers the pages with an overlaid view that has sources, in Two colors only', () => {
    const views = new Map([
      ['p1', [view(1)]],
      ['p2', [view(0)]],
      ['p3', [view(0), view(1)]],
    ])
    const tint = overlayPageTint({ views, colors: { page: '#00a000' } })
    expect(tint?.color).toBe('#00a000')
    expect([...(tint?.pageIds ?? [])]).toEqual(['p1', 'p3'])
    expect(overlayPageTint({ views, colors: { page: null } })).toBeNull()
    expect(overlayPageTint(null)).toBeNull()
  })

  it('is null when no page has sources', () => {
    const views = new Map([['p1', [view(0)]]])
    expect(overlayPageTint({ views, colors: { page: '#00a000' } })).toBeNull()
  })
})

describe('withPageTint', () => {
  it('lightens after the map in the basic material', () => {
    const patched = withPageTint(ShaderLib.basic.fragmentShader)
    expect(patched).toContain(`uniform vec3 ${PAGE_TINT_UNIFORM};`)
    expect(patched).toMatch(
      /#include <map_fragment>\n\tdiffuseColor\.rgb = max\( diffuseColor\.rgb, pageTint \);/,
    )
  })

  it('refuses a shader without the map chunk', () => {
    expect(() => withPageTint('void main() {}')).toThrow()
  })
})

describe('withPageCompare', () => {
  const patched = withPageTone(withPageCompare(withPageTint(ShaderLib.basic.fragmentShader)))

  it('is found by withPageTone, so the tone still follows the Lighten', () => {
    const tint = patched.indexOf('diffuseColor.rgb = max( diffuseColor.rgb, pageTintHere );')
    expect(tint).toBeGreaterThan(-1)
    expect(patched.indexOf('if ( pageToneMode != 0 ) {', tint)).toBeGreaterThan(tint)
  })

  it('declares what it reads before main and writes the alpha last', () => {
    const main = patched.indexOf('void main() {')
    expect(patched.indexOf(`uniform float ${PAGE_INK_ALPHA_UNIFORM};`)).toBeLessThan(main)
    expect(patched.indexOf('uniform int pageToneMode;')).toBeLessThan(main)
    expect(patched.indexOf('float pageImagePhoto')).toBeLessThan(main)
    expect(patched.indexOf('gl_FragColor.a = 1.0 - pageCompareInk')).toBeGreaterThan(
      patched.indexOf('#include <dithering_fragment>'),
    )
  })

  it('leaves Original alone: the photo test and the alpha sit behind their uniforms', () => {
    expect(patched).toContain('pageToneMode != 0 && pageTint != vec3( 0.0 ) ? pageImagePhoto')
    expect(patched).toContain(`if ( ${PAGE_INK_ALPHA_UNIFORM} > 0.5 ) {`)
    expect(patched).toContain(`${PAGE_INK_ALPHA_UNIFORM} > 0.5 ? ( 1.0 - pageTintPhoto )`)
  })

  it('refuses a shader without the tint', () => {
    expect(() => withPageCompare(ShaderLib.basic.fragmentShader)).toThrow()
  })
})
