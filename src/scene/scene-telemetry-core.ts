/**
 * The telemetry switch and the plain writers, apart from the scene counters of `scene-telemetry.ts`
 * (which read surface materials and the geometry kernel) so 2D overlays shared with the PDF app
 * load no design code (PDF-2 brief, P2-e). Re-exported from `scene-telemetry.ts`.
 */
let enabled: boolean | undefined

/**
 * Whether scene telemetry is asked for: in any WebDriver-controlled browser (Playwright sets
 * `navigator.webdriver` in Chromium and WebKit, so the browser suite switches it on against the
 * dev server and a production build alike), else only with `?scene-telemetry` in the URL. The dev
 * server alone does not switch it on: the telemetry traverses the scene after every frame.
 */
export function sceneTelemetryRequested(
  search: string,
  webdriver: boolean = typeof navigator !== 'undefined' && navigator.webdriver === true,
): boolean {
  return webdriver || new URLSearchParams(search).has('scene-telemetry')
}

/**
 * Whether the scene publishes test telemetry on the canvas (`data-*` snapshots read by the
 * browser suite): `sceneTelemetryRequested`, read once per page load. Off for ordinary users, in
 * development and production builds.
 */
export function sceneTelemetryEnabled(): boolean {
  enabled ??= sceneTelemetryRequested(typeof window !== 'undefined' ? window.location.search : '')
  return enabled
}

/** Writes one JSON telemetry value; the value is only computed when telemetry is enabled. */
export function writeSceneTelemetry(canvas: HTMLElement, key: string, value: () => unknown): void {
  if (sceneTelemetryEnabled()) canvas.dataset[key] = JSON.stringify(value())
}

/** Writes one plain-text telemetry value (labels, counts), computed only when telemetry is enabled. */
export function writeSceneTelemetryText(
  canvas: HTMLElement,
  key: string,
  value: () => string,
): void {
  if (sceneTelemetryEnabled()) canvas.dataset[key] = value()
}

/**
 * One material slot's surface telemetry on a mesh (`data-surface-materials`): the record faces a
 * shared material draws there. A shared material is never written, so these per-item values belong
 * to the mesh; they are kept beside it, not in its `userData`, which React Three Fiber replaces
 * whenever the mesh's JSX passes a new `userData` object. `material` is the material attached at
 * the slot: the entries count only while it is still the one drawn there.
 */
export interface SurfaceTelemetrySlot<Entry = unknown> {
  material: unknown
  entries: readonly Entry[]
}

/** The whole material of a mesh (no slot). */
export const WHOLE_MATERIAL_SLOT = -1

const surfaceSlots = new WeakMap<object, Map<number, SurfaceTelemetrySlot>>()

/** Keeps `telemetry` for `slot` of `mesh` until the returned cleanup runs. */
export function attachSurfaceTelemetry(
  mesh: object,
  slot: number,
  telemetry: SurfaceTelemetrySlot,
): () => void {
  let slots = surfaceSlots.get(mesh)
  if (!slots) surfaceSlots.set(mesh, (slots = new Map()))
  slots.set(slot, telemetry)
  return () => {
    const now = surfaceSlots.get(mesh)
    if (now?.get(slot) !== telemetry) return
    now.delete(slot)
    if (!now.size) surfaceSlots.delete(mesh)
  }
}

/** The surface telemetry kept for `mesh`'s slots (`attachSurfaceTelemetry`), if any. */
export const surfaceTelemetrySlots = (
  mesh: object,
): ReadonlyMap<number, SurfaceTelemetrySlot> | undefined => surfaceSlots.get(mesh)
