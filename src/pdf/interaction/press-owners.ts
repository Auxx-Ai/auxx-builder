/**
 * Press owners on the pick registry's `model` layer. The registry keeps one provider per layer and
 * canvas, so the markup drag and the scale region grips, which both claim presses on that layer,
 * register here instead: one provider per canvas asks every owner in turn.
 */
import { registerPickProvider } from '../../scene/interaction/pick-registry'

export type PdfPressOwner = (event: MouseEvent) => boolean

const owners = new WeakMap<HTMLCanvasElement, { list: PdfPressOwner[]; unregister: () => void }>()

/** Adds `owns` to the canvas's `model` press owners; the returned function removes it. */
export function registerPdfPressOwner(canvas: HTMLCanvasElement, owns: PdfPressOwner): () => void {
  let entry = owners.get(canvas)
  if (!entry) {
    const list: PdfPressOwner[] = []
    const unregister = registerPickProvider(canvas, 'model', {
      candidates: () => [],
      owns: (event) => list.some((owner) => owner(event)),
    })
    entry = { list, unregister }
    owners.set(canvas, entry)
  }
  const current = entry
  current.list.push(owns)
  return () => {
    const index = current.list.indexOf(owns)
    if (index >= 0) current.list.splice(index, 1)
    if (current.list.length === 0) {
      current.unregister()
      if (owners.get(canvas) === current) owners.delete(canvas)
    }
  }
}

/** What a pointer move means to `createOwnedPress`. */
export type OwnedPressMove =
  /** No press of another layer on this pointer: hover as ever. */
  | 'free'
  /** The press goes on: no hover work. */
  | 'held'
  /** The press first travelled past `travelPx`: what is hovered is out of date, once. */
  | 'travelled'

/**
 * The press another layer owns (a markup or grip drag, a guide line, a note popup), as the page
 * interactions see it: nothing hovers through it, and a pointer whose release the canvas never saw
 * (no capture before a drag starts) is free again at its next move without the button.
 */
export function createOwnedPress(travelPx: number) {
  let pressed: { pointer: number; from: { x: number; y: number } | null } | null = null
  return {
    get held() {
      return pressed !== null
    },
    press(pointer: number, at: { x: number; y: number }) {
      pressed = { pointer, from: at }
    },
    move(pointer: number, at: { x: number; y: number }, buttons: number): OwnedPressMove {
      if (pointer !== pressed?.pointer) return 'free'
      if (!(buttons & 1)) {
        pressed = null
        return 'free'
      }
      const { from } = pressed
      if (!from || Math.hypot(at.x - from.x, at.y - from.y) <= travelPx) return 'held'
      pressed = { pointer, from: null }
      return 'travelled'
    },
    /** The pointer's release or cancel; true when it ended an owned press. */
    release(pointer: number): boolean {
      if (pointer !== pressed?.pointer) return false
      pressed = null
      return true
    },
  }
}
