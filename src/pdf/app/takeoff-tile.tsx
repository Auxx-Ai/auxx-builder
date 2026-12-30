/**
 * The takeoff workbook's tile in the PDF app: the tile tab of the project shown, and its link with
 * the address and the rail.
 *
 * - **The address.** The `takeoff` parameter (`projectTakeoffParam`) and the tile follow each other:
 *   whichever changed last wins, so Back closes a tile and closing a tile clears the parameter.
 * - **Requests.** Open in workbook and the rail send an `OpenInWorkbookRequest`, taken here while
 *   the request's project is shown and a workspace exists.
 * - **The body** is the workbook, given the last request and `onTab`, or a book's Takeoff template,
 *   company-wide, for a project's Set up (WB71).
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  projectTakeoffParam,
  setProjectTakeoffParam,
  subscribeProjectTakeoff,
} from '../../shell/project-routes'
import { takeoffPorts } from '../../takeoff/contract/ports'
import { TakeoffWorkbook } from '../../takeoff/takeoff-workbook'
import { TakeoffTemplateTile } from '../../takeoff/template-tile'
import {
  decodeProjectTakeoff,
  encodeProjectTakeoff,
  onOpenInWorkbookRequest,
  type OpenInWorkbookRequest,
  TAKEOFF_LABEL,
  TAKEOFF_TILE_KIND,
  type TakeoffTabRef,
  type TakeoffTileTarget,
  takeOpenInWorkbookRequest,
} from '../../takeoff/contract/tile'
import { type PdfWorkspaceState, takeoffTileTarget } from '../workspace/contracts'
import type { PdfWorkspaceOperations } from '../workspace/use-pdf-workspace'

const SUMMARY: TakeoffTabRef = { kind: 'summary' }

/** The tile of `projectId` in `workspace`, with its presentation's id. */
function openTile(workspace: PdfWorkspaceState | null, projectId: string | null) {
  if (!workspace || !projectId) return null
  for (const presentation of Object.values(workspace.presentations)) {
    const target = takeoffTileTarget(presentation)
    if (target?.projectId === projectId) return { id: presentation.id, target }
  }
  return null
}

/** The tile's body: the workbook (`src/takeoff/takeoff-workbook.tsx`). */
function TakeoffTile({
  target,
  request,
  onTab,
}: {
  target: TakeoffTileTarget
  /** The request that opened it, for its element, rows and bid. */
  request: OpenInWorkbookRequest | null
  /** Shows another tab of the workbook. */
  onTab: (tab: TakeoffTabRef) => void
}) {
  const { tab } = target
  return (
    <div className="relative box-border h-full w-full" data-pdf-takeoff-tile={target.projectId}>
      {tab.kind === 'template' ? (
        <TakeoffTemplateTile
          projectId={target.projectId}
          bookId={tab.bookId}
          onBack={() => onTab(SUMMARY)}
        />
      ) : (
        <TakeoffWorkbook projectId={target.projectId} tab={tab} request={request} onTab={onTab} />
      )}
    </div>
  )
}

/** The element and table labels of project `projectId`, from the reader, by id. */
function useTakeoffLabels(projectId: string | null): ReadonlyMap<string, string> {
  const [labels, setLabels] = useState<ReadonlyMap<string, string>>(new Map())
  useEffect(() => {
    if (!projectId) return
    let current = true
    let unsubscribe = () => {}
    void takeoffPorts().then(({ reader }) => {
      if (!current) return
      const ask = () =>
        void reader.summary(projectId).then((summary) => {
          if (!current || !('elements' in summary)) return
          const rows = [...summary.elements, ...summary.tables]
          setLabels(new Map(rows.map((row) => [row.id, row.label])))
        })
      unsubscribe = reader.subscribe(projectId, ask)
      ask()
    })
    return () => {
      current = false
      unsubscribe()
    }
  }, [projectId])
  return labels
}

/** The tile of the shown project `projectId`: what `pdf-app.tsx` hooks in. */
export function useTakeoffTile(
  workspace: PdfWorkspaceState | null,
  operations: PdfWorkspaceOperations,
  projectId: string | null,
) {
  const labels = useTakeoffLabels(projectId)
  const [request, setRequest] = useState<OpenInWorkbookRequest | null>(null)
  const tile = openTile(workspace, projectId)
  const latest = useRef(tile)
  latest.current = tile
  const hasWorkspace = !!workspace

  const open = useCallback(
    (project: string, tab?: TakeoffTabRef, newTile?: boolean) =>
      operations.openTakeoffTile(
        {
          kind: TAKEOFF_TILE_KIND,
          projectId: project,
          tab: tab ?? latest.current?.target.tab ?? SUMMARY,
        },
        newTile,
      ),
    [operations],
  )

  useEffect(() => {
    if (!projectId || !hasWorkspace) return
    const take = () => {
      const asked = takeOpenInWorkbookRequest(projectId)
      if (!asked) return
      setRequest(asked)
      open(projectId, asked.tab, asked.beside)
    }
    take()
    return onOpenInWorkbookRequest(() => queueMicrotask(take))
  }, [projectId, hasWorkspace, open])

  // The address and the tile: the side that differs from the last agreed value moved.
  const readParam = useCallback(
    () => (projectId ? projectTakeoffParam(projectId) : ''),
    [projectId],
  )
  const param = useSyncExternalStore(subscribeProjectTakeoff, readParam, readParam)
  const shown = tile ? encodeProjectTakeoff({ tab: tile.target.tab }) : ''
  const agreed = useRef<{ projectId: string; value: string } | null>(null)
  useEffect(() => {
    if (!projectId) return
    const last = agreed.current?.projectId === projectId ? agreed.current.value : null
    if (!hasWorkspace) {
      // The tile was the last tab (tile close, TC2): it closed with the workspace.
      if (last && param === last) {
        agreed.current = { projectId, value: '' }
        setProjectTakeoffParam(projectId, '')
      }
      return
    }
    agreed.current = { projectId, value: param }
    if (shown === param) return
    if (param !== last) {
      const asked = decodeProjectTakeoff(param)
      if (asked) open(projectId, asked.tab)
      else if (latest.current) operations.closePresentation(latest.current.id)
    } else {
      setProjectTakeoffParam(projectId, shown)
      agreed.current = { projectId, value: shown }
    }
  }, [projectId, hasWorkspace, param, shown, open, operations])

  return {
    /** The View entry's; null outside a project (WB2). */
    action: projectId ? { isOpen: !!tile, open: () => open(projectId) } : null,
    tabName: (target: TakeoffTileTarget): string => {
      const { tab } = target
      if (tab.kind === 'template') return `${TAKEOFF_LABEL} · Template (company-wide)`
      const label =
        tab.kind === 'summary'
          ? 'Summary'
          : labels.get(tab.kind === 'element' ? tab.elementId : tab.tableId)
      return label ? `${TAKEOFF_LABEL} · ${label}` : TAKEOFF_LABEL
    },
    render: (target: TakeoffTileTarget) => (
      <TakeoffTile target={target} request={request} onTab={(tab) => open(target.projectId, tab)} />
    ),
  }
}
