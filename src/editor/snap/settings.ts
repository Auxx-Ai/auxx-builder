/**
 * User snap settings: one switchable model for every drawing and editing operation. Settings are a
 * per-user preference (never saved in a design); this module only defines, resolves, parses and
 * validates them. Storage, UI and modifier keys belong to the app lane.
 *
 * Per-tool defaults reproduce the behavior that existed before settings: walls and section lines
 * 45° hard (sections were orthogonal hard until SJ2), sketch tools 45° plus parallel/perpendicular
 * to the previous segment (attract). Move, Copy and Array attract at 45° from their start point
 * (since October 2026; no angle snap before). Rotate snaps 15° steps from its reference ray. Walls
 * and section lines are free-angle, so their 45° is a default the user's angle replaces; no tool
 * keeps a model rule today.
 */

export const SNAP_ANGLE_MODES = ['off', 'orthogonal', 'increment'] as const
export type SnapAngleMode = (typeof SNAP_ANGLE_MODES)[number]
/** Where angle increments are measured from; picked-reference falls back to absolute without one. */
export const SNAP_ANGLE_BASES = ['absolute', 'previous-segment', 'picked-reference'] as const
export type SnapAngleBase = (typeof SNAP_ANGLE_BASES)[number]
/** Hard constrains the direction; attract pulls it only within the snap radius. */
export const SNAP_ANGLE_STRENGTHS = ['hard', 'attract'] as const
export type SnapAngleStrength = (typeof SNAP_ANGLE_STRENGTHS)[number]

/**
 * Candidate families. `parallel`/`perpendicular` cover construction lines through segment ends, the
 * parallel helper guide and, for attracted angles, the previous-segment directions. `alignment` is
 * horizontal/vertical tracking through points, `equal-length` the equal-span points. `center`
 * covers the opening host-center offset and object center alignment, `face-contact` object-to-wall
 * contact in placement. Pick candidates (`./candidates`, Move and Rotate) produce `endpoint`,
 * `center` (object/lift centers), `intersection`, `midpoint` and `nearest`, Rotate's edge rays
 * `parallel`; `extension` the Extension snap past an acquired straight or arc end (snap tracking).
 * Curved sketch segments (sketch curves) add `quadrant` (the 0°/90°/180°/270° points of an arc or
 * the apex of a half-ellipse) and `tangent` (the tangent points of an arc from the fixed start of a
 * drawing step); their centers are `center`. Scalar snaps use `endpoint` and `parallel` for
 * edge-resize travel targets.
 */
export const SNAP_KINDS = [
  'endpoint',
  'midpoint',
  'intersection',
  'nearest',
  'perpendicular',
  'extension',
  'parallel',
  'center',
  'face-contact',
  'alignment',
  'equal-length',
  'quadrant',
  'tangent',
] as const
export type SnapKind = (typeof SNAP_KINDS)[number]
export type SnapKinds = Readonly<Record<SnapKind, boolean>>

/**
 * Point snaps that draw a glyph around the snapped point (Revit/AutoCAD style): endpoint square,
 * midpoint triangle, intersection cross, center circle, nearest hourglass, perpendicular ⊥,
 * quadrant diamond, tangent circle with a tangent line.
 * Construction snaps (parallel, alignment, equal length, angle) show their guide lines instead.
 */
export const SNAP_GLYPHS = [
  'endpoint',
  'midpoint',
  'intersection',
  'center',
  'nearest',
  'perpendicular',
  'quadrant',
  'tangent',
] as const satisfies readonly SnapKind[]
export type SnapGlyph = (typeof SNAP_GLYPHS)[number]

/** Increments offered by the interface; any value in the limits is accepted. */
export const SNAP_ANGLE_INCREMENTS_DEG = [90, 45, 30, 22.5, 15, 5] as const
export const SNAP_SETTING_LIMITS = Object.freeze({
  minIncrementDeg: 0.5,
  maxIncrementDeg: 180,
  minGridSpacingMm: 1,
  minLengthStepMm: 0.1,
})

/**
 * Screen distances of the view-scoped ranking, CSS pixels, turned into millimeters with
 * `SnapViewScope.mmPerPx`; read only when the targets carry a `view`, except `coincidePx` (half the
 * snap radius without a view).
 */
export const SNAP_VIEW_RANKING = Object.freeze({
  /** Automatic tracking reads only sources this near the cursor (S1). */
  trackingReachPx: 250,
  /** A construction candidate this near an offered point or nearest point yields to it (S2). */
  coincidePx: 4,
  /** A segment shorter than this on screen offers only its nearest point (S5). */
  shortEdgePx: 20,
  /** A segment shorter than this on screen offers nothing (S5). */
  tinyEdgePx: 6,
  /** The weight tie-break band when the targets set no `weightBandMm` (S5). */
  weightBandPx: 1,
})

export interface SnapAngleSettings {
  mode: SnapAngleMode
  /** Used when `mode` is 'increment'; orthogonal is 90°. */
  incrementDeg: number
  base: SnapAngleBase
  strength: SnapAngleStrength
}

export interface SnapSettings {
  /** Master switch: off disables every snap, including the angle. */
  master: boolean
  /** The user's angle choice, or null to use each tool's default. */
  angle: SnapAngleSettings | null
  kinds: SnapKinds
  grid: { enabled: boolean; spacingMm: number }
  length: { enabled: boolean; stepMm: number }
  /**
   * Wall drawing also snaps to wall faces and face corners (sketch tools always see faces through
   * their view targets). Absent means off: turning it on changes where wall drawing snaps today.
   */
  wallFaces?: boolean
}

/** Pointer samples and requests may carry the user's settings; absent means tool defaults. */
export interface SnapSettingsCarrier {
  snap?: SnapSettings
}

/** Settings as a tool consumes them, with the angle resolved for that tool. */
export interface ResolvedSnapSettings extends Omit<SnapSettings, 'angle'> {
  angle: SnapAngleSettings
}

export const SNAP_TOOLS = [
  'wall',
  'section',
  'sketch',
  'move',
  'rotate',
  'column',
  'copy',
  'array',
  'offset',
  'mirror',
  // TU-SNAP-5: Place object (object, 3D object, vehicle), Place lift, dragging a selection.
  'object',
  'lift',
  'drag',
] as const
export type SnapTool = (typeof SNAP_TOOLS)[number]

export interface SnapToolDefaults {
  angle: SnapAngleSettings
  /**
   * The angle is a model rule for this tool, not a preference: the user's angle choice applies only
   * where it narrows the rule (`narrowsAngle`), and turning snapping off must not lift it (callers
   * keep enforcing the rule). No tool today: walls and section lines are free-angle (SJ2).
   */
  fixedAngle: boolean
  /**
   * The tool's point source offers horizontal/vertical tracking through points (`SnapKind`
   * `alignment`) today. `true` means offered: the user's `kinds.alignment` switch still turns it
   * off. Read by wall and beam drawing since TU-SNAP-2 (`wall`, and `section` for the orthogonal
   * mode of `inferWallPoint`), by column placement (TU-SNAP-3) and by the model Move, Copy, Array,
   * Rotate and Offset point (TU-SNAP-1, `pickPoints`; only together with `guides` there).
   * For `object`, `lift` and `drag` (TU-SNAP-5) it is the alignment of an item with other items
   * through the engine (`ITEM_TRACK_THROUGH`); off there is the bounds alignment before TU-SNAP-5.
   */
  tracking: boolean
  /**
   * The tool's point source returns construction guides (parallel, perpendicular, endpoint, equal
   * span, alignment, attracted directions) and the tool draws them today. Read by column placement
   * (TU-SNAP-3) and the model Move tools (TU-SNAP-1: construction lines through edge ends and the
   * attracted direction, drawn by `movePointGuides`).
   */
  guides: boolean
  /**
   * Acquired tracking points (snap tracking): resting on a snap point acquires it, and tracking
   * lines run through it. `true` wherever `tracking` is today; the user's `kinds.alignment` switch
   * (and the master switch) turns it off as well (`acquiringOn`).
   */
  acquire: boolean
}

const angle = (
  mode: SnapAngleMode,
  incrementDeg: number,
  strength: SnapAngleStrength,
  base: SnapAngleBase = 'absolute',
): SnapAngleSettings => Object.freeze({ mode, incrementDeg, base, strength })

/**
 * Entries are keyed by `SnapTool`, not by tool id: beam drawing uses `wall`
 * (`wallDrawingSettings('octilinear')`). Copy, Array and Offset's second point resolve their angle
 * and the user's modifiers through `move`; since TU-SNAP-1 they have their own `copy`, `array` and
 * `offset` entries for `tracking` and `guides` only (their `angle` equals `move`'s and is not read).
 * Mirror's drawn axis has its `mirror` entry the same way (TU-HOST-6).
 *
 * `tracking` and `guides` at today's values, read from each point path:
 * - `wall`: `inferWallPoint` (`src/editor/wall-draft.ts`) and `inferBeamPoint`
 *   (`src/editor/beam-draft.ts`) run `inferSnapPoint` and return its guides (filtered to parallel,
 *   perpendicular, endpoint, equal span and alignment), which the shared line draft draws
 *   (`src/app/use-line-draft.ts` `setGuides(inference.guides)`). Since TU-SNAP-2 `tracking: true`:
 *   every point target (junctions, wall ends and face corners, column centres and corners, beam
 *   ends) passes `align` (`trackedSnapTargets`); the endpoint drags pass `tracking: false`.
 * - `section`: the Section tool (`src/app/tools/section-creation.ts`) calls `inferWallPoint` in the
 *   walls' `'octilinear'` mode with this entry's tracking and keeps `.point` only: no guides drawn,
 *   junction targets, no tracking.
 * - `sketch`: `inferSketchPoint` (`src/editor/sketch/sketch-inference.ts`) runs `inferSnapPoint`
 *   over chain vertices and view targets flagged `align: true` (`snap/targets.ts`
 *   `chainSnapTargets`, `sketch-view-targets.ts`) and draws the guides: tracking offered (subject
 *   to `kinds.alignment`), guides drawn.
 * - `move`, `copy`, `array`, `rotate`, `offset`, `mirror`: the model tools pick through
 *   `pickMovePointOn` (`src/scene/interaction/move-picker.ts`), the one point picker
 *   (`point-picker.ts`): one engine run with every point kind on over the provider targets
 *   (`moveReferenceTargets`), Tab over its ranked alternatives, and in the same run H/V tracking
 *   through ends and centres (`tracking`), construction lines through edge ends meeting the
 *   attracted ray and the direction guide (`guides`); in the Isometric view the help lines run in
 *   the model plane at the pick's height where no point is under the cursor. TU-SNAP-1 turned both
 *   on (were false: points only). The session modify tools resolve the `move`/`rotate` settings but
 *   run `inferSnapPoint` over the session's aligned targets (`modify-tools/tools.ts` `pointAt`) and
 *   show guides regardless; these entries describe the model tools (wave 6 unifies).
 */
export const SNAP_TOOL_DEFAULTS: Readonly<Record<SnapTool, SnapToolDefaults>> = Object.freeze({
  wall: Object.freeze({
    angle: angle('increment', 45, 'attract'),
    fixedAngle: false,
    // TU-SNAP-2: wall and beam drawing track through their point targets.
    tracking: true,
    guides: true,
    acquire: true,
  }),
  // Angled sections: the user's angle, as walls.
  section: Object.freeze({
    angle: angle('increment', 45, 'attract'),
    fixedAngle: false,
    tracking: false,
    guides: false,
    acquire: false,
  }),
  sketch: Object.freeze({
    angle: angle('increment', 45, 'attract'),
    fixedAngle: false,
    tracking: true,
    guides: true,
    acquire: true,
  }),
  // TU-SNAP-1: Move's point tracks and draws its help lines (were off/off).
  move: Object.freeze({
    angle: angle('increment', 45, 'attract'),
    fixedAngle: false,
    tracking: true,
    guides: true,
    acquire: true,
  }),
  // Rotate's angle snaps relative to the picked reference ray. TU-SNAP-1: origin and reference
  // picks track (were off/off); the angle phase keeps Rotate's own snap.
  rotate: Object.freeze({
    angle: angle('increment', 15, 'attract', 'picked-reference'),
    fixedAngle: false,
    tracking: true,
    guides: true,
    acquire: true,
  }),
  // Place column (TU-SNAP-3): `placePending` → `snapItemCenter` with `columnInference`. Tracking
  // through the level's column centres and beam ends, drawn as engine guides; the angle is unused
  // (a placed point has no start). Off/off is the behaviour before TU-SNAP-3.
  column: Object.freeze({
    angle: angle('off', 45, 'attract'),
    fixedAngle: false,
    tracking: true,
    guides: true,
    acquire: true,
  }),
  // TU-SNAP-1: Copy, Array and Offset's second point, switchable apart from Move. The angle is
  // `move`'s and is not read (they resolve through `move`).
  copy: Object.freeze({
    angle: angle('increment', 45, 'attract'),
    fixedAngle: false,
    tracking: true,
    guides: true,
    acquire: true,
  }),
  array: Object.freeze({
    angle: angle('increment', 45, 'attract'),
    fixedAngle: false,
    tracking: true,
    guides: true,
    acquire: true,
  }),
  offset: Object.freeze({
    angle: angle('increment', 45, 'attract'),
    fixedAngle: false,
    tracking: true,
    guides: true,
    acquire: true,
  }), // TU-HOST-6 (owner decision 17): the two points of Mirror's drawn axis (DM) track and draw their
  // help lines, switchable apart from Move. The picked axis (MM) reads no entry. The angle is
  // `move`'s and is not read (the second point resolves through `move`).
  mirror: Object.freeze({
    angle: angle('increment', 45, 'attract'),
    fixedAngle: false,
    tracking: true,
    guides: true,
    acquire: true,
  }),
  // TU-SNAP-5: the point of Place object (object, 3D object, vehicle), of Place lift and of a
  // dragged selection (`snapItemCenter`); Duplicate reads the placement entry of its item's kind.
  // On: the alignment with other items runs through the engine over tracking-only points
  // (`ITEM_TRACK_THROUGH`) and its lines are engine guides. Off/off is the behaviour before
  // TU-SNAP-5 (bounds alignment with full-span guides), kept as the off state. The angle is
  // unused (a placed or dragged centre has no start). `acquire` stays off: only a column's
  // placement point is observed for the dwell (`ItemSnap.columnPoint`), and an item's snapped
  // point is its centre, not the corner under the cursor, so there is no point to rest on.
  object: Object.freeze({
    angle: angle('off', 45, 'attract'),
    fixedAngle: false,
    tracking: true,
    guides: true,
    acquire: false,
  }),
  lift: Object.freeze({
    angle: angle('off', 45, 'attract'),
    fixedAngle: false,
    tracking: true,
    guides: true,
    acquire: false,
  }),
  // A dragged column reads the `column` row of `ITEM_TRACK_THROUGH` and tracks through column
  // centres and beam ends as Place column does; this entry switches it.
  drag: Object.freeze({
    angle: angle('off', 45, 'attract'),
    fixedAngle: false,
    tracking: true,
    guides: true,
    acquire: false,
  }),
})

/**
 * The groups of tracking-only points (`SnapPointTarget.alignOnly`) an item's point may track
 * through (TU-SNAP-5): `items` the corners and centres of the level's other objects, lifts and
 * columns (corners through corners, centres through centres; a lift by its full assembly box),
 * `wallCorners` the corners of wall faces (tracked by the item's corners), `wallEnds` the ends of
 * wall location lines (tracked by the item's centre).
 */
export const ITEM_TRACK_GROUPS = ['items', 'wallCorners', 'wallEnds'] as const
export type ItemTrackGroup = (typeof ITEM_TRACK_GROUPS)[number]
/** The entries whose point is an item's centre (`snapItemCenter`). */
export type ItemTrackTool = Extract<SnapTool, 'column' | 'object' | 'lift' | 'drag'>

/**
 * Which groups each item entry offers while its `tracking` is on (the entry's `tracking: false`
 * offers none, whatever its row says); removing a word switches that group off for that entry.
 * Owner decision (TU-SNAP-5, question 1): the corners of placed and dragged items track through
 * other items and wall face corners; a column's centre tracks through wall ends. The column's own
 * tracking through column centres and beam ends (TU-SNAP-3, attracting targets) is not a group
 * here and stays as it is.
 */
export const ITEM_TRACK_THROUGH: Readonly<Record<ItemTrackTool, readonly ItemTrackGroup[]>> =
  Object.freeze({
    column: Object.freeze(['items', 'wallEnds'] as const),
    object: Object.freeze(['items', 'wallCorners'] as const),
    lift: Object.freeze(['items', 'wallCorners'] as const),
    drag: Object.freeze(['items', 'wallCorners'] as const),
  })

export const DEFAULT_SNAP_KINDS: SnapKinds = Object.freeze(
  Object.fromEntries(SNAP_KINDS.map((kind) => [kind, true])) as Record<SnapKind, boolean>,
)

export const DEFAULT_SNAP_SETTINGS: SnapSettings = Object.freeze({
  master: true,
  angle: null,
  kinds: DEFAULT_SNAP_KINDS,
  grid: Object.freeze({ enabled: false, spacingMm: 100 }),
  length: Object.freeze({ enabled: false, stepMm: 10 }),
})

/**
 * The settings a tool runs with: its default angle unless the user chose one. Where the angle is a
 * model rule (a `fixedAngle` entry), a user angle applies only if every ray it allows is also allowed by
 * the rule (hard strength, absolute base, increment a multiple of the rule's). Walls and section
 * lines take the user's angle as it is (off, orthogonal, 15°, attract …).
 */
export function resolveSnapSettings(
  tool: SnapTool,
  settings: SnapSettings = DEFAULT_SNAP_SETTINGS,
): ResolvedSnapSettings {
  const defaults = SNAP_TOOL_DEFAULTS[tool]
  const user = settings.angle
  const angle = !user
    ? defaults.angle
    : !defaults.fixedAngle || narrowsAngle(user, defaults.angle)
      ? user
      : defaults.angle
  return { ...settings, angle }
}

/**
 * The angle the two-point tools (Move, Copy, Array) apply to their destination for a gesture's
 * settings, and the tool-less Temporary Reference Point to its pick from REF. An attracted angle is
 * a snap, so it is off while snapping is off or suspended; a hard angle is a constraint and stays.
 */
export function moveAngleSnap(settings: SnapSettings): SnapAngleSettings {
  const resolved = resolveSnapSettings('move', settings)
  return !resolved.master && resolved.angle.strength === 'attract'
    ? { ...resolved.angle, mode: 'off' }
    : resolved.angle
}

/**
 * Whether `tool` acquires tracking points with these settings: its `acquire` default, the master
 * switch and the user's "Alignment tracking" (`kinds.alignment`); no separate switch.
 */
export const acquiringOn = (
  tool: SnapTool,
  settings: Pick<SnapSettings, 'master' | 'kinds'> | null | undefined = DEFAULT_SNAP_SETTINGS,
): boolean =>
  SNAP_TOOL_DEFAULTS[tool].acquire &&
  (settings ?? DEFAULT_SNAP_SETTINGS).master &&
  (settings ?? DEFAULT_SNAP_SETTINGS).kinds.alignment

/** Resolved settings for a carrier's user settings, or undefined (tool defaults) when it has none. */
export const carriedSnapSettings = (
  tool: SnapTool,
  carrier: SnapSettingsCarrier | null | undefined,
): ResolvedSnapSettings | undefined =>
  carrier?.snap ? resolveSnapSettings(tool, carrier.snap) : undefined

/**
 * Whether every ray `angle` allows is a ray `rule` allows (both hard, from the absolute axis). Used
 * for `fixedAngle` entries, and by the app's wall status note, which predates free-angle walls.
 */
export function narrowsAngle(angle: SnapAngleSettings, rule: SnapAngleSettings): boolean {
  const increment = angleIncrementDeg(angle),
    ruleIncrement = angleIncrementDeg(rule)
  if (increment === null || ruleIncrement === null) return false
  if (angle.strength !== 'hard' || angle.base !== 'absolute' || rule.base !== 'absolute')
    return false
  const ratio = increment / ruleIncrement
  return Math.abs(ratio - Math.round(ratio)) < 1e-9 && Math.round(ratio) >= 1
}

/** Effective increment in degrees, or null when the angle mode is off. */
export function angleIncrementDeg(settings: SnapAngleSettings): number | null {
  if (settings.mode === 'off') return null
  return settings.mode === 'orthogonal' ? 90 : settings.incrementDeg
}

export const SNAP_SETTINGS_VERSION = 1

/** Serialize settings for any string store. Only `readSnapSettings` output should be passed. */
export function writeSnapSettings(settings: SnapSettings): string {
  const clean = readSnapSettings(settings)
  return JSON.stringify({ version: SNAP_SETTINGS_VERSION, ...clean })
}

/**
 * Parse stored settings (a JSON string or an already parsed value). Invalid fields fall back to
 * their defaults one by one; unreadable input, or a different version, yields the defaults.
 */
export function readSnapSettings(stored: unknown): SnapSettings {
  let value = stored
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return DEFAULT_SNAP_SETTINGS
    }
  }
  if (!isObject(value)) return DEFAULT_SNAP_SETTINGS
  if ('version' in value && value.version !== SNAP_SETTINGS_VERSION) return DEFAULT_SNAP_SETTINGS
  const defaults = DEFAULT_SNAP_SETTINGS
  const kinds = isObject(value.kinds) ? value.kinds : {}
  const grid = isObject(value.grid) ? value.grid : {}
  const length = isObject(value.length) ? value.length : {}
  return {
    master: typeof value.master === 'boolean' ? value.master : defaults.master,
    angle: readAngle(value.angle),
    kinds: Object.fromEntries(
      SNAP_KINDS.map((kind) => [
        kind,
        typeof kinds[kind] === 'boolean' ? kinds[kind] : defaults.kinds[kind],
      ]),
    ) as Record<SnapKind, boolean>,
    grid: {
      enabled: typeof grid.enabled === 'boolean' ? grid.enabled : defaults.grid.enabled,
      spacingMm: atLeast(grid.spacingMm, SNAP_SETTING_LIMITS.minGridSpacingMm)
        ? grid.spacingMm
        : defaults.grid.spacingMm,
    },
    length: {
      enabled: typeof length.enabled === 'boolean' ? length.enabled : defaults.length.enabled,
      stepMm: atLeast(length.stepMm, SNAP_SETTING_LIMITS.minLengthStepMm)
        ? length.stepMm
        : defaults.length.stepMm,
    },
    // Optional and off when absent, so settings written before it existed read back unchanged.
    ...(typeof value.wallFaces === 'boolean' ? { wallFaces: value.wallFaces } : {}),
  }
}

/** A user angle is all or nothing: any invalid field means "use the tool default". */
function readAngle(value: unknown): SnapAngleSettings | null {
  if (!isObject(value)) return null
  const { mode, incrementDeg, base, strength } = value
  if (
    !includes(SNAP_ANGLE_MODES, mode) ||
    !includes(SNAP_ANGLE_BASES, base) ||
    !includes(SNAP_ANGLE_STRENGTHS, strength) ||
    !atLeast(incrementDeg, SNAP_SETTING_LIMITS.minIncrementDeg) ||
    incrementDeg > SNAP_SETTING_LIMITS.maxIncrementDeg
  )
    return null
  return { mode, incrementDeg, base, strength }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const atLeast = (value: unknown, minimum: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= minimum
const includes = <T extends string>(values: readonly T[], value: unknown): value is T =>
  values.includes(value as T)
