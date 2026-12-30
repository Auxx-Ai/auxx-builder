/**
 * Which workspace and tile the maximize key acts on. A key event carries no position, so the
 * pointer's element is tracked in every app window, and a shown `WorkspaceLayout` registers here.
 * Module-level on purpose: tile windows are other documents of the same page, and the apps' action
 * tables hold no workspace.
 */
import { useEffect, useRef } from 'react'
import { listenAppWindows } from '../../../app-windows/listen'
import { useAppShown } from '../../app-visibility'
import type { WorkspaceOperations, WorkspaceState } from '../../workspace/contracts'
import { tileMaximizeChange } from '../../workspace/tile-maximize'

interface TileKeyHost {
  readonly state: WorkspaceState<unknown>
  readonly operations: Pick<WorkspaceOperations, 'activate' | 'maximize'>
}

const hosts: { readonly current: TileKeyHost }[] = []
let pointer: Element | null = null
let stopTracking: (() => void) | null = null

function addHost(host: { readonly current: TileKeyHost }): () => void {
  hosts.push(host)
  if (!stopTracking) {
    const onPointer = (event: Event) => {
      const target = event.target as Partial<Element> | null
      pointer = target?.closest ? (target as Element) : null
    }
    const options = { capture: true, passive: true }
    const stops = [
      listenAppWindows('window', 'pointermove', onPointer, options),
      listenAppWindows('window', 'pointerdown', onPointer, options),
    ]
    stopTracking = () => {
      for (const stop of stops) stop()
    }
  }
  return () => {
    hosts.splice(hosts.indexOf(host), 1)
    if (hosts.length) return
    stopTracking?.()
    stopTracking = null
    pointer = null
  }
}

/** Offers a layout's workspace to the maximize key while its app is shown. */
export function useTileMaximizeKeyHost(host: TileKeyHost): void {
  const latest = useRef(host)
  latest.current = host
  const shown = useAppShown()
  useEffect(() => (shown ? addHost(latest) : undefined), [shown])
}

/** Runs the maximize key; false when it had nothing to act on. */
export function toggleTileMaximize(): boolean {
  const pointerTileId = pointer?.isConnected
    ? (pointer.closest('.workspace-tile[data-tile-id]')?.getAttribute('data-tile-id') ?? null)
    : null
  const host =
    hosts.find(({ current }) => current.state.tiles.some(({ id }) => id === pointerTileId)) ??
    hosts.at(-1)
  if (!host) return false
  const { state, operations } = host.current
  const change = tileMaximizeChange(state, pointerTileId)
  if (!change) return false
  const windowId = change.windowId ?? undefined
  if (change.kind === 'restore') operations.maximize(null, windowId)
  else {
    const tile = state.tiles.find(({ id }) => id === change.tileId)
    if (tile) operations.activate(tile.displayedPresentationId, 'header')
    operations.maximize(change.tileId, windowId)
  }
  return true
}
