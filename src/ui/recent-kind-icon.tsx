import type { ColourIconId } from './colour-icons/action-icon'
import { FamilyDocumentIcon } from './family-document-icon'
import { SidebarIcon } from './icons/sidebar-icon'
import type { RecentKind } from './recent-documents'

/** Each recent document kind's colour icon (CI12). */
export const RECENT_KIND_ICON_IDS: Readonly<Record<RecentKind, ColourIconId>> = {
  design: 'doc-design',
  pdf: 'doc-pdf',
  estimate: 'doc-estimate',
  'cost-book': 'cost-book',
}

/**
 * The icon of a recent document's kind: the sidebars' Recent sections, the welcome screens' recent
 * columns, the home screen's Resume row and the Library's rows (estimate, cost book). A family
 * document's (`role: 'family'`, FL36) is the family editor's, named "3D family".
 */
export function RecentKindIcon({
  kind,
  size,
  role,
}: {
  kind: RecentKind
  size?: number
  role?: 'family'
}) {
  if (kind === 'design' && role === 'family') return <FamilyDocumentIcon size={size} />
  return <SidebarIcon id={RECENT_KIND_ICON_IDS[kind]} {...(size !== undefined && { size })} />
}
