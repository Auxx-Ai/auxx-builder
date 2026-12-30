/**
 * The Clear downloaded sheets row of Project settings › General, under Saved in, on workspace
 * projects only. The size is read when the page opens, nothing clears by itself, and the toast says
 * what was freed and kept. Without the synced storage, or for a project with no link, there is no
 * row.
 */
import { HardDriveDownload } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { formatBytes } from '../persistence/asset-store'
import {
  clearDownloadedSheets,
  clearedSheetsMessage,
  keptSheetsMessage,
  previewDownloadedSheets,
} from '../persistence/clear-downloaded-sheets'
import type { ClearedSheets } from '../persistence/project-sheet-storage'
import { usePlatformLibrary, useProjectSheetStorage } from '../platform/platform-context'
import { Button } from './components/button'
import { toast } from './components/sonner'
import { FieldPanelRow } from './field-panel'
import { useConfirm } from './hooks/use-confirm'

export function ClearDownloadedSheetsRow({ projectId }: { projectId: string }) {
  const storage = useProjectSheetStorage()
  const library = usePlatformLibrary()
  const [confirm, ConfirmDialog] = useConfirm()
  /** `loading` until the size has been read; null: nothing to clear here, so no row. */
  const [preview, setPreview] = useState<ClearedSheets | null | 'loading'>('loading')
  const [running, setRunning] = useState(false)

  const read = useCallback(async () => {
    if (!storage || !library) return null
    return previewDownloadedSheets(library, storage, projectId).catch(() => null)
  }, [storage, library, projectId])

  useEffect(() => {
    let stale = false
    void read().then((next) => {
      if (!stale) setPreview(next)
    })
    return () => {
      stale = true
    }
  }, [read])

  if (!storage?.clearDownloadedSheets || !library || preview === null) return null
  const known = preview === 'loading' ? null : preview
  const freed = known?.freed.bytes ?? 0
  const kept = known && keptSheetsMessage(known)

  const run = async () => {
    const ok = await confirm({
      title: 'Clear downloaded sheets?',
      description: `This frees ${formatBytes(freed)} on this device. The sheets download again when opened, which needs a connection. Markups, takeoff and totals stay.`,
      confirmText: 'Clear',
    })
    if (!ok) return
    setRunning(true)
    try {
      const cleared = await clearDownloadedSheets(library, storage, projectId)
      if (cleared) toast.success(clearedSheetsMessage(cleared))
    } catch {
      toast.error('The downloaded sheets could not be cleared. Nothing was removed.')
    } finally {
      setPreview(await read())
      setRunning(false)
    }
  }

  return (
    <FieldPanelRow title="On this device">
      <div
        className="flex w-full min-w-0 items-center gap-2"
        data-testid="project-clear-downloaded-sheets"
      >
        <Button
          variant="ghost"
          size="xs"
          className="shrink-0"
          disabled={running || !known?.freed.files}
          onClick={() => void run()}
        >
          <HardDriveDownload />
          {freed ? `Clear downloaded sheets (${formatBytes(freed)})` : 'Clear downloaded sheets'}
        </Button>
        {kept && <span className="min-w-0 truncate text-xs text-muted-foreground">{kept}</span>}
      </div>
      {ConfirmDialog()}
    </FieldPanelRow>
  )
}
