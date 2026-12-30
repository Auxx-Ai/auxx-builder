/**
 * Lets a closed viewport's renderer go. three.js adds a `dispose` listener to every texture,
 * geometry and material a renderer draws and only the resource's own `dispose` removes it. On a
 * resource every view shares (three's own lookup texture and sprite geometry, the material
 * library's textures) the listeners of closed views stay for good, and each keeps its renderer,
 * canvas and whole scene: opening and closing family editors grew the page until a reload.
 *
 * While a tracked renderer draws, the `dispose` listeners added are its own; its `dispose` removes
 * them (R3F calls it once the canvas is gone for good, never for a kept view that is hidden).
 * Disposing the shared resources instead would upload them again in every open view.
 */
import { EventDispatcher, type WebGLRenderer } from 'three'
import { releaseCanvas } from './canvas-map'

type Listener = (event: unknown) => void
interface Added {
  target: WeakRef<Dispatcher>
  listener: Listener
}
interface Dispatcher {
  addEventListener(type: string, listener: Listener): void
  hasEventListener(type: string, listener: Listener): boolean
  removeEventListener(type: string, listener: Listener): void
}
interface Tracked {
  added: Added[]
  /** The length at which listeners already gone are swept, doubled from what is left. */
  sweepAt: number
}

const SWEEP_FROM = 1024
/** The renderer drawing now; draws nest (a render target's pass inside a frame). */
let drawing: Tracked | null = null
let installed = false
const followed = new WeakSet<object>()

const alive = ({ target, listener }: Added) =>
  target.deref()?.hasEventListener('dispose', listener) ?? false

function install() {
  if (installed) return
  installed = true
  const prototype = EventDispatcher.prototype as unknown as Dispatcher
  const add = prototype.addEventListener
  prototype.addEventListener = function (this: Dispatcher, type, listener) {
    if (drawing && type === 'dispose' && !this.hasEventListener(type, listener)) {
      if (drawing.added.length >= drawing.sweepAt) {
        drawing.added = drawing.added.filter(alive)
        drawing.sweepAt = Math.max(SWEEP_FROM, drawing.added.length * 2)
      }
      drawing.added.push({ target: new WeakRef(this), listener })
    }
    add.call(this, type, listener)
  }
}

/** The renderer's methods that upload resources. */
const UPLOADS = ['render', 'compile', 'initTexture'] as const

/** Makes `renderer.dispose` let go of its canvas (`canvas-map.ts`) and of the listeners it adds. */
export function trackRenderer(
  renderer: Pick<WebGLRenderer, (typeof UPLOADS)[number] | 'dispose' | 'domElement'>,
): void {
  if (followed.has(renderer)) return
  followed.add(renderer)
  install()
  const own: Tracked = { added: [], sweepAt: SWEEP_FROM }
  const methods = renderer as unknown as Record<string, (...args: unknown[]) => unknown>
  for (const name of UPLOADS) {
    const upload = methods[name]
    if (!upload) continue
    methods[name] = function (this: unknown, ...args) {
      const outer = drawing
      drawing = own
      try {
        return upload.apply(this, args)
      } finally {
        drawing = outer
      }
    }
  }
  const dispose = methods.dispose
  methods.dispose = function (this: unknown, ...args) {
    const result = dispose.apply(this, args)
    for (const { target, listener } of own.added)
      target.deref()?.removeEventListener('dispose', listener)
    own.added = []
    releaseCanvas(renderer.domElement)
    return result
  }
}
