/**
 * How the PDF app names and shows Convert to and Duplicate as: one row per target kind for the
 * actions, the right-click menu's and the Edit menu's submenus and the selection bar's Convert
 * dropdown, with the tools' colour icons.
 */
import type { ColourIconId } from '../../ui/colour-icons/action-icon'
import {
  PDF_CONVERT_HEADING,
  PDF_CONVERT_TARGETS,
  type PdfConvertHeading,
  type PdfConvertTarget,
} from '../edit/convert'

export interface PdfConvertRow {
  target: PdfConvertTarget
  label: string
  /** The target tool's colour icon id. */
  icon: ColourIconId
  heading: PdfConvertHeading
}

/** Each target's name. */
const LABELS: Record<PdfConvertTarget, string> = {
  cloud: 'Cloud',
  polygon: 'Polygon',
  rectangle: 'Rectangle',
  line: 'Line',
  arrow: 'Arrow',
  polyline: 'Polyline',
  'measure-length': 'Linear dimension',
  'measure-polylength': 'Linear',
  'measure-area': 'Area',
  'measure-perimeter': 'Perimeter',
  'text-box': 'Text box',
  callout: 'Callout',
}

/** Each target's icon: its tool's on the ribbon (Markup, Measure and Takeoff). */
const ICONS: Record<PdfConvertTarget, ColourIconId> = {
  cloud: 'cloud',
  polygon: 'polygon',
  rectangle: 'rectangle',
  line: 'line',
  arrow: 'arrow',
  polyline: 'polyline',
  'measure-length': 'dimension',
  'measure-polylength': 'takeoff-linear',
  'measure-area': 'takeoff-area',
  'measure-perimeter': 'takeoff-perimeter',
  'text-box': 'text-box',
  callout: 'callout',
}

/** The targets in the menus' order (`PDF_CONVERT_TARGETS`). */
export const PDF_CONVERT_ROWS: readonly PdfConvertRow[] = PDF_CONVERT_TARGETS.map((target) => ({
  target,
  label: LABELS[target],
  icon: ICONS[target],
  heading: PDF_CONVERT_HEADING[target],
}))
