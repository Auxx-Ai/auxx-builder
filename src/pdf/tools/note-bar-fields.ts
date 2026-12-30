/**
 * The note fields of the action bars: the Note tool's bar and the selection bar of notes show the
 * Icon (a select with each icon drawn, `renderPdfStatusField`), the Color (the Line row's color:
 * the icon and the popup's title bar) and the Popup color. `applyNoteStyleField` reads a tool's
 * change back; the selection bar writes the Inspector's patch (`noteFieldPatch`).
 */
import type { PdfMarkupStylePatch } from '../commands/markups'
import type { PdfMarkupStyle } from '../model/markup'
import {
  isPdfNoteIcon,
  PDF_NOTE_ICON_NAMES,
  PDF_NOTE_ICONS,
  type PdfNoteIcon,
  type PdfNoteIconValue,
} from '../model/note'
import type { PdfBarValue, PdfToolStatusField } from './common'

/** The field names of a note's Icon and Popup color. */
export const NOTE_ICON_FIELD = 'style.noteIcon'
export const NOTE_POPUP_COLOR_FIELD = 'style.popupColor'

/** The icons' names (their PDF `/Name`s, spaced: "New paragraph"). */
export const NOTE_ICON_LABELS: Readonly<Record<PdfNoteIcon, string>> = Object.freeze(
  Object.fromEntries(
    PDF_NOTE_ICONS.map((icon) => {
      const name = PDF_NOTE_ICON_NAMES[icon].replace(/([a-z])([A-Z])/g, '$1 $2')
      return [icon, name.charAt(0) + name.slice(1).toLowerCase()]
    }),
  ) as Record<PdfNoteIcon, string>,
)

/** An icon value's name: a known icon's, an imported unknown `/Name` as itself ("Pushpin"). */
export const noteIconLabel = (value: PdfNoteIconValue): string =>
  isPdfNoteIcon(value) ? NOTE_ICON_LABELS[value] : value.slice(1)

/** The bar's Icon over `state` (Mixed: no option chosen; a kept unknown name: none either). */
export function noteIconStatusField(
  state: PdfBarValue<PdfNoteIconValue>,
  disabled = false,
): PdfToolStatusField {
  return {
    kind: 'choice',
    field: NOTE_ICON_FIELD,
    label: 'Icon',
    as: 'select',
    value: state.mixed ? '' : (state.value ?? ''),
    options: PDF_NOTE_ICONS.map((icon) => ({
      value: icon,
      label: NOTE_ICON_LABELS[icon],
      tooltip: NOTE_ICON_LABELS[icon],
    })),
    ...(state.mixed ? { mixed: true } : {}),
    ...(disabled ? { disabled } : {}),
  }
}

/** The bar's Popup color (no None: a popup always has paper). */
export function notePopupColorStatusField(
  state: PdfBarValue<string>,
  disabled = false,
): PdfToolStatusField {
  return {
    kind: 'fill',
    field: NOTE_POPUP_COLOR_FIELD,
    label: 'Popup color',
    value: state,
    noNone: true,
    colorName: 'Popup color',
    ...(disabled ? { disabled } : {}),
  }
}

const HEX = /^#[0-9a-f]{6}$/

/** The style patch of a note bar field's value, or null when it is none or not valid. */
export function noteFieldPatch(
  field: string | null,
  value: number | string | boolean | null,
): Pick<PdfMarkupStylePatch, 'noteIcon' | 'popupColor'> | null {
  if (field === NOTE_ICON_FIELD) return isPdfNoteIcon(value) ? { noteIcon: value } : null
  if (field === NOTE_POPUP_COLOR_FIELD) {
    const color = String(value).toLowerCase()
    return HEX.test(color) ? { popupColor: color } : null
  }
  return null
}

/** `style` with a note bar field changed (the Note tool), or null when it is no such field. */
export function applyNoteStyleField(
  style: PdfMarkupStyle,
  field: string | null,
  value: number | string | boolean | null,
): PdfMarkupStyle | null {
  const patch = noteFieldPatch(field, value)
  return patch ? { ...style, ...patch } : null
}
