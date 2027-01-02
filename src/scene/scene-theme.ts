import type { SketchColorToken } from '../model/sketch'
import type { HideState } from './hide-state'
import { createContext, useContext } from 'react'

/**
 * Theme-invariant scene colours: editing aids, category symbols and illustrative model materials.
 * Both themes carry the same values, so they resolve identically in light, dark and PNG export.
 */
export const SCENE_FIXED_COLORS = {
  /** Default line and floor colours of the scene primitives. */
  defaultLine: '#82938b',
  defaultFloor: '#dedfd9',
  /** Round edit handles: fill of the dot, default ring, wall reference-end ring. */
  handleFill: '#ffffff',
  handle: '#2875cc',
  wallEndHandle: '#087ea4',
  /** Picked points, previews and the placement cursor. */
  pick: '#246ed5',
  freePoint: '#64748b',
  wallGuide: '#548dd2',
  moveGhost: '#6b83a1',
  cadSide: '#79a9e6',
  cadSideActive: '#246ed5',
  /** Align moving one region edge alone (Tab), not the whole region: its hover and result line. */
  cadSegmentOnly: '#e07a10',
  /** Cursor-cycling candidate and first CAD pick highlights. */
  cursorCandidate: '#fff12e',
  firstPick: '#42d7df',
  zoneBoundary: '#7e91a4',
  zoneBoundarySelected: '#2875cc',
  /** Lift status labels: unavailable or unresolved, loading, assembly note. */
  liftProblemLabel: '#ac7540',
  liftLoadingLabel: '#8b713d',
  liftNoteLabel: '#697783',
  /** Technical edges of section prisms. */
  sectionEdge: '#76887b',
  opening: { window: '#a6c3c7', door: '#c5c9c2', selected: '#9bbff1', edge: '#87978d' },
  overheadArea: { fill: '#d7c5a9', edge: '#b58b52' },
  /** The sun's path of a 3D view: amber on either background, by the view's darkness. */
  sunPath: {
    light: { day: '#c77700', ring: '#7d8580', text: '#4b4f4c' },
    dark: { day: '#ffbe3d', ring: '#7f8a96', text: '#d5dae0' },
    sun: '#f5a800',
  },
  /** How dark the sun's shadow falls on an undrawn ground (`ShadowGround`), by the background. */
  groundShadow: { light: 0.28, dark: 0.45 },
  attic: { sheathing: '#c7ab7e', sheathingEdge: '#9c8059' },
  walkingZone: { fill: '#65b5a8', edge: '#438c82' },
  /** Illustrative shaded materials of objects, lift loads and joists (not product finishes). */
  material: {
    object: '#b8b6ac',
    car: '#8a9b9a',
    objectSelected: '#aac6eb',
    carCabin: '#637b80',
    carCabinSelected: '#94b6e6',
    cabinetLine: '#8c8c83',
    wheel: '#424946',
    load: '#acaaa0',
    joist: '#c7ab7e',
  },
} as const

/** Editor presentation only. Product finishes and dimensional data are independent. */
export const LIGHT_SCENE = {
  ...SCENE_FIXED_COLORS,
  /**
   * Unlit surfaces in their material colours, or white (Hidden line, `DisplayPolicy.surfaces`); set
   * by `displayTheme`, never by a theme of its own.
   */
  surfaces: 'material' as 'material' | 'white',
  background: '#f0f3ef',
  sketchBackground: '#f5f6f7',
  /**
   * Sheets, Revit-style: white surround and paper told apart by a thin paper edge only, the
   * background of a placed view's image (paper white, also in the PDF) and an unrendered viewport.
   */
  sheetBackground: '#ffffff',
  sheetPaper: '#ffffff',
  sheetEdge: '#9aa3ab',
  sheetViewport: '#f7f8f9',
  gridMajor: '#7c8c84',
  gridMinor: '#b6c2bb',
  sketchGridMajor: '#d5d9dc',
  sketchGridMinor: '#eceef0',
  floor: '#c5c9ce',
  planFloor: '#eef1ee',
  sketchFloor: '#ffffff',
  wall: '#f4f4f0',
  planWall: '#7d8997',
  wallEdge: '#506176',
  /**
   * Glazing (the mockup's `GLASS_TINT`): glazed curtain panels in Technical 3D views, sections and
   * elevations, a tint over what lies behind.
   */
  glassTint: { color: '#609cc4', opacity: 0.22 },
  /** Edges of walls, floors and objects in Technical 3D views (Isometric, Walk). */
  technicalEdge: '#000000',
  ceiling: '#a4b7c5',
  label: '#465951',
  labelBackground: 'rgba(247,249,247,.92)',
  dimensionBackground: 'rgba(235,248,243,.62)',
  dimension: '#90a396',
  measurement: '#427fc5',
  origin: '#567669',
  /** Gridlines: the dash-dot line, the bubble outline and the name (paper: black). */
  gridline: '#5d6f7f',
  /** Room separation lines in floor and ceiling plans. */
  roomSeparator: '#0284c7',
  /** Area boundary lines in area plans: solid purple, a pen heavier than plan regions. */
  areaBoundary: '#9c27b0',
  selection: '#4c8de8',
  /** Plan region boundaries: screen only, never printed. */
  planRegionBoundary: '#7e4fc0',
  /** Selection outline of a locked item (item lock): a muted slate instead of the selection blue. */
  lockedOutline: '#6c7a8e',
  selectedFill: '#a9c7ee',
  /** Hover outline of the item a click selects (lighter than the selection). */
  hover: '#8ab6f2',
  /**
   * A selected item that is also hovered (sketch session lines and nodes): a darker blue than the
   * selection, so the press target reads among the selected.
   */
  selectionHover: '#2875cc',
  /** Armed edge grab: the item's outline, solid where seen and dashed where hidden. */
  grab: '#1666d0',
  /** Reveal ghosts: dashed outlines of hidden items near the cursor. */
  ghost: '#5f6f82',
  /**
   * Hide/isolate tints of hidden items the view draws anyway: the UI's accent blue (temporary,
   * `--accent-600` = blue-600) and comparison violet (permanent, `--comparison-600` = violet-600).
   */
  hiddenTemporary: '#2563eb',
  hiddenPermanent: '#7c3aed',
  /**
   * The walls meeting the edited walls in Edit joints in plan: their outline, cyan-600, apart from
   * the selection and hide blues, the snap teal, the warning amber and the sketch magenta.
   */
  editContextOutline: '#0891b2',
  snap: '#00866b',
  /**
   * The feature under the pointer in every feature pick: green, apart from the snap teal, the
   * selection blue of picked features and the sketch magenta.
   */
  featureHover: '#22a33a',
  /** Revit-style magenta for sketch lines in edit mode and while drawing. */
  sketchEdit: '#d417c8',
  /** Rebar Tie Sketch Mode pass colors. */
  tieSketchPass1: '#d97706',
  tieSketchPass2: '#0d9488',
  /**
   * The family editor's reference planes in the 3D view, by the axis they face (x red, y green,
   * muted); other planes (construction frames) in grey.
   */
  referencePlaneX: '#c9564b',
  referencePlaneY: '#4a9157',
  referencePlaneOther: '#7d8890',
  /** Snap glyphs (endpoint square, midpoint triangle …) around a snapped point, Revit-style. */
  snapGlyph: '#d417c8',
  warning: '#cb6049',
  warningOutline: '#c58a3c',
  joist: '#655338',
  hemisphereSky: '#ffffff',
  hemisphereGround: '#b8c0bd',
  /** Saved sketch color tokens; 'ink', 'paper', 'item-line' and 'symbol-line' adapt to dark mode. */
  sketchColors: {
    ink: '#1f272e',
    paper: '#ffffff',
    gray: '#7b8794',
    red: '#d0352b',
    orange: '#e07a10',
    green: '#2f8f4e',
    blue: '#2b6cc4',
    purple: '#7e4fc0',
    // The palette roles of a 3D family's drafting styles (`sketch.itemLine`, `sketch.symbolLine`,
    // `material.cabinetLine`), as saved tokens.
    'item-line': '#465360',
    'symbol-line': '#697783',
    'cabinet-line': '#8c8c83',
  } satisfies Record<SketchColorToken, string>,
  sketch: {
    wallFill: '#e5e7e7',
    wallLine: '#30383e',
    /** Technical Fine: the cut pattern of each layer's material (decision 9: color from here). */
    cutPattern: '#69747d',
    itemFill: '#f7f9fa',
    itemLine: '#465360',
    symbolLine: '#697783',
    walkingFill: '#e4f1ed',
    walkingLine: '#6f9c92',
  },
  /** Technical joist and member linework (`ScenePresentation.colors`). */
  technicalLines: {
    surface: '#f3f4ed',
    cut: '#c5cec4',
    outline: '#253e33',
    projected: '#76887b',
    /**
     * Beyond outlines of floor plans: lighter than `projected`, towards the surface colour here and
     * towards the background in the dark theme. Print uses its `projected` value.
     */
    beyond: '#a8b3a9',
    centerline: '#76917f',
  },
}

/** Full theme-aware color palette for scene renderers. */
export type ScenePalette = typeof LIGHT_SCENE

export const DARK_SCENE: ScenePalette = {
  ...SCENE_FIXED_COLORS,
  surfaces: 'material',
  background: '#181d24',
  sketchBackground: '#181d24',
  sheetBackground: '#181d24',
  sheetPaper: '#181d24',
  sheetEdge: '#5b6672',
  sheetViewport: '#222a33',
  gridMajor: '#34414d',
  gridMinor: '#222c36',
  sketchGridMajor: '#475361',
  sketchGridMinor: '#2d3742',
  // `floor`, `wall` and `ceiling` no longer color Shaded material surfaces (TM4: materials keep
  // their colors in dark mode); they remain fallbacks for surfaces without a material.
  floor: '#aeb6bf',
  planFloor: '#28313b',
  sketchFloor: '#222a33',
  wall: '#e0e5e9',
  planWall: '#718295',
  wallEdge: '#b4c5d7',
  glassTint: { color: '#78b4dc', opacity: 0.16 },
  technicalEdge: '#eef2ee',
  ceiling: '#91acc6',
  label: '#e0e8ef',
  labelBackground: 'rgba(28,36,45,.94)',
  dimensionBackground: 'rgba(31,48,47,.9)',
  dimension: '#aec9bc',
  measurement: '#83b8ff',
  origin: '#a9cbbb',
  gridline: '#a9b9c9',
  roomSeparator: '#38bdf8',
  areaBoundary: '#d77ee8',
  selection: '#79b4ff',
  planRegionBoundary: '#b794f4',
  lockedOutline: '#a7b4c6',
  selectedFill: '#719ccc',
  hover: '#b3d3ff',
  selectionHover: '#3f97ff',
  grab: '#8cc4ff',
  ghost: '#b3c1d0',
  // The UI's dark accent (blue-400) is next to this theme's selection and grab blues; blue-500 is
  // the nearest shade that stays apart from them. Violet-400 as `--comparison-600`.
  hiddenTemporary: '#3b82f6',
  hiddenPermanent: '#a78bfa',
  // Cyan-400 on the dark canvas.
  editContextOutline: '#22d3ee',
  snap: '#50d6b0',
  featureHover: '#6be37f',
  sketchEdit: '#ff6bf2',
  tieSketchPass1: '#fbbf24',
  tieSketchPass2: '#2dd4bf',
  referencePlaneX: '#e07a70',
  referencePlaneY: '#6fbf7c',
  referencePlaneOther: '#8a97a3',
  snapGlyph: '#ff6bf2',
  warning: '#ff967b',
  warningOutline: '#ffc272',
  joist: '#cfb58c',
  hemisphereSky: '#e9f1ff',
  hemisphereGround: '#8496a9',
  sketchColors: {
    ink: '#e3e9ef',
    paper: '#181d24',
    gray: '#7b8794',
    red: '#d0352b',
    orange: '#e07a10',
    green: '#2f8f4e',
    blue: '#2b6cc4',
    purple: '#7e4fc0',
    'item-line': '#b5c8db',
    'symbol-line': '#9aafc3',
    'cabinet-line': '#8c8c83',
  },
  sketch: {
    wallFill: '#485767',
    wallLine: '#d0dce8',
    cutPattern: '#a9b9c9',
    itemFill: '#303c49',
    itemLine: '#b5c8db',
    symbolLine: '#9aafc3',
    walkingFill: '#28463f',
    walkingLine: '#83bbaa',
  },
  technicalLines: {
    surface: '#29342f',
    cut: '#63736b',
    outline: '#eef2ee',
    projected: '#a3b2a9',
    beyond: '#6b7674',
    centerline: '#7e9e8e',
  },
}

/**
 * Paper (sheet viewports and PDF rasters), Revit-style: white fills and black linework, no grey
 * surfaces. Product materials keep their colours (Isometric views stay shaded).
 */
export const PRINT_SCENE: typeof LIGHT_SCENE = {
  ...LIGHT_SCENE,
  background: '#ffffff',
  sketchBackground: '#ffffff',
  planFloor: '#ffffff',
  sketchFloor: '#ffffff',
  wallEdge: '#000000',
  dimension: '#000000',
  origin: '#000000',
  gridline: '#000000',
  label: '#000000',
  sketchColors: {
    ...LIGHT_SCENE.sketchColors,
    ink: '#000000',
    'item-line': '#000000',
    'symbol-line': '#000000',
  },
  sketch: {
    ...LIGHT_SCENE.sketch,
    wallFill: '#ffffff',
    wallLine: '#000000',
    cutPattern: '#000000',
    itemFill: '#ffffff',
    itemLine: '#000000',
    symbolLine: '#000000',
  },
  technicalLines: {
    surface: '#ffffff',
    cut: '#ffffff',
    outline: '#000000',
    projected: '#000000',
    beyond: '#000000',
    centerline: '#000000',
  },
}

/** The palette entry of a hide/isolate tint. */
export const tintColor = (
  palette: Pick<typeof LIGHT_SCENE, 'hiddenTemporary' | 'hiddenPermanent'>,
  state: HideState,
): string => (state === 'permanent' ? palette.hiddenPermanent : palette.hiddenTemporary)

/**
 * A stored schedule fill (a header cell's fill, a stripe) as the screen draws it: unchanged in the
 * light theme; in the dark theme it keeps its share of ink against the dark paper, so a fill a
 * quarter dark on white paper (C0C0C0) is a quarter light on the dark paper (towards the dark
 * theme's ink, slightly softened). Print and PDF always use the stored colour. A fill that is not
 * `#rrggbb` is returned as it is.
 */
export function scheduleFillOnScreen(fill: string, dark: boolean): string {
  if (!dark || !/^#[0-9a-fA-F]{6}$/.test(fill)) return fill
  const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))
  const [r, g, b] = rgb(fill)
  // The fill's darkness on white paper: one minus its luminance.
  const ink = 1 - (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
  const paper = rgb(DARK_SCENE.sheetPaper)
  const light = rgb(DARK_SCENE.sketchColors.ink)
  const mix = paper.map((p, i) => Math.round(p + (light[i] - p) * ink * 0.9))
  return `#${mix.map((c) => c.toString(16).padStart(2, '0')).join('')}`
}

export const SceneThemeContext = createContext(LIGHT_SCENE)
export const useSceneTheme = () => useContext(SceneThemeContext)

/** `displayTheme`'s palettes by base palette and surfaces. */
const displayThemes = new WeakMap<
  typeof LIGHT_SCENE,
  Map<'material' | 'white', typeof LIGHT_SCENE>
>()

/**
 * The palette a view's style draws with: Hidden line (VT8) keeps the theme's background and draws
 * white surfaces and fills with black edges (the paper linework); other styles keep the theme.
 *
 * The same object for the same palette and surfaces: it is the scene's theme context value and part
 * of every layer's render context (`sameSceneContext` compares it by identity), so a new copy on
 * each scene render re-rendered every text, glyph and object view of a Hidden line plan.
 */
export function displayTheme(
  palette: typeof LIGHT_SCENE,
  surfaces: 'material' | 'white',
): typeof LIGHT_SCENE {
  if (surfaces === palette.surfaces) return palette
  let bySurfaces = displayThemes.get(palette)
  if (!bySurfaces) displayThemes.set(palette, (bySurfaces = new Map()))
  let themed = bySurfaces.get(surfaces)
  if (!themed) {
    themed =
      surfaces === 'material'
        ? { ...palette, surfaces }
        : {
            ...palette,
            surfaces,
            sketch: { ...palette.sketch, wallFill: '#ffffff', itemFill: '#ffffff' },
            technicalLines: { ...PRINT_SCENE.technicalLines },
          }
    // Shared by every scene drawing this palette: frozen so no reader changes it for the others.
    bySurfaces.set(surfaces, (themed = Object.freeze(themed)))
  }
  return themed
}

export function sceneTheme(dark: boolean, exportMode = false) {
  // Preserve the existing light, print-friendly PNG output independently of editor preference.
  return dark && !exportMode ? DARK_SCENE : LIGHT_SCENE
}
