import {
  Box,
  EyeOff,
  Hand,
  Maximize,
  MousePointer2,
  MoveHorizontal,
  Palette,
  Pencil,
  Redo2,
  Rotate3d,
  RotateCcw,
  RotateCw,
  ScanEye,
  ScanSearch,
  Sparkles,
  TextCursorInput,
  Undo2,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from 'lucide-react'

/**
 * The floating canvas toolbar and the view cube's zoom strip keep Lucide (after #1501): these
 * canvas controls are not part of the colour icon rollout. The PDF app's floating scene toolbar
 * follows. Their actions carry colour ids for the ribbon and menus; on the canvas the action's id
 * picks the Lucide icon here instead.
 */
export const CANVAS_TOOLBAR_ICONS: Readonly<Record<string, LucideIcon>> = {
  select: MousePointer2,
  pan: Hand,
  orbit: Rotate3d,
  undo: Undo2,
  redo: Redo2,
  'style-hidden-line': Pencil,
  'style-colors': Palette,
  'style-shaded': Box,
  'style-realistic': Sparkles,
  fit: Maximize,
  'zoom-in': ZoomIn,
  'zoom-out': ZoomOut,
  'look-at-face': ScanEye,
  // The PDF scene toolbar (`PdfSceneToolbar`); select, pan, undo, redo and zoom are shared above.
  'select-text': TextCursorInput,
  inspect: ScanSearch,
  'hide-similar': EyeOff,
  'fit-page': Maximize,
  'fit-width': MoveHorizontal,
  'rotate-view-counterclockwise': RotateCcw,
  'rotate-view-clockwise': RotateCw,
}

/**
 * The canvas icon of a toolbar item: its Lucide icon by action id, else the item's own icon when
 * that is a component (a host such as the takeoff tile passes Lucide). A colour id draws nothing.
 */
export function canvasToolbarIcon(id: string, icon: unknown): LucideIcon | undefined {
  const own = CANVAS_TOOLBAR_ICONS[id]
  if (own) return own
  return typeof icon === 'function' || (typeof icon === 'object' && icon !== null)
    ? (icon as LucideIcon)
    : undefined
}
