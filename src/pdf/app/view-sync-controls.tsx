/**
 * The controls of synced scrolling: the **chain button** centred on the divider between two tiles
 * showing pages tabs (the workspace's `dividerAction`), lit while they are linked: a click links
 * them By sheet (By page for tabs that cannot pair by sheet) or unlinks them; its ▾ chooses By
 * sheet, By page or Off. While linked, the status bar's chip "Synced by sheet" opens the same menu.
 * `usePdfViewSyncControls` gives the app all of it (the divider action, the chip, View › Sync
 * tiles' state and run) from `useViewSync`.
 */
import { ChevronDown, Link2, Link2Off } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { DisabledReasonIcon } from '../../ui/disabled-reason-icon'
import { SimpleTooltip } from '../../ui/components/tooltip'
import { cn } from '../../ui/lib/utils'
import { StatusBarItem } from '../../shell/ui/status-bar'
import type { ProjectDocument } from '../../persistence/project-document'
import type { PdfDocument } from '../model/document'
import type { PdfWorkspaceState } from '../workspace/contracts'
import { useViewSync, type ViewSyncSheetsTab } from '../workspace/use-view-sync'
import {
  VIEW_SYNC_MODE_LABELS,
  VIEW_SYNC_MODES,
  type ViewSyncMode,
  viewSyncChipText,
} from '../workspace/view-sync'

/** Why By sheet is not offered for two tabs. */
export const VIEW_SYNC_SHEET_REFUSAL = 'Only for two Sheets tabs of one project'

interface ViewSyncMenuProps {
  /** The link's mode, or null while not linked. */
  mode: ViewSyncMode | null
  /** Both tabs are Sheets tabs of one project. */
  bySheet: boolean
  onMode(mode: ViewSyncMode | null): void
}

function ViewSyncMenuItems({ mode, bySheet, onMode }: ViewSyncMenuProps) {
  return (
    <DropdownMenuRadioGroup
      value={mode ?? 'off'}
      onValueChange={(value) => onMode(value === 'off' ? null : (value as ViewSyncMode))}
    >
      {VIEW_SYNC_MODES.map((option) => {
        const refused = option === 'sheet' && !bySheet
        return (
          <DropdownMenuRadioItem key={option} value={option} disabled={refused}>
            {VIEW_SYNC_MODE_LABELS[option]}
            {refused && <DisabledReasonIcon reason={VIEW_SYNC_SHEET_REFUSAL} className="ml-auto" />}
          </DropdownMenuRadioItem>
        )
      })}
      <DropdownMenuRadioItem value="off">Off</DropdownMenuRadioItem>
    </DropdownMenuRadioGroup>
  )
}

/** The chain button on a divider (IS8, Q13): the link toggle and its ▾ menu. */
export function ViewSyncChainButton(props: ViewSyncMenuProps & { onToggle(): void }) {
  const linked = props.mode !== null
  const label = linked
    ? `Unlink the tiles (${viewSyncChipText(props.mode!).toLowerCase()})`
    : `Sync the tiles ${props.bySheet ? 'by sheet' : 'by page'} (SY)`
  return (
    <div
      data-pdf-view-sync=""
      data-linked={linked || undefined}
      className={cn(
        'flex items-stretch overflow-hidden rounded-full border shadow-xs',
        linked
          ? 'border-info bg-info text-white'
          : 'border-border bg-background text-muted-foreground',
      )}
    >
      <SimpleTooltip content={label}>
        <button
          type="button"
          aria-label={label}
          aria-pressed={linked}
          data-pdf-view-sync-toggle=""
          className={cn(
            'flex size-6 items-center justify-center outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring [&_svg]:size-3.5',
            linked ? 'hover:bg-white/15' : 'hover:bg-accent hover:text-foreground',
          )}
          onClick={props.onToggle}
        >
          {linked ? <Link2 /> : <Link2Off />}
        </button>
      </SimpleTooltip>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Sync tiles"
            data-pdf-view-sync-menu=""
            className={cn(
              'flex w-4 items-center justify-center outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring [&_svg]:size-3',
              linked ? 'hover:bg-white/15' : 'hover:bg-accent hover:text-foreground',
            )}
          >
            <ChevronDown />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center" className="min-w-40">
          <ViewSyncMenuItems mode={props.mode} bySheet={props.bySheet} onMode={props.onMode} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

/** The status bar chip while two tiles are linked (IS8, Q13), with the same menu. */
export function ViewSyncStatusChip(props: ViewSyncMenuProps & { mode: ViewSyncMode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <StatusBarItem
          aria-label="Synced tiles"
          data-testid="status-view-sync"
          tooltip="The two tiles scroll together. Change or end the link."
        >
          <Link2 aria-hidden="true" className="size-3.5" />
          {viewSyncChipText(props.mode)}
        </StatusBarItem>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" className="min-w-40">
        <ViewSyncMenuItems mode={props.mode} bySheet={props.bySheet} onMode={props.onMode} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** What the app gives `usePdfViewSyncControls` (`useSheetStores`' part). */
export interface PdfViewSyncSources {
  viewOf(documentId: string): PdfDocument | null
  projectTab(documentId: string): (ViewSyncSheetsTab & { project(): ProjectDocument | null }) | null
}

/**
 * Synced scrolling for the PDF app: the workspace's `dividerAction`, the status bar chip, View ›
 * Sync tiles' state (`PdfActionState.viewSync`) and its run (`PdfActionRuntime.view.syncTiles`).
 */
export function usePdfViewSyncControls(
  workspace: PdfWorkspaceState | null,
  sources: PdfViewSyncSources,
) {
  // A tile filling the layout (maximized, or the active one in the compact layout) hides the
  // other: the link ends and no pair is offered (IS8).
  const [filledTileId, setFilledTileId] = useState<string | null>(null)
  const shown = useMemo(
    () =>
      workspace && filledTileId && !workspace.maximizedTileId
        ? { ...workspace, maximizedTileId: filledTileId }
        : workspace,
    [workspace, filledTileId],
  )
  const sync = useViewSync({
    workspace: shown,
    info(presentationId) {
      const presentation = workspace?.presentations[presentationId]
      if (presentation?.target.kind !== 'document') return null
      const documentId = presentation.target.documentId
      const document = sources.viewOf(documentId)
      if (!document) return null
      const tab = sources.projectTab(documentId)
      return { document, project: tab?.project() ?? null, tab }
    },
  })
  const menu = sync.menuPair()
  const mode = sync.link?.mode ?? null
  const dividerAction = (beforeTileId: string, afterTileId: string): ReactNode => {
    const pair = sync.pairOf(beforeTileId, afterTileId)
    if (!pair) return null
    return (
      <ViewSyncChainButton
        mode={sync.linkedAcross(beforeTileId, afterTileId) ? mode : null}
        bySheet={pair.bySheet}
        onToggle={() => sync.toggle(beforeTileId, afterTileId)}
        onMode={(next) => sync.setMode(beforeTileId, afterTileId, next)}
      />
    )
  }
  const statusChip =
    sync.link && menu ? (
      <ViewSyncStatusChip
        mode={sync.link.mode}
        bySheet={menu.pair.bySheet}
        onMode={(next) => sync.setMode(menu.before, menu.after, next)}
      />
    ) : null
  return {
    dividerAction,
    onFilledTileChange: setFilledTileId,
    statusChip,
    actionState: menu ? { mode, bySheet: menu.pair.bySheet } : null,
    run(next: ViewSyncMode | null | 'toggle') {
      if (!menu) return
      if (next === 'toggle') sync.toggle(menu.before, menu.after)
      else sync.setMode(menu.before, menu.after, next)
    },
  }
}
