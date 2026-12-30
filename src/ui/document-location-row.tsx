/**
 * The Location row of a document's settings (Design settings, PDF settings): where the document
 * lives, with Move to workspace… for one on this device (`MoveToOrganizationDialog`) and Move to
 * another workspace… for a cloud one (`DocumentWorkspaceMoveDialog`). Only where there is a
 * cloud: without one every document is in this browser.
 */
import { ArrowRightLeft, Building2, CloudUpload, HardDrive, User } from 'lucide-react'
import { Button } from './components/button'
import { FieldPanelRow } from './field-panel'
import type { DocumentLocation } from './move-to-organization-dialog'

const PLACE_ICONS = { device: HardDrive, personal: User, workspace: Building2 } as const

export function DocumentLocationRow({ location }: { location: DocumentLocation }) {
  // Laid out as the project's Saved in row: the place's icon and name in line with the other
  // rows' inputs (their `px-2 text-xs`), the move at the end.
  const Icon = location.place ? PLACE_ICONS[location.place] : null
  return (
    <FieldPanelRow title="Location">
      <div className="flex w-full min-w-0 items-center gap-2">
        <span
          className="flex min-w-0 flex-1 items-center gap-1.5 px-2 text-xs"
          data-testid="document-location"
        >
          {Icon && <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
          <span className="min-w-0 truncate">{location.text}</span>
        </span>
        {location.onMove && (
          <Button variant="ghost" size="xs" className="shrink-0" onClick={location.onMove}>
            <CloudUpload /> Move to workspace…
          </Button>
        )}
        {location.onMoveToAnotherWorkspace && (
          <Button
            variant="ghost"
            size="xs"
            className="shrink-0"
            onClick={location.onMoveToAnotherWorkspace}
          >
            <ArrowRightLeft /> Move to another workspace…
          </Button>
        )}
      </div>
    </FieldPanelRow>
  )
}
