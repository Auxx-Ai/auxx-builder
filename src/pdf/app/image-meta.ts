/**
 * How the PDF app names and shows the commands on placed images: one row per command for the
 * actions, the right-click menu's Image group, the selection bar and the Inspector's Image section.
 */
import {
  Crop,
  FlipHorizontal2,
  FlipVertical2,
  ImageDown,
  ImageUp,
  type LucideIcon,
  Maximize2,
  Ratio,
  RotateCcwSquare,
  RotateCwSquare,
  Scaling,
} from 'lucide-react'
import type { ColourIconId } from '../../ui/colour-icons/action-icon'
import type { PdfImageCommand } from '../commands/image'

export interface PdfImageRow {
  command: PdfImageCommand
  /** The PDF action id. */
  id: string
  label: string
  /** The Inspector's Image section's icon (its body keeps Lucide). */
  icon: LucideIcon
  /** The action's colour icon id (CI9): menus and the right-click menu. */
  iconId: ColourIconId
  /** What the command does, for the shortcuts table and tooltips. */
  text: string
  /** The two-letter chord, lowercase; absent: none. */
  chord?: string
}

export const PDF_IMAGE_ROWS: readonly PdfImageRow[] = [
  {
    command: 'crop',
    id: 'image-crop',
    label: 'Crop',
    icon: Crop,
    iconId: 'edit-crop',
    text: 'Cut a placed image to a part of its picture',
    chord: 'cr',
  },
  {
    command: 'flip-horizontal',
    id: 'image-flip-horizontal',
    label: 'Flip horizontal',
    icon: FlipHorizontal2,
    iconId: 'mirror-pick',
    text: 'Mirror the selected images left to right',
  },
  {
    command: 'flip-vertical',
    id: 'image-flip-vertical',
    label: 'Flip vertical',
    icon: FlipVertical2,
    iconId: 'mirror-draw',
    text: 'Mirror the selected images top to bottom',
  },
  {
    command: 'rotate-left',
    id: 'image-rotate-left',
    label: 'Rotate 90° left',
    icon: RotateCcwSquare,
    iconId: 'rotate',
    text: 'Turn the selected images and stamps a quarter turn counter-clockwise',
  },
  {
    command: 'rotate-right',
    id: 'image-rotate-right',
    label: 'Rotate 90° right',
    icon: RotateCwSquare,
    iconId: 'rotate',
    text: 'Turn the selected images and stamps a quarter turn clockwise',
  },
  {
    command: 'replace',
    id: 'image-replace',
    label: 'Replace image',
    icon: ImageUp,
    iconId: 'image',
    text: 'Show another file in the image’s place',
  },
  {
    command: 'save-as',
    id: 'image-save-as',
    label: 'Save image as',
    icon: ImageDown,
    iconId: 'image',
    text: 'Download the image’s stored file',
  },
  {
    command: 'reset-crop',
    id: 'image-reset-crop',
    label: 'Reset crop',
    icon: Maximize2,
    iconId: 'reset-crop',
    text: 'Show the whole picture again',
  },
  {
    command: 'reset-ratio',
    id: 'image-reset-ratio',
    label: 'Reset ratio',
    icon: Ratio,
    iconId: 'scale',
    text: 'Undo a stretch: the height follows the picture',
  },
  {
    command: 'reset-size',
    id: 'image-reset-size',
    label: 'Reset size',
    icon: Scaling,
    iconId: 'scale',
    text: 'Back to the paper size the file states',
  },
]

/** The row of an action id, or undefined. */
export const pdfImageRowOf = (id: string): PdfImageRow | undefined =>
  PDF_IMAGE_ROWS.find((row) => row.id === id)

/** The action ids, in the rows' order (the right-click menu's Image group). */
export const PDF_IMAGE_ACTION_IDS: readonly string[] = PDF_IMAGE_ROWS.map((row) => row.id)
