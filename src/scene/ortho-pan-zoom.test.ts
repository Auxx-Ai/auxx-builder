import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Matrix4, Vector3 } from 'three'
import {
  installOrthoPanZoom,
  orthoPanDelta,
  takesNavigationPress,
  WHEEL_GESTURE_QUIET_MS,
  wheelZoom,
  zoomAtPointerPan,
  type OrthoPanZoomBinding,
} from './ortho-pan-zoom'

describe('ortho pan and zoom steps', () => {
  it('pans opposite the pointer along the camera axes, scaled by the zoom', () => {
    // A plan camera: right +X, up +Y.
    const camera = { matrix: new Matrix4(), zoom: 2 }
    const delta = orthoPanDelta(camera, 10, 4)
    expect(delta.x).toBeCloseTo(-5)
    expect(delta.y).toBeCloseTo(2)
    expect(delta.z).toBeCloseTo(0)
  })

  it('follows a turned camera (section: right +X, up +Z)', () => {
    const matrix = new Matrix4().makeBasis(
      new Vector3(1, 0, 0),
      new Vector3(0, 0, 1),
      new Vector3(0, -1, 0),
    )
    const delta = orthoPanDelta({ matrix, zoom: 1 }, -3, 6)
    expect(delta.toArray()).toEqual([3, 0, 6])
  })

  it('zooms in for a negative wheel delta and out for a positive one', () => {
    expect(wheelZoom(1, -100)).toBeCloseTo(Math.exp(0.2))
    expect(wheelZoom(2, 100)).toBeCloseTo(2 * Math.exp(-0.2))
    expect(wheelZoom(3, 0)).toBe(3)
  })

  it('keeps the point under the pointer in place while zooming', () => {
    const matrix = new Matrix4()
    const from = 2,
      to = 4,
      dx = 100,
      dy = -60
    // The world point under the pointer before and after, relative to the camera at the origin.
    const before = new Vector3(dx / from, -dy / from, 0)
    const pan = zoomAtPointerPan(matrix, from, to, dx, dy)
    const after = new Vector3(dx / to, -dy / to, 0).add(pan)
    expect(after.x).toBeCloseTo(before.x)
    expect(after.y).toBeCloseTo(before.y)
    expect(zoomAtPointerPan(matrix, from, to, 0, 0).length()).toBe(0)
  })
})

describe('data-wheel-pan', () => {
  let win: EventTarget
  let canvas: HTMLCanvasElement
  let controls: ReturnType<typeof installOrthoPanZoom>
  // A wheel event at least the momentum gap after the last: each one is its own kind.
  let time = 0
  const wheel = (init: Partial<WheelEvent> = {}) =>
    ({
      deltaX: 0,
      deltaY: 10,
      deltaMode: 0,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      clientX: 0,
      clientY: 0,
      timeStamp: (time += 1000),
      preventDefault() {},
      ...init,
    }) as WheelEvent

  beforeEach(() => {
    vi.useFakeTimers()
    win = new EventTarget()
    vi.stubGlobal('window', win)
    const doc = Object.assign(new EventTarget(), { defaultView: win })
    canvas = Object.assign(new EventTarget(), {
      dataset: {},
      style: {},
      parentElement: null,
      ownerDocument: doc,
      clientHeight: 600,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    }) as unknown as HTMLCanvasElement
    const binding: OrthoPanZoomBinding = {
      camera: { matrix: new Matrix4(), zoom: 1 },
      enabled: () => true,
      panMode: false,
      idleCursor: '',
      zoom: () => 1,
      canZoom: () => true,
      clampZoom: (zoom) => zoom,
      setZoom() {},
      zoomGestureEnded() {},
      panBy() {},
      panEnded() {},
      changed() {},
      interrupt() {},
      plainWheelPans: () => true,
    }
    controls = installOrthoPanZoom(canvas, binding)
  })
  afterEach(() => {
    controls.dispose()
    vi.useRealTimers()
  })

  it('is set while a plain-wheel pan runs and cleared by its quiet time', () => {
    controls.wheel(wheel())
    expect(canvas.dataset.wheelPan).toBe('true')
    vi.advanceTimersByTime(WHEEL_GESTURE_QUIET_MS)
    expect(canvas.dataset.wheelPan).toBe('false')
  })

  it('is not set by a Ctrl or Cmd wheel zoom, and a switch to zoom clears it', () => {
    controls.wheel(wheel({ ctrlKey: true }))
    expect(canvas.dataset.wheelPan).not.toBe('true')
    controls.wheel(wheel())
    controls.wheel(wheel({ metaKey: true }))
    expect(canvas.dataset.wheelPan).toBe('false')
  })

  it('is cleared on blur and on dispose', () => {
    controls.wheel(wheel())
    win.dispatchEvent(new Event('blur'))
    expect(canvas.dataset.wheelPan).toBe('false')
    controls.wheel(wheel())
    controls.dispose()
    expect(canvas.dataset.wheelPan).toBe('false')
  })
})

describe('a navigation press on a DOM overlay over the canvas', () => {
  // The canvas's parent holds the overlays (`useDomOverlay`); the pan takes their navigation
  // presses in the parent's capture phase.
  let parentDown: ((event: PointerEvent) => void) | undefined
  let canvas: HTMLCanvasElement
  let controls: ReturnType<typeof installOrthoPanZoom> | undefined
  const element = (localName: string, extra: object = {}) => ({
    nodeType: 1,
    nodeName: localName.toUpperCase(),
    localName,
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    isContentEditable: false,
    closest: (): unknown => null,
    ...extra,
  })
  const marker = element('path', { namespaceURI: 'http://www.w3.org/2000/svg' })
  const field = element('input')
  const outside = element('div')
  const press = (target: unknown, init: Partial<PointerEvent> = {}) => {
    const event = {
      type: 'pointerdown',
      target,
      pointerId: 7,
      pointerType: 'mouse',
      button: 0,
      shiftKey: false,
      clientX: 10,
      clientY: 20,
      stopPropagation: vi.fn(),
      preventDefault: vi.fn(),
      ...init,
    } as unknown as PointerEvent & {
      stopPropagation: ReturnType<typeof vi.fn>
      preventDefault: ReturnType<typeof vi.fn>
    }
    parentDown?.(event)
    return event
  }
  const install = (panMode: boolean) => {
    controls = installOrthoPanZoom(canvas, {
      camera: { matrix: new Matrix4(), zoom: 1 },
      enabled: () => true,
      panMode,
      idleCursor: '',
      zoom: () => 1,
      canZoom: () => true,
      clampZoom: (zoom) => zoom,
      setZoom() {},
      zoomGestureEnded() {},
      panBy() {},
      panEnded() {},
      changed() {},
      interrupt() {},
    })
  }

  beforeEach(() => {
    parentDown = undefined
    vi.stubGlobal('window', new EventTarget())
    const doc = Object.assign(new EventTarget(), { defaultView: window })
    const parent = {
      contains: (node: unknown) => node === marker || node === field || node === canvas,
      addEventListener: (type: string, listener: (event: PointerEvent) => void) => {
        if (type === 'pointerdown') parentDown = listener
      },
      removeEventListener: (type: string) => {
        if (type === 'pointerdown') parentDown = undefined
      },
    }
    canvas = Object.assign(new EventTarget(), {
      ...element('canvas'),
      dataset: {},
      style: {},
      parentElement: parent,
      ownerDocument: doc,
      clientHeight: 600,
      setPointerCapture: vi.fn(),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    }) as unknown as HTMLCanvasElement
  })
  afterEach(() => {
    controls?.dispose()
    controls = undefined
  })

  it('pans with the Pan tool instead of reaching the overlay', () => {
    install(true)
    const event = press(marker)
    expect(event.stopPropagation).toHaveBeenCalled()
    expect(canvas.dataset.scenePan).toBe('true')
    // The canvas holds the pointer: the moves and the release reach the pan.
    expect(canvas.setPointerCapture).toHaveBeenCalledWith(7)
  })

  it("leaves a shared design's section box faces their own drag under the Pan tool", () => {
    install(true)
    const closest = vi.spyOn(marker, 'closest').mockReturnValue({})
    expect(press(marker).stopPropagation).not.toHaveBeenCalled()
    expect(press(marker, { button: 1 }).stopPropagation).toHaveBeenCalled()
    closest.mockRestore()
  })

  it('pans with the middle button under any tool', () => {
    install(false)
    expect(press(marker, { button: 1 }).stopPropagation).toHaveBeenCalled()
    expect(canvas.dataset.scenePan).toBe('true')
  })

  it('leaves an ordinary press to the overlay', () => {
    install(false)
    expect(press(marker).stopPropagation).not.toHaveBeenCalled()
    expect(canvas.dataset.scenePan).not.toBe('true')
  })

  it('leaves presses on a text field, outside the view, by a finger, or on the canvas itself', () => {
    install(true)
    expect(press(field).stopPropagation).not.toHaveBeenCalled()
    expect(press(outside).stopPropagation).not.toHaveBeenCalled()
    expect(press(marker, { pointerType: 'touch' }).stopPropagation).not.toHaveBeenCalled()
    // The canvas's own listener takes that one.
    expect(press(canvas).stopPropagation).not.toHaveBeenCalled()
  })

  it("tells capture listeners on the canvas which presses are the pan's, until disposed", () => {
    install(true)
    expect(takesNavigationPress(press(null), canvas)).toBe(true)
    expect(takesNavigationPress(press(null, { pointerType: 'touch' }), canvas)).toBe(false)
    controls?.dispose()
    controls = undefined
    expect(parentDown).toBeUndefined()
    // No pan installed: only the middle button or Space.
    expect(takesNavigationPress(press(null), canvas)).toBe(false)
    expect(takesNavigationPress(press(null, { button: 1 }), canvas)).toBe(true)
  })
})
