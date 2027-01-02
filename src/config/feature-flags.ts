/** Build-time switches between implemented behaviors; the code of both sides stays in place. */
export const FEATURE_FLAGS = Object.freeze({
  /** Automatic "Clear …" inside spans between the parallel walls of every room (model views). */
  roomClearSpans: false,
  /**
   * The cursor helper dimensions while drawing a wall, gridline or load line and while placing an
   * item (`wallCursorMeasurements`): X / Y from the cursor to the nearest wall face, else to the
   * Project origin axes, and the distance along a hovered wall, each typed into. Off since
   * December 17, 2026 (owner decision); the code stays. `?flags=cursorHelperDimensions` in the
   * browser.
   */
  cursorHelperDimensions: false,
  /**
   * Live shared editing of an estimate in its server room: `startEstimateLive`
   * (`src/estimator/live`) starts a session only while it is on.
   */
  liveEstimate: false,
  /**
   * Live shared editing of a project per sheet: `startProjectLive` (`src/pdf/live/project-live.ts`)
   * starts a session only while it is on.
   */
  liveProject: false,
  /**
   * Live design editing by replay: a cloud design opens a replay session in its room, so everyone
   * in the organization edits it at once, with presence. On since December 30, 2026 (owner
   * decision); `?flags=-liveDesign` turns it off in the browser.
   */
  liveDesign: true,
  /**
   * Live editing of an Auxx PDF document by replay on the same engine: a cloud PDF opens a replay
   * session in its room (`src/pdf/live/use-pdf-live.ts`). Off until its trial; `?flags=livePdf`.
   */
  livePdf: false,
  /**
   * The PDFium prototype (not adopted): the drawing index, region and room detection read each
   * page's linework and text through PDFium (WASM, in the `pdf.pdfium-read` worker; in Node through
   * `openNodePdf`) instead of pdf.js. Rendering, annotations, forms and layers stay on pdf.js.
   * Choose per run with `AUXX_FLAGS=pdfiumReader` (Node) or `?flags=pdfiumReader` (browser).
   */
  pdfiumReader: false,
  /**
   * The page tile HUD (`src/pdf/view/tile-progress-hud.tsx`): a chip in each page view's corner
   * with the wanted page images drawn (a bar and counts), the tile level asked and needed, the
   * drawing pool's work, the pages showing paper only, and a clock of the current wait. For
   * testing how long a zoom takes to sharpen; `?flags=pageTileHud` in the browser.
   */
  pageTileHud: false,
  /**
   * Instanced drawing of placed families (FC4, `src/scene/kinds/object/instanced-family-layer.tsx`):
   * plain instances that share a mesh key draw as one `InstancedMesh` per view. Off draws every
   * instance through its own meshes, as before. Read once per object layer mount.
   *
   * On by default since November 11, 2026 (owner decision): with it on, 12 cabinets in Isometric
   * differ from the off drawing in 22 pixels by one level of one channel (GPU rounding of the
   * instance transform), accepted as the pixel gate (I3) with a one-level tolerance.
   * `?flags=-familyInstancing` turns it off; `tests/browser/family-instancing.spec.ts` compares
   * off against on.
   */
  familyInstancing: true,
  /**
   * Save for older Revit… in the Import Revit file dialog. On for everyone since November 30, 2026
   * (owner decision, ahead of the partner opens of RDD1: outputs are checked without Revit);
   * `?flags=-revitDowngrade` turns it off.
   */
  revitDowngrade: true,
  /**
   * File › Export › Revit (.rvt)… and the agent tool `export_revit_file`. On for everyone as Beta
   * since December 18, 2026 (Autodesk Viewer is the Beta acceptance bar; desktop Revit checks stay
   * open under RX16); `?flags=-revitExport` turns it off in the browser.
   */
  revitExport: true,
  /**
   * File › Export › IFC (.ifc)… and the agent tool `export_ifc_file`. On since December 17, 2026
   * (owner decision), before the online validator, Solibri and Revit checks of `IFX-7`;
   * `?flags=-ifcExport` turns it off in the browser.
   */
  ifcExport: true,
  /**
   * IFC import: a dropped or picked `.ifc` or `.ifczip` becomes native elements and meshes, and
   * File › Import › IFC file…. On since December 31, 2026 (owner decision, gates `IFI-7` and
   * `IFJ-14` accepted); `?flags=-ifcImport` turns it off in the browser.
   */
  ifcImport: true,
  /** File › Export › 3D model… and the agent tool `export_3d_model`. */
  model3dExport: true,
  /**
   * Screen-detail feature tiers: small holes and parts drop by on-screen size in 3D views
   * (`features-10`, `features-25` beside FDS15's simplified level) and by zoom in plans
   * (`PlanScreenDetail`). Off since November 26, 2026: in a production build of a large design's
   * whole-building Isometric view it regressed orbit frames (mean 290 to 487 ms against 67 to 106
   * ms) and memory (5.1 to 5.9 GB heap against 3.3 GB) without reducing triangles. Off: no tier is
   * selected, requested or evaluated, and plans draw exact evaluations (the family's own levels
   * only). SD-R2: on, objects offer FDS15's 100 mm tier only and its own parts draw decimated (far
   * meshes). `?flags=screenDetailTiers` in the browser.
   */
  screenDetailTiers: false,
  /**
   * Share links: Share beside a cloud design's name, File › Share… and Workspace settings › General
   * › Sharing. On since December 30, 2026 (owner decision); `?flags=-shareLinks` turns it off in
   * the browser. The page a link opens and the server's routes do not ask it: turning it off leaves
   * the links there are working.
   */
  shareLinks: true,
})

export type FeatureFlag = keyof typeof FEATURE_FLAGS

/**
 * Runtime overrides of the build-time flags, for tests and browser specs (never saved):
 * - `setFeatureFlag(name, value)` (unit tests; `undefined` clears it);
 * - in the browser, before the app loads: `window.__AUXX_FLAGS__ = { roomClearSpans: true }` (a
 *   Playwright `addInitScript`), or the URL parameter `?flags=roomClearSpans` (comma separated;
 *   `-name` turns a flag off);
 * - in Node (Vitest), the environment variable `AUXX_FLAGS=roomClearSpans` (same syntax);
 * - at build time, the Vite variable `VITE_AUXX_FLAGS=revitExport,-familyInstancing` (same syntax),
 *   e.g. in `.env.development.local` so every `pnpm dev` / `pnpm dev:cloud` has them. It is the
 *   weakest override: `AUXX_FLAGS`, `?flags=` and `__AUXX_FLAGS__` win over it.
 * Read once per name and kept; set flags before a design is drawn (caches keyed by document do
 * not see a later switch).
 */
const overrides = new Map<FeatureFlag, boolean>()
let runtime: Partial<Record<FeatureFlag, boolean>> | null = null

const isFlag = (name: string): name is FeatureFlag => Object.hasOwn(FEATURE_FLAGS, name)

/**
 * `roomClearSpans` → `{ roomClearSpans: true }`; `-roomClearSpans` → `{ roomClearSpans: false }`.
 */
export function parseFlagList(
  text: string | null | undefined,
): Partial<Record<FeatureFlag, boolean>> {
  const flags: Partial<Record<FeatureFlag, boolean>> = {}
  for (const raw of (text ?? '').split(',')) {
    const entry = raw.trim()
    const off = entry.startsWith('-')
    const name = off ? entry.slice(1) : entry
    if (isFlag(name)) flags[name] = !off
  }
  return flags
}

/** `VITE_AUXX_FLAGS` of the build (`.env.development.local` and the like); none outside Vite. */
function buildFlagList(): string | undefined {
  try {
    // Typed loosely: the server build (no Vite client types) compiles this file too.
    const env = (import.meta as { env?: Record<string, unknown> }).env
    const value = env?.VITE_AUXX_FLAGS
    return typeof value === 'string' ? value : undefined
  } catch {
    return undefined
  }
}

function runtimeFlags(): Partial<Record<FeatureFlag, boolean>> {
  if (runtime) return runtime
  const flags: Partial<Record<FeatureFlag, boolean>> = {}
  const scope = globalThis as {
    __AUXX_FLAGS__?: unknown
    location?: { search?: string }
    process?: { env?: Record<string, string | undefined> }
  }
  Object.assign(flags, parseFlagList(buildFlagList()))
  Object.assign(flags, parseFlagList(scope.process?.env?.AUXX_FLAGS))
  try {
    if (typeof scope.location?.search === 'string')
      Object.assign(flags, parseFlagList(new URLSearchParams(scope.location.search).get('flags')))
  } catch {
    // No URL: build-time values.
  }
  const injected = scope.__AUXX_FLAGS__
  if (injected && typeof injected === 'object')
    for (const [name, value] of Object.entries(injected))
      if (isFlag(name) && typeof value === 'boolean') flags[name] = value
  runtime = flags
  return flags
}

/** The flag's value: a test override, else the runtime override, else the build-time value. */
export function featureFlag(name: FeatureFlag): boolean {
  return overrides.get(name) ?? runtimeFlags()[name] ?? FEATURE_FLAGS[name]
}

/**
 * Where the flag's value comes from: `test` (`setFeatureFlag`), `url` (`?flags=`), `window`
 * (`__AUXX_FLAGS__`), `env` (`AUXX_FLAGS` or `VITE_AUXX_FLAGS`), else `build` (for the About
 * dialog's list).
 */
export function featureFlagSource(name: FeatureFlag): 'test' | 'url' | 'window' | 'env' | 'build' {
  if (overrides.has(name)) return 'test'
  if (runtimeFlags()[name] === undefined) return 'build'
  const scope = globalThis as {
    __AUXX_FLAGS__?: unknown
    location?: { search?: string }
    process?: { env?: Record<string, string | undefined> }
  }
  const injected = scope.__AUXX_FLAGS__
  if (injected && typeof injected === 'object' && name in (injected as object)) return 'window'
  try {
    if (
      typeof scope.location?.search === 'string' &&
      name in parseFlagList(new URLSearchParams(scope.location.search).get('flags'))
    )
      return 'url'
  } catch {
    // No URL.
  }
  return 'env'
}

/** Overrides `name` for this session (tests); `undefined` returns it to the runtime/build value. */
export function setFeatureFlag(name: FeatureFlag, value: boolean | undefined): void {
  if (value === undefined) overrides.delete(name)
  else overrides.set(name, value)
}
