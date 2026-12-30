import { EventDispatcher } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { canvasMap } from './canvas-map'
import { trackRenderer } from './renderer-listeners'

type Resource = EventDispatcher<{ dispose: object }>

/** A renderer as three's: the first draw of a resource adds one `dispose` listener to it. */
function rendererOf() {
  const freed = vi.fn()
  const known = new Set<Resource>()
  const upload = (resource: Resource) => {
    if (known.has(resource)) return
    known.add(resource)
    resource.addEventListener('dispose', freed)
  }
  const renderer = { render: upload, compile: upload, initTexture: upload, dispose: vi.fn() }
  trackRenderer(renderer as never)
  return { renderer, freed }
}

describe('renderer listeners', () => {
  it('takes a closed renderer off the resources it shares, and leaves the open ones on them', () => {
    const shared: Resource = new EventDispatcher()
    const closed = rendererOf()
    const open = rendererOf()
    const other = vi.fn()
    shared.addEventListener('dispose', other)
    closed.renderer.render(shared)
    open.renderer.compile(shared)

    closed.renderer.dispose()
    expect(shared.hasEventListener('dispose', closed.freed)).toBe(false)
    shared.dispatchEvent({ type: 'dispose' })
    expect(closed.freed).not.toHaveBeenCalled()
    expect(open.freed).toHaveBeenCalledOnce()
    expect(other).toHaveBeenCalledOnce()
  })

  it("keeps a nested draw's listeners with the renderer that drew", () => {
    const [own, nested]: Resource[] = [new EventDispatcher(), new EventDispatcher()]
    const inner = rendererOf()
    const added = vi.fn()
    const outer = {
      render: () => {
        inner.renderer.render(nested)
        own.addEventListener('dispose', added)
      },
      dispose: () => {},
    }
    trackRenderer(outer as never)
    outer.render()
    outer.dispose()
    expect(own.hasEventListener('dispose', added)).toBe(false)
    expect(nested.hasEventListener('dispose', inner.freed)).toBe(true)
  })

  it('forgets what is kept for the canvas of a closed renderer only', () => {
    const kept = canvasMap<string>()
    const renderers = ['closed', 'open'].map((value) => {
      const domElement = { value } as unknown as HTMLCanvasElement
      const renderer = { domElement, render: () => {}, dispose: () => {} }
      trackRenderer(renderer as never)
      kept.set(domElement, value)
      return renderer
    })
    renderers[0]!.dispose()
    expect(renderers.map(({ domElement }) => kept.get(domElement))).toEqual([undefined, 'open'])
  })
})
