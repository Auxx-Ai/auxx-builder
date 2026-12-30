/**
 * The gallery's hand-drawn pictures: small SVGs in theme colors, looked up by key. This is the
 * first source of tile pictures; a place may instead pass any node it draws from data (a joint
 * section from the resolver, a layer strip) into `GalleryOption.picture`, in a
 * `GalleryPictureFrame` so it has the same size.
 *
 * CONTRACT: `galleryPicture`, `GalleryPictureFrame`, `GALLERY_PICTURE_SIZE` and the keys below are
 * the delivery's contract; `GP-P` draws the pictures. Keys:
 *
 * - `wall-joint/<name>`: the starter joint types by catalog id without the `wall-joint-` prefix
 *   (`flush`, `platform-frame`, `lap-over-rim`, `sill-lap-2in`, `sill-lap-50mm`, `eave`,
 *   `balloon-frame`, `steel-stud-under-slab`, `foundation-sill`), `wall-joint/none` (no joint type) and
 *   `wall-joint/custom` (a joint type of the design's own, without a drawing).
 * - `visual-style/<VisualStyle>`: `HiddenLine`, `Colors`, `Shaded`, `Realistic`.
 * - `detail-level/<DetailLevel>`: `Coarse`, `Medium`, `Fine`.
 * - `takeoff-kind/<PdfTakeoffKind>`: `measure-polylength`, `measure-area`, `measure-perimeter`,
 *   `measure-count`.
 * - `layer-end/<end>/<LayerEndFace>` (GR-E): `end` `top` or `base`, the five faces a layer ends on.
 * - `ambient-shadows/<AmbientShadows>`, `sun/<SunMode>` (the view Display rows) and
 *   `join-behavior/<JoinBehavior>` (Edit type's Geometry joins): `display-and-joins.tsx`.
 * - Type galleries (`type-galleries.tsx`): `dimension-leader-rule/<moved-away |
 *   beyond-witness-lines | away-from-origin | none>`, `leader-shape/<line | arc | elbow>`,
 *   `label-leader/elbow`, `text-background/<none | paper>`, `elevation-relative/<own | project |
 *   survey>`, `framing-justification/<start | center | end>`, `match-line-sides/<both | start-side
 *   | end-side>`, `band-justification/<left | center | right>`, `dimension-read-convention/<up-left
 *   | up-right | horizontal>`.
 * - Ribbon options panel (`ribbon-options.tsx`): `ribbon-show/<always | tabs>`,
 *   `ribbon-buttons/<ToolbarDisplay>` (`auto`, `large`, `icons-text`, `text`, `icons`).
 * - The View menu (`ItemViewGalleries`, `item-views.tsx`): `item-view-mode/<ItemViewMode>` and
 *   `item-view-size/<list | icons>/<ItemViewSize>`.
 * - Rebar shapes (`rebar-shapes.tsx`): `rebar-shape/<RebarShapePicture>`, and
 *   `rebar-shape-chain/<json>` drawn from a design's own shape (`rebarShapeGalleryKey`).
 * - Rebar layout rules (`rebar-layout-rules.tsx`): `rebar-layout-rule/<RebarLayoutRule>`.
 * - Rebar Placement dropdown (`rebar-placement.tsx`): `rebar-placement/<RebarPlacementOrientation |
 *   RebarPlacementPlane>`.
 * - Rebar cage recipe line form (`rebar-cage-lines.tsx`): `rebar-cage-placement/<CageLinePlacement
 *   kind>`, `rebar-cage-wrap/<CageWrapBarMode>`, `rebar-cage-wrap-end/<CageWrapEndStyle>` and
 *   `rebar-cage-face/<wall | section>/<CageHostFace>` (`wall` for wall and wall-corner hosts,
 *   `section` for every other host kind).
 * - The combined justification picker (`justification-sections.tsx`):
 *   `justification-section/<beam | duct | cable-tray>/<vertical>-<horizontal>`.
 *
 * Rebar shapes and member cuts are drawn from the closed catalog and building model, so they are
 * not in this table: their modules add them when they load (`registry.ts`).
 */
import type { ReactNode } from 'react'
import { ANNOTATION_PICTURES } from './annotations'
import { BIRDSMOUTH_PICTURES } from './birdsmouth'
import { BUILDER_ELEMENT_PICTURES } from './builder-elements'
import { DETAIL_LEVEL_PICTURES } from './detail-levels'
import { AMBIENT_SHADOWS_PICTURES, JOIN_BEHAVIOR_PICTURES, SUN_PICTURES } from './display-and-joins'
import { JUSTIFICATION_SECTION_PICTURES } from './justification-sections'
import { LAYER_END_PICTURES } from './layer-ends'
import { TIER2_EDIT_TYPE_PICTURES } from './tier2-edit-type'
import { TIER2_INSPECTOR_PICTURES } from './tier2-inspector'
import { TIER2_OTHER_PICTURES } from './tier2-other'
import { TYPE_GALLERY_PICTURES } from './type-galleries'
import { DORMER_SHAPE_PICTURES } from './dormer-shapes'
import { FAMILY_AND_DESIGN_PICTURES } from './family-and-design'
import { GRIDLINE_CENTRE_PICTURES } from './gridline-centre'
import { PDF_MARKUP_PICTURES } from './pdf-markups'
import { PDF_VIEW_PICTURES } from './pdf-view'
import { REBAR_CAGE_LINE_GALLERY_PICTURES } from './rebar-cage-lines'
import { REBAR_LAYOUT_RULE_GALLERY_PICTURES } from './rebar-layout-rules'
import { REBAR_PLACEMENT_GALLERY_PICTURES } from './rebar-placement'
import { registeredPicture, registeredPictureKeys } from './registry'
import { RIBBON_OPTION_PICTURES } from './ribbon-options'
import { ITEM_VIEW_PICTURES } from './item-views'
import { ROOF_LINE_PICTURES } from './roof-lines'
import { SLOPE_SHAPE_PICTURES } from './slope-shapes'
import { TAKEOFF_CONDITION_PICTURES } from './takeoff-conditions'
import { TAKEOFF_KIND_PICTURES } from './takeoff-kinds'
import { VISUAL_STYLE_PICTURES } from './visual-styles'
import { WALL_JOINT_PICTURES } from './wall-joints'
import './gallery-pictures.css'

export { GALLERY_PICTURE_SIZE, GalleryPictureFrame } from './frame'

/**
 * The drawings by key. Besides the contract's keys, `wall-joint/foundation-sill` draws the
 * schema 119 *Foundation sill* starter, which came after the contract was written.
 */
const PICTURES: Readonly<Record<string, () => ReactNode>> = {
  ...WALL_JOINT_PICTURES,
  ...VISUAL_STYLE_PICTURES,
  ...DETAIL_LEVEL_PICTURES,
  ...TAKEOFF_KIND_PICTURES,
  // The rollout's: one file per package.
  ...BUILDER_ELEMENT_PICTURES,
  ...ANNOTATION_PICTURES,
  ...FAMILY_AND_DESIGN_PICTURES,
  ...PDF_MARKUP_PICTURES,
  ...PDF_VIEW_PICTURES,
  ...TAKEOFF_CONDITION_PICTURES,
  // GR-E: the faces a wall layer ends on (layer-ends.tsx).
  ...LAYER_END_PICTURES,
  // The view Display rows and Edit type's Join behavior (display-and-joins.tsx).
  ...AMBIENT_SHADOWS_PICTURES,
  ...SUN_PICTURES,
  ...JOIN_BEHAVIOR_PICTURES,
  // The Tier 2 rollout: one file per package.
  ...TIER2_INSPECTOR_PICTURES,
  ...TIER2_EDIT_TYPE_PICTURES,
  ...TIER2_OTHER_PICTURES,
  // Datum heads (DH14): a gridline type's centre segment.
  ...GRIDLINE_CENTRE_PICTURES,
  // The combined justification picker's cross-sections (beam, duct, cable tray).
  ...JUSTIFICATION_SECTION_PICTURES,
  // Type galleries
  ...TYPE_GALLERY_PICTURES,
  // The Ribbon options panel: Show ribbon and Ribbon buttons.
  ...RIBBON_OPTION_PICTURES,
  // The View menu (`ItemViewGalleries`): `item-view-mode/…` and `item-view-size/<list | icons>/…`.
  ...ITEM_VIEW_PICTURES,
  // Rebar layout rules: `rebar-layout-rule/<RebarLayoutRule>`, the Rebar tool & Inspectors' Layout rule.
  ...REBAR_LAYOUT_RULE_GALLERY_PICTURES,
  // The rebar tools' Placement dropdown: `rebar-placement/<orientation | plane>`.
  ...REBAR_PLACEMENT_GALLERY_PICTURES,
  // The cage recipe line form: `rebar-cage-placement/…`, `rebar-cage-wrap/…`,
  // `rebar-cage-wrap-end/…` and `rebar-cage-face/<wall | section>/<face>`.
  ...REBAR_CAGE_LINE_GALLERY_PICTURES,
  // Roof birdsmouth (RBM6): `birdsmouth-none`, `birdsmouth-seat`, `birdsmouth-hap`.
  ...BIRDSMOUTH_PICTURES,
  // Roof and floor slope shapes (RSL2a): `slope-shape/roof-*` and `slope-shape/floor-*`.
  ...SLOPE_SHAPE_PICTURES,
  // Roof sketch lines (RSL1): `roof-line/<RoofLineKind>`.
  ...ROOF_LINE_PICTURES,
  // Dormer shapes (RSL16): `dormer-shape/<DormerShape>`.
  ...DORMER_SHAPE_PICTURES,
}

/** The hand-drawn picture of `key`, or undefined when there is none. */
export function galleryPicture(key: string | undefined): ReactNode | undefined {
  const draw = key ? PICTURES[key] : undefined
  if (draw) return draw()
  return key ? registeredPicture(key) : undefined
}

/** Every key with a drawing (tests check the contract's keys are all drawn). */
export const galleryPictureKeys = (): string[] => [
  ...Object.keys(PICTURES),
  ...registeredPictureKeys(),
]
