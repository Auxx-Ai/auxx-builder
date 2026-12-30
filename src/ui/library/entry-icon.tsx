/** The row icons of the Library's document kinds (CI12). */
import { Trash2 } from 'lucide-react'
import type { ReactNode } from 'react'
import type { DocumentKind } from '../../persistence/library-entry'
import type { ColourIconId } from '../colour-icons/action-icon'
import { FamilyDocumentIcon } from '../family-document-icon'
import { SidebarIcon } from '../icons/sidebar-icon'
import './library-touch.css'

/**
 * The row icon of a document kind (the Estimator's kinds, `ES-1`, among them); a family document's
 * (FL36) when `family`.
 */
export function entryIcon(kind: DocumentKind, trash: boolean, family = false): ReactNode {
  if (family && !trash) return <FamilyDocumentIcon />
  const entry = ENTRY_ICONS[kind as keyof typeof ENTRY_ICONS]
  if (entry)
    return (
      <span role="img" aria-label={entry.label} className="inline-flex shrink-0">
        <SidebarIcon id={entry.id} />
      </span>
    )
  return trash ? <Trash2 /> : <SidebarIcon id="doc-design" />
}

/** The colour icon of each document kind's row (CI12), named for assistive technology. */
const ENTRY_ICONS = {
  pdf: { id: 'doc-pdf', label: 'PDF' },
  project: { id: 'doc-project', label: 'Project' },
  // No template drawing: the Save as template icon.
  template: { id: 'save-template', label: 'Template' },
  estimate: { id: 'doc-estimate', label: 'Estimate' },
  'cost-book': { id: 'cost-book', label: 'Cost book' },
  // No guide drawing: the guide adjustments header's.
  guide: { id: 'guide-notes', label: 'Guide' },
  board: { id: 'doc-board', label: 'Detail board' },
} as const satisfies Partial<Record<DocumentKind, { id: ColourIconId; label: string }>>
