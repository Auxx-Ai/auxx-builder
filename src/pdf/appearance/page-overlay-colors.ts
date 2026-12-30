/**
 * The colors of hover, selection, search hits, grips and snap marks by the page's look, not the
 * app's theme: the app can be light over a Dark page and dark over an Original one. Original is the
 * light set, the one drawn for white paper. Dark is the dark set, drawn for a dark ground. Dim's
 * gray paper needs darker blues than either.
 */
import { PDF_SKETCH_LOOK } from '../../config/editor-policy'
import { DARK_SCENE, LIGHT_SCENE } from '../../scene/scene-theme'
import type { PdfEffectiveAppearance } from './appearance'
import { markupDisplayColor } from './markup-contrast'

export interface PageInteractionColors {
  hit: string
  currentHit: string
  hover: string
  selection: string
}

export const PAGE_INTERACTION_COLORS: Record<PdfEffectiveAppearance, PageInteractionColors> =
  Object.freeze({
    original: { hit: '#ffd43b', currentHit: '#ff922b', hover: '#8ab6f2', selection: '#4c8de8' },
    dim: { hit: '#ffd43b', currentHit: '#ff922b', hover: '#3f78d6', selection: '#1f5fd1' },
    dark: { hit: '#ffd43b', currentHit: '#ff922b', hover: '#b3d3ff', selection: '#79b4ff' },
  })

const dimmed = (color: string) => markupDisplayColor(color, 'dim')

/** The light scene with what is drawn on the paper darkened for Dim. */
const DIM_SCENE = Object.freeze({
  ...LIGHT_SCENE,
  snap: dimmed(LIGHT_SCENE.snap),
  snapGlyph: dimmed(LIGHT_SCENE.snapGlyph),
  freePoint: dimmed(LIGHT_SCENE.freePoint),
  pick: dimmed(LIGHT_SCENE.pick),
  moveGhost: dimmed(LIGHT_SCENE.moveGhost),
  measurement: dimmed(LIGHT_SCENE.measurement),
  warning: dimmed(LIGHT_SCENE.warning),
  sketchEdit: dimmed(LIGHT_SCENE.sketchEdit),
  selection: PAGE_INTERACTION_COLORS.dim.selection,
  hover: PAGE_INTERACTION_COLORS.dim.hover,
  selectionHover: dimmed(LIGHT_SCENE.selectionHover),
}) as unknown as typeof LIGHT_SCENE

/** The scene palette of grips, snap marks and the text field's outline over a page in `mode`. */
export function pageSceneTheme(mode: PdfEffectiveAppearance): typeof LIGHT_SCENE {
  if (mode === 'dark') return DARK_SCENE
  return mode === 'dim' ? DIM_SCENE : LIGHT_SCENE
}

/** The colors of what a tool draws on a page, whatever the app's theme. */
export type PageMarkPalette = Pick<
  typeof LIGHT_SCENE,
  | 'snapGlyph'
  | 'sketchEdit'
  | 'selection'
  | 'hover'
  | 'selectionHover'
  | 'warning'
  | 'pick'
  | 'moveGhost'
  | 'snap'
  | 'measurement'
>

/**
 * The colours of what is drawn on the page in their paper (light) values in both themes: snap
 * glyphs, the sketch session's handles, and the transform tools' marks.
 */
const PAPER_MARKS: PageMarkPalette = Object.freeze({
  snapGlyph: LIGHT_SCENE.snapGlyph,
  sketchEdit: PDF_SKETCH_LOOK.line,
  selection: PDF_SKETCH_LOOK.selection,
  hover: PDF_SKETCH_LOOK.hover,
  selectionHover: PDF_SKETCH_LOOK.selectionHover,
  warning: PDF_SKETCH_LOOK.warning,
  pick: LIGHT_SCENE.pick,
  moveGhost: LIGHT_SCENE.moveGhost,
  snap: LIGHT_SCENE.snap,
  measurement: LIGHT_SCENE.measurement,
})

/** Those marks on a Dim or Dark page, whose paper they are not drawn for. */
const toneMarks = (mode: 'dim' | 'dark'): PageMarkPalette => {
  const theme = pageSceneTheme(mode)
  return Object.freeze({
    snapGlyph: theme.snapGlyph,
    sketchEdit: markupDisplayColor(PDF_SKETCH_LOOK.line, mode),
    selection: theme.selection,
    hover: theme.hover,
    selectionHover: theme.selectionHover,
    warning: markupDisplayColor(PDF_SKETCH_LOOK.warning, mode),
    // The builder's fixed pick blue reads under 3:1 on Dark's paper, as the sketch line would.
    pick: markupDisplayColor(LIGHT_SCENE.pick, mode),
    moveGhost: theme.moveGhost,
    snap: theme.snap,
    measurement: theme.measurement,
  }) as PageMarkPalette
}

const MARKS_BY_APPEARANCE: Record<PdfEffectiveAppearance, PageMarkPalette> = Object.freeze({
  original: PAPER_MARKS,
  dim: toneMarks('dim'),
  dark: toneMarks('dark'),
})

/**
 * The tool marks of a page in `mode`, by the page's look and not the app's theme: an Original page
 * takes the light values under a dark app.
 */
export const pageMarkPalette = (mode: PdfEffectiveAppearance): PageMarkPalette =>
  MARKS_BY_APPEARANCE[mode]
