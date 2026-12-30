import { createLucideIcon, type LucideIcon } from 'lucide-react'
import type { CSSProperties } from 'react'
import type { IconId } from '../../model/icon-ids'
import type { ColourIconId } from '../colour-icons/action-icon'
import { SIDEBAR_ICON_PX, SidebarIcon } from './sidebar-icon'

/**
 * Detail components (schema 51): a small section of a joist with a cross, the lumber cut symbol,
 * drawn in Lucide's 24-unit stroke style like the other 2D icons.
 */
export const DetailComponentIcon: LucideIcon = createLucideIcon('detail-component', [
  ['rect', { x: '7', y: '3', width: '10', height: '18', rx: '1', key: 'section' }],
  ['path', { d: 'm7 3 10 18', key: 'cross-1' }],
  ['path', { d: 'M17 3 7 21', key: 'cross-2' }],
])

/**
 * The one map from a type to its colour icon (CI12, CI14; ids in `src/model/icon-ids.ts`): the
 * sidebars' rows and every type picker draw it through `TypeIcon`. Where no drawing is the type's
 * own, the closest drawn one stands in.
 */
export const TYPE_ICON_IDS: Readonly<Record<IconId, ColourIconId>> = {
  'cut-opening': 'opening',
  wall: 'wall',
  door: 'door',
  'garage-door': 'garage-door',
  window: 'window',
  'joist-zone': 'framing',
  joist: 'framing',
  column: 'column',
  beam: 'beam',
  foundation: 'footing',
  railing: 'railing',
  stair: 'stair',
  toposolid: 'toposolid',
  'pipe-fitting': 'fitting',
  'plumbing-fixture': 'fixture',
  // HVAC and electrical (HE27): batch 22's drawings; conduit fittings stand for cable tray's too.
  'duct-fitting': 'duct-fitting',
  'air-terminal': 'air-terminal',
  'mechanical-equipment': 'mechanical-equipment',
  'conduit-fitting': 'conduit-fitting',
  'electrical-device': 'electrical-device',
  'lighting-fixture': 'lighting-fixture',
  'electrical-equipment': 'electrical-equipment',
  car: 'car',
  cabinet: 'cabinet',
  shelf: 'shelf',
  workbench: 'workbench',
  box: 'generic-object',
  lift: 'lift',
  floor: 'floor',
  roof: 'roof',
  // Fascias, gutters and ridge caps (batch 36).
  fascia: 'fascia',
  gutter: 'gutter',
  'ridge-cap': 'ridge-cap',
  // Ceilings: the ceiling plan's drawing stands in until one of their own (P2).
  ceiling: 'ceiling-view',
  gridline: 'gridline',
  level: 'level',
  // The Project and the Survey point: the marked place of the Spot coordinate.
  'coordinate-point': 'coordinate',
  underlay: 'underlay',
  'photo-camera': 'camera',
  'scope-box': 'scope-box',
  'match-line': 'match-line',
  // Elevation marks (ELM7): the Elevation tool's colour icon (batch 06).
  'elevation-mark': 'elevation',
  'floor-plan': 'plan-view',
  'ceiling-plan': 'ceiling-view',
  // Placeholder: the plan icon until Area Plans get their own.
  'area-plan': 'plan-view',
  isometric: 'iso-view',
  section: 'sections-view',
  // Elevation views: the Elevations heading and its rows (batch 06).
  'elevation-view': 'elevations-view',
  sheet: 'sheet-view',
  schedule: 'schedule',
  'family-editor': 'family-editor',
  detail: 'detail-view',
  'linear-dimension': 'dimension',
  'angular-dimension': 'angular-dimension',
  'radius-dimension': 'radius-dimension',
  'diameter-dimension': 'diameter-dimension',
  'arc-length-dimension': 'arc-length-dimension',
  // A dimension along any direction in space: the aligned dimension.
  'spatial-dimension': 'aligned-dimension',
  'detail-line': 'detail-line',
  'filled-region': 'filled-region',
  text: 'text',
  elevation: 'spot-elevation',
  coordinate: 'coordinate',
  tag: 'tag',
  slope: 'spot-slope',
  'demolition-legend': 'demolition-legend',
  symbol: 'symbol',
  'detail-component': 'detail-component',
  // The family editor's reference planes (RPN4): the reference plane drawing.
  'reference-line': 'reference-plane',
  'contour-label': 'label-contours',
  // View references (RVR1): the colour icon `view-reference` (batch 06).
  'view-reference': 'view-reference',
  image: 'image',
  // revit-cad-import.md RCI4: a CAD drawing of a view, drawn as a CAD underlay.
  cad: 'underlay',
  // revit-legends-import.md LG1, LG2: a legend view and a legend component (batch 25).
  legend: 'legend-view',
  'legend-component': 'legend-component',
  // Plan regions: a region with its own view range.
  'plan-region': 'view-range',
  // Span direction tags: the Annotate tool's icon, a line with half arrowheads at both ends (batch
  // 05).
  'span-direction': 'span-direction',
  // Model text: Variant A isometric extruded steel "A" (batch 01).
  'model-text': 'model-text',
  // Structural connections: steel shear plate with accent bolts (batch 01).
  'structural-connection': 'structural-connection',
  // Steel plates drawn by hand (batch 33).
  'steel-plate': 'steel-plate',
  // Structural rebar: beam section with a link (batch 30).
  rebar: 'rebar',
  // Rebar types: the Types sidebar's bar, hook and cover types and shapes.
  'rebar-bar-type': 'rebar-bar-type',
  'rebar-hook-type': 'rebar-hook-type',
  'rebar-cover': 'rebar-cover',
  'rebar-shape': 'rebar-shape-browser',
  // Area and path reinforcement (batch 30).
  'area-reinforcement': 'area-reinforcement',
  'path-reinforcement': 'path-reinforcement',
  // Rebar documentation annotations.
  'area-reinforcement-symbol': 'area-reinforcement',
  'path-reinforcement-symbol': 'path-reinforcement',
  'multi-rebar': 'multi-rebar',
  'rebar-bending-detail': 'rebar-shape-browser',
  viewport: 'viewport',
  // view-titles.md TOS7, TOS12: a viewport type, drawn as its view title (batch 26).
  'viewport-type': 'view-title',
  'schedule-block': 'schedule',
  'objects-folder': 'objects',
  'views-folder': 'views',
  grid: 'show-ground-grid',
  label: 'label',
  // Issue markers: the checklist's RFI mark.
  warning: 'check-rfi',
}

/**
 * A type's colour icon (CI14), at `size` px (16 by default, the sidebar's), or at a numeric
 * `style.width`. Inside an SVG picture, `x` and `y` place it.
 */
export function TypeIcon({
  id,
  size,
  className,
  style,
  x,
  y,
}: {
  id?: IconId | undefined
  size?: number
  className?: string
  style?: CSSProperties
  x?: number
  y?: number
}) {
  if (!id) return null
  const px = size ?? (typeof style?.width === 'number' ? style.width : SIDEBAR_ICON_PX)
  const icon = <SidebarIcon id={TYPE_ICON_IDS[id]} size={px} className={className} />
  return x === undefined && y === undefined ? (
    icon
  ) : (
    <g transform={`translate(${x ?? 0} ${y ?? 0})`}>{icon}</g>
  )
}
