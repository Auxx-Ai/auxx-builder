import { Columns2, Maximize2, Minimize2 } from 'lucide-react'
import { defaultRatios, presentationIdentity } from '../../workspace/selectors'
import { windowLayout } from '../../workspace/windows'
import type {
  WorkspaceOperations,
  WorkspacePreset,
  WorkspaceState,
} from '../../workspace/contracts'
import { StatusBarItem } from '../status-bar'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../../ui/components/dropdown-menu'
import { usePhone } from '../../../ui/lib/device-layout'
import { workspaceGeometry } from './layout-model'

const PRESETS: { preset: WorkspacePreset; label: string }[] = [
  { preset: 'single', label: 'Single view' },
  { preset: 'side-by-side', label: 'Two side by side' },
  { preset: 'stacked', label: 'Two stacked' },
  { preset: 'large-left', label: 'Three · large left' },
  { preset: 'large-right', label: 'Three · large right' },
  { preset: 'large-top', label: 'Three · large top' },
  { preset: 'large-bottom', label: 'Three · large bottom' },
  { preset: 'grid', label: 'Four views' },
]

export function WorkspacePresetThumbnail({ preset }: { preset: WorkspacePreset }) {
  const geometry = workspaceGeometry(preset, defaultRatios(preset))
  return (
    <svg width="36" height="25" viewBox="0 0 36 25" aria-hidden="true">
      {geometry.tiles.map((tile, index) => (
        <rect
          key={index}
          x={tile.x * 36 + 1}
          y={tile.y * 25 + 1}
          width={tile.width * 36 - 2}
          height={tile.height * 25 - 2}
          rx="1"
          fill="currentColor"
          opacity="0.65"
        />
      ))}
    </svg>
  )
}

/** A view the layout menu opens or closes (a tab of the Estimator's workspaces). */
export interface WorkspaceMenuView {
  id: string
  label: string
  open: boolean
  /** The heading of the view's group; views follow in the order given. */
  group: string
}

export function WorkspaceLayoutMenu({
  state,
  operations,
  views,
  onToggleView,
  windowId,
}: {
  state: WorkspaceState
  operations: WorkspaceOperations
  /** The tile window the menu lays out (TW4); absent: the main window. */
  windowId?: string
  /** Views listed under the presets, checked while open; absent: none (Builder, PDF). */
  views?: readonly WorkspaceMenuView[]
  onToggleView?: (viewId: string) => void
}) {
  // A phone shows one view at a time: nothing to lay out.
  const phone = usePhone()
  if (phone && !views?.length) return null
  const groups = [...new Set(views?.map((view) => view.group) ?? [])]
  const layout = windowLayout(state, windowId ?? null)
  const activeTileId = presentationIdentity(layout)?.tileId ?? layout.tiles[0]?.id ?? null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <StatusBarItem
          aria-label="Workspace layout"
          title="Workspace layout"
          data-testid="status-workspace-layout"
        >
          <Columns2 className="size-3.5" aria-hidden="true" />
        </StatusBarItem>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start">
        {!phone && (
          <>
            {PRESETS.map(({ preset, label }) => (
              <DropdownMenuItem
                key={preset}
                selected={layout.preset === preset}
                onSelect={() => operations.setPreset(preset, windowId)}
                icon={<WorkspacePresetThumbnail preset={preset} />}
              >
                {label}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => operations.setRatios([0.5, 0.5, 0.5], windowId)}>
              Equalize tiles
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() =>
                operations.maximize(layout.maximizedTileId ? null : activeTileId, windowId)
              }
              icon={layout.maximizedTileId ? <Minimize2 /> : <Maximize2 />}
            >
              {layout.maximizedTileId ? 'Restore tiles' : 'Maximize active tile'}
            </DropdownMenuItem>
          </>
        )}
        {groups.map((group) => (
          <DropdownMenuGroup key={group} aria-label={group}>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{group}</DropdownMenuLabel>
            {views!
              .filter((view) => view.group === group)
              .map((view) => (
                <DropdownMenuCheckboxItem
                  key={view.id}
                  checked={view.open}
                  onCheckedChange={() => onToggleView?.(view.id)}
                >
                  {view.label}
                </DropdownMenuCheckboxItem>
              ))}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
