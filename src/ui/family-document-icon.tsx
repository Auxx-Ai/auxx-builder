/**
 * The row icon of a family document: the family editor's colour icon, named "3D family" for
 * assistive technology, wherever a design row would show the design icon (the library's rows, cloud
 * rows, Recent lists).
 */
import { SidebarIcon } from './icons/sidebar-icon'

export const FAMILY_DOCUMENT_LABEL = '3D family'

export function FamilyDocumentIcon({ size }: { size?: number }) {
  return (
    <span
      role="img"
      aria-label={FAMILY_DOCUMENT_LABEL}
      className="inline-flex shrink-0"
      data-family-document=""
    >
      <SidebarIcon id="family-editor" {...(size === undefined ? {} : { size })} />
    </span>
  )
}
