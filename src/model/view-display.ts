/**
 * Graphic display options: how a view's visual style draws, as Revit's Graphic Display Options do.
 * Saved sparse in the view's (or view template's) `presentation.display`: a missing option is its
 * style's default (GD2), so a view saves only what the user changed. Each group is an object that
 * can take more fields and the sun a tagged union that can take more modes (GD3); unknown keys and
 * modes are rejected. Pure: the scene resolves these into flags in `scene/display-policy.ts`.
 */
import { PARTS_VISIBILITIES, type PartsVisibility } from './parts'
import { isViewSunTime, type ViewSunTime } from './sun'
import type { VisualStyle } from './view-presentation'
import { isOneOf, isPlainObject, keysOf, unsupportedKeys } from './validation'

/**
 * Parts visibility (design step `parts`, Revit's `m_partsVisibility`): whether a view draws the
 * parts of a source with a maker (`parts`), the source (`original`) or both. A view field
 * (`SavedViewBase.partsVisibility`) of plans, sections and the Isometric view, and a template
 * property (`parts`); absent means `original`, which is never saved.
 */
export const PARTS_VIEW_TYPES = ['floor-plan', 'ceiling-plan', 'section', 'isometric'] as const

/** The Parts visibility a view or template draws with (absent: `original`). */
export const partsVisibilityOf = (owner: { partsVisibility?: PartsVisibility }): PartsVisibility =>
  owner.partsVisibility ?? 'original'

/** The errors of a saved Parts visibility: `parts` or `both` (`original` is saved absent). */
export function partsVisibilityErrors(value: unknown, label = 'view'): string[] {
  return isOneOf(PARTS_VISIBILITIES, value) && value !== 'original'
    ? []
    : [`invalid ${label} parts visibility`]
}

/**
 * Where the sun stands: turning with the camera (Revit's "relative to view"), fixed in the world,
 * or where it is for the design's place at the view's day and time (`site`).
 */
export const SUN_MODES = ['view', 'fixed', 'site'] as const
export type SunMode = (typeof SUN_MODES)[number]

export interface ViewDisplayEdges {
  show: boolean
}
/**
 * How strong ambient shadows draw (Off, Low, Medium, High rather than a slider; Revit has a switch
 * only): a level's reach and contrast are the scene's (`AMBIENT_OCCLUSION_LEVELS`).
 */
export const AMBIENT_SHADOWS = ['off', 'low', 'medium', 'high'] as const
export type AmbientShadows = (typeof AMBIENT_SHADOWS)[number]
export type AmbientShadowsLevel = Exclude<AmbientShadows, 'off'>

export interface ViewDisplayShadows {
  cast?: boolean
  ambient?: AmbientShadows
}
/**
 * `mode` absent is the style's. `site` is the day and time of the `site` mode, always present with
 * it and kept while another mode draws.
 */
export interface ViewDisplaySun {
  mode?: SunMode
  site?: ViewSunTime
}
/**
 * Show rebar (design step `view-display-show-rebar`): every rebar set draws over its concrete host
 * in the view, as each set's own View unobscured does. Off in every style, so only `show: true` is
 * saved.
 */
export interface ViewDisplayRebar {
  show: boolean
}

/** A view's graphic display options (GD1); absent, or a missing field, is the style's default. */
export interface ViewDisplay {
  edges?: ViewDisplayEdges
  shadows?: ViewDisplayShadows
  sun?: ViewDisplaySun
  rebar?: ViewDisplayRebar
}
export const VIEW_DISPLAY_KEYS = keysOf<ViewDisplay>()(['edges', 'shadows', 'sun', 'rebar'])
const EDGES_KEYS = keysOf<ViewDisplayEdges>()(['show'])
const REBAR_KEYS = keysOf<ViewDisplayRebar>()(['show'])

/** Whether a view or template with `display` saved shows rebar over its hosts. */
export const displayShowsRebar = (display: ViewDisplay | undefined): boolean =>
  display?.rebar?.show === true
const SHADOWS_KEYS = keysOf<ViewDisplayShadows>()(['cast', 'ambient'])
const SUN_KEYS = keysOf<ViewDisplaySun>()(['mode', 'site'])

/** The options a style draws with when its view sets none (GD2). */
export interface StyleDisplayDefaults {
  edges: boolean
  castShadows: boolean
  ambientShadows: AmbientShadows
  sunMode: 'view' | 'fixed'
}

/** Cast shadows' default: the style's, but on with the sun of a place and time. */
export const defaultCastShadows = (style: VisualStyle, sunMode: SunMode | undefined): boolean =>
  sunMode === 'site' || STYLE_DISPLAY_DEFAULTS[style].castShadows

/**
 * Each style's options (the plan's style defaults table). Hidden line and Colors are unlit: they
 * offer no shadows or sun (GD6) and draw as their sun-less lighting always has (no shadows, the
 * world sun). Shaded lights by a sun relative to the view without shadows; Realistic by the world
 * sun with cast shadows, Medium ambient shadows (ambient occlusion) and edges.
 */
export const STYLE_DISPLAY_DEFAULTS: Readonly<Record<VisualStyle, StyleDisplayDefaults>> =
  Object.freeze({
    HiddenLine: { edges: true, castShadows: false, ambientShadows: 'off', sunMode: 'fixed' },
    Colors: { edges: true, castShadows: false, ambientShadows: 'off', sunMode: 'fixed' },
    Shaded: { edges: true, castShadows: false, ambientShadows: 'off', sunMode: 'view' },
    Realistic: { edges: true, castShadows: true, ambientShadows: 'medium', sunMode: 'fixed' },
  })

/** Whether `style` offers Cast shadows, Ambient shadows and Sun: the lit styles (GD6). */
export const styleOffersLight = (style: VisualStyle): boolean =>
  style === 'Shaded' || style === 'Realistic'

/** Whether `style` always draws edges: Hidden line's white surfaces show nothing without (GD6). */
export const styleFixesEdges = (style: VisualStyle): boolean => style === 'HiddenLine'

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'

/**
 * The errors of a saved `display` under `style` (the plan's "Saved shape"): a non-empty object of
 * known keys; `edges.show` a boolean; `shadows` non-empty, `cast` a boolean and `ambient` a level
 * (`AMBIENT_SHADOWS`); `sun` a mode, a `site` time or both, the mode `site` never without its
 * time; `rebar` only `{ show: true }`. Never `edges.show: false` in Hidden line (GD6) or
 * `shadows.cast: true` with `sun.mode: 'view'` (GD5). `label` names the owner (`view`, `view
 * template`).
 */
export function viewDisplayErrors(value: unknown, style: unknown, label = 'view'): string[] {
  const invalid = `invalid ${label} display`
  if (!isPlainObject(value) || !Object.keys(value).length) return [invalid]
  const errors: string[] = []
  for (const key of unsupportedKeys(value, VIEW_DISPLAY_KEYS))
    errors.push(`Unsupported ${label} display field ${key}`)
  const { edges, shadows, sun, rebar } = value
  if (
    edges !== undefined &&
    (!isPlainObject(edges) || unsupportedKeys(edges, EDGES_KEYS).length || !isBoolean(edges.show))
  )
    errors.push(`invalid ${label} display edges`)
  else if (isPlainObject(edges) && edges.show === false && style === 'HiddenLine')
    errors.push(`${label} display hides edges in Hidden line`)
  if (
    shadows !== undefined &&
    (!isPlainObject(shadows) ||
      !Object.keys(shadows).length ||
      unsupportedKeys(shadows, SHADOWS_KEYS).length ||
      (shadows.cast !== undefined && !isBoolean(shadows.cast)) ||
      (shadows.ambient !== undefined && !isOneOf(AMBIENT_SHADOWS, shadows.ambient)))
  )
    errors.push(`invalid ${label} display shadows`)
  if (
    sun !== undefined &&
    (!isPlainObject(sun) ||
      !Object.keys(sun).length ||
      unsupportedKeys(sun, SUN_KEYS).length ||
      (sun.mode !== undefined && !isOneOf(SUN_MODES, sun.mode)) ||
      (sun.site !== undefined && !isViewSunTime(sun.site)) ||
      (sun.mode === 'site' && sun.site === undefined))
  )
    errors.push(`invalid ${label} display sun`)
  else if (isPlainObject(sun) && sun.mode === 'view' && isPlainObject(shadows) && shadows.cast)
    errors.push(`${label} display casts shadows with the sun relative to the view`)
  if (
    rebar !== undefined &&
    (!isPlainObject(rebar) || unsupportedKeys(rebar, REBAR_KEYS).length || rebar.show !== true)
  )
    errors.push(`invalid ${label} display rebar`)
  return errors
}

/** A deep copy of `display`, or undefined. */
export const copyViewDisplay = (display: ViewDisplay | undefined): ViewDisplay | undefined =>
  display ? structuredClone(display) : undefined

/** A copy of a view's or template's `presentation`, its `display` deep (no shared option group). */
export function copyViewPresentation<P extends { display?: ViewDisplay }>(presentation: P): P {
  const display = copyViewDisplay(presentation.display)
  return { ...presentation, ...(display ? { display } : {}) }
}

/**
 * `display` as a command saves it under `style` (a new object; undefined when nothing is left):
 * Cast shadows on sets the sun fixed (GD5: cast wins, so a command turning the sun to the view
 * turns Cast shadows off itself); each option equal to the style's default is dropped (GD2), and
 * Hidden line's Show edges, which cannot change; empty groups and an empty `display` are dropped.
 * An unlit style keeps its shadow and sun options as saved: it offers none (GD6), so they are not
 * its defaults, and they draw again when the view returns to a lit style. The sun's `site` time is
 * kept with every mode, and Cast shadows' default with the `site` mode is on.
 */
export function normalizeViewDisplay(
  style: VisualStyle,
  display: ViewDisplay | undefined,
): ViewDisplay | undefined {
  if (!display) return undefined
  const defaults = STYLE_DISPLAY_DEFAULTS[style]
  const lit = styleOffersLight(style)
  const result: ViewDisplay = {}
  const show = display.edges?.show
  if (show !== undefined && !styleFixesEdges(style) && show !== defaults.edges)
    result.edges = { show }
  const { cast, ambient } = display.shadows ?? {}
  const { mode, site } = display.sun ?? {}
  const sunMode: SunMode | undefined = cast === true && mode !== 'site' ? 'fixed' : mode
  const shadows: ViewDisplayShadows = {}
  if (cast !== undefined && (!lit || cast !== defaultCastShadows(style, mode))) shadows.cast = cast
  if (ambient !== undefined && (!lit || ambient !== defaults.ambientShadows))
    shadows.ambient = ambient
  if (Object.keys(shadows).length) result.shadows = shadows
  const sun: ViewDisplaySun = {}
  if (sunMode !== undefined && (!lit || sunMode !== defaults.sunMode)) sun.mode = sunMode
  if (site) sun.site = { ...site }
  if (Object.keys(sun).length) result.sun = sun
  // Show rebar is off in every style: only on is saved.
  if (display.rebar?.show === true) result.rebar = { show: true }
  return Object.keys(result).length ? result : undefined
}

/**
 * `presentation` with its `display` as a command saves it under its style (`normalizeViewDisplay`):
 * a new object, `display` left out when nothing is left. Commands saving a presentation (a style
 * change included) pass it through here, so a style change never saves an option its new style
 * refuses (Hidden line without edges) or one equal to its new defaults.
 */
export function normalizeViewPresentation<P extends { style: VisualStyle; display?: ViewDisplay }>(
  presentation: P,
): P {
  const { display: _display, ...rest } = presentation
  const display = normalizeViewDisplay(presentation.style, presentation.display)
  return { ...rest, ...(display ? { display } : {}) } as P
}

/**
 * `display` as the model layers resolve it: without the sun and the shadows it casts. Undefined when
 * nothing is left, as in a view whose sun was never touched, so the first Sun changes nothing else.
 */
export function withoutSunlight(display: ViewDisplay | undefined): ViewDisplay | undefined {
  if (!display?.sun && !display?.shadows) return display
  const { sun: _sun, shadows, ...rest } = display
  const kept = shadows?.ambient ? { ...rest, shadows: { ambient: shadows.ambient } } : rest
  return Object.keys(kept).length ? kept : undefined
}
