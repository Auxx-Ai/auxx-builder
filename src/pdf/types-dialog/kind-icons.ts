/** The icons of the PDF kinds that take a type. */
import {
  Brush,
  Circle,
  Cloud,
  Diameter,
  DraftingCompass,
  Hash,
  Highlighter,
  type LucideIcon,
  MessageSquareText,
  MoveUpRight,
  PenLine,
  Pentagon,
  Radius,
  Ruler,
  Scan,
  Shapes,
  Slash,
  Spline,
  Square,
  Stamp,
  StickyNote,
  Type,
  Waypoints,
} from 'lucide-react'
import type { PdfMeasurementKind } from '../model/measurement'
import type { PdfTypedMarkupKind } from '../model/markup-type'

/**
 * The icon of every kind that takes a type: the toolbar's tool icons (Convert's too), Stamp for
 * stamps. Shared by the type pickers, Convert to and the Takeoff panel's conditions.
 */
export const PDF_TYPED_KIND_ICONS: Readonly<
  Record<PdfTypedMarkupKind | PdfMeasurementKind, LucideIcon>
> = Object.freeze({
  pen: PenLine,
  highlighter: Brush,
  'text-markup': Highlighter,
  line: Slash,
  arrow: MoveUpRight,
  polyline: Spline,
  polygon: Pentagon,
  rectangle: Square,
  ellipse: Circle,
  cloud: Cloud,
  'text-box': Type,
  callout: MessageSquareText,
  note: StickyNote,
  stamp: Stamp,
  'measure-length': Ruler,
  'measure-polylength': Waypoints,
  'measure-area': Shapes,
  'measure-perimeter': Scan,
  'measure-count': Hash,
  'measure-angle': DraftingCompass,
  'measure-radius': Radius,
  'measure-diameter': Diameter,
  'measure-arc-length': Spline,
})
