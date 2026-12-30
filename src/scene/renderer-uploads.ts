/**
 * Makes every draw look at every geometry it draws. three.js uploads a geometry's attributes once
 * per frame number (`WebGLObjects.update`), but raises that number only after it has gathered the
 * scene: the gathering of a draw still has the number of the shadow pass of the draw before, and
 * passes over every geometry that cast a shadow there. Where a geometry's attributes were replaced
 * in between (a merged buffer that grew, `JoinedSurfaceBuffer`) and the shadow map is not due
 * again, nothing uploads the new ones; the draw then records a vertex array without them, and the
 * geometry stays invisible in that material for good.
 *
 * Raising the number before each draw as well gives the gathering a number of its own. An
 * attribute that did not change costs one version check, as it does in a view without shadows.
 */
import type { WebGLRenderer } from 'three'

const followed = new WeakSet<object>()

/** Gives each `renderer.render` a frame number no pass before it has used. Once per renderer. */
export function uploadBeforeEveryDraw(renderer: Pick<WebGLRenderer, 'render' | 'info'>): void {
  if (followed.has(renderer)) return
  followed.add(renderer)
  const { render } = renderer
  renderer.render = function (this: unknown, ...args) {
    renderer.info.render.frame += 1
    render.apply(this, args)
  }
}
