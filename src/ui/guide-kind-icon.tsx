/**
 * The icon of each takeoff guide entry kind, shared by the guide editor, the PDF app's Guide tile
 * and the Inspector sections that list entries: a colour icon (CI12).
 */
import type { GuideEntryKind } from '../guides/model'
import type { ColourIconId } from './colour-icons/action-icon'
import { SidebarIcon } from './icons/sidebar-icon'

export const GUIDE_KIND_ICONS: Readonly<Record<GuideEntryKind, ColourIconId>> = {
  // Steps in order: the outline's numbered list.
  procedure: 'est-outline',
  'measurement-rule': 'dimension',
  assumption: 'check-assumed',
  'checklist-item': 'checklist',
  term: 'tag',
  example: 'image',
}

export function GuideKindIcon({ kind, size = 16 }: { kind: GuideEntryKind; size?: number }) {
  return <SidebarIcon id={GUIDE_KIND_ICONS[kind]} size={size} />
}
