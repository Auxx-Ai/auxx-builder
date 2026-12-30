import { noteIconSvgParts } from '../markups/geometry/note-icons'
import type { PdfNoteIcon } from '../model/note'

/**
 * A note icon as the page draws it, for select options and menus: the square in `color` (default
 * the text color) with its white glyph, from the same drawing (`noteIconGlyph`).
 */
export function NoteIconSample({
  icon,
  size = 16,
  color = 'currentColor',
}: {
  icon: PdfNoteIcon
  size?: number
  color?: string
}) {
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="shrink-0"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect width={size} height={size} fill={color} />
      {noteIconSvgParts(icon, size).map((part, index) =>
        part.kind === 'fill' ? (
          <path key={index} d={part.d} fill="#ffffff" />
        ) : (
          <path
            key={index}
            d={part.d}
            fill="none"
            stroke="#ffffff"
            strokeWidth={part.strokeWidth}
          />
        ),
      )}
    </svg>
  )
}
