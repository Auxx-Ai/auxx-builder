/**
 * The Library's "Can't open" group: at the top of the listing, one row per stored entry this build
 * cannot open, of any kind (name, reason in words, date saved), with Download (the stored JSON as
 * it is) and Delete, and Delete all in its header. Delete is permanent and asks first; such an
 * entry skips Trash. Renders nothing when there is none. The reading, downloading and deleting are
 * `unreadable.ts`'s.
 */
import { CircleAlert, Download, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { releaseUnusedStorageWhenIdle } from '../../persistence/asset-release'
import type { Platform } from '../../platform/platform'
import { modifiedText } from '../cloud-library'
import { Button } from '../components/button'
import { toast } from '../components/sonner'
import type { useConfirm } from '../hooks/use-confirm'
import {
  deleteUnreadableRows,
  readUnreadable,
  UNREADABLE_REASON_TEXT,
  unreadableDeleteConfirmation,
  unreadableFileName,
  unreadableJson,
  type UnreadableRow,
  type UnreadableSources,
} from './unreadable'

type Confirm = ReturnType<typeof useConfirm>[0]

/** The sources of `platform`: its library, its design library once loaded, the pattern library. */
export function unreadableSources(
  platform: Pick<Platform, 'library' | 'loadedDesignLibrary'>,
): UnreadableSources {
  return {
    library: platform.library,
    designs: platform.loadedDesignLibrary?.() ?? null,
    // Loaded on demand: the pattern library's validation is the building model's.
    patterns: () =>
      import('../../persistence/pattern-library-store').then((module) =>
        module.patternLibraryStore(),
      ),
  }
}

/** Saves `row`'s stored JSON through the platform's file host; false when it is gone or canceled. */
export async function downloadUnreadable(
  platform: Pick<Platform, 'files'>,
  sources: UnreadableSources,
  row: UnreadableRow,
): Promise<boolean> {
  const json = await unreadableJson(sources, row)
  if (json === null) return false
  return platform.files.saveFile(
    new TextEncoder().encode(json),
    unreadableFileName(row),
    'application/json',
  )
}

export interface UnreadableGroupProps {
  platform: Pick<Platform, 'library' | 'loadedDesignLibrary' | 'files' | 'assets' | 'projectSheets'>
  /** Read again whenever it changes (the listing's entries). */
  refreshKey: unknown
  confirm: Confirm
  disabled?: boolean
}

export function UnreadableGroup({ platform, refreshKey, confirm, disabled }: UnreadableGroupProps) {
  const [rows, setRows] = useState<readonly UnreadableRow[]>([])
  const [reads, setReads] = useState(0)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let current = true
    void readUnreadable(unreadableSources(platform)).then((next) => {
      if (current) setRows(next)
    })
    return () => {
      current = false
    }
  }, [platform, refreshKey, reads])
  if (!rows.length) return null
  const sources = unreadableSources(platform)
  const remove = async (targets: readonly UnreadableRow[]) => {
    if (!targets.length) return
    const accepted = await confirm({ ...unreadableDeleteConfirmation(targets), destructive: true })
    if (accepted !== true) return
    setBusy(true)
    try {
      await deleteUnreadableRows(sources, targets)
      // The files they named are freed by the release scan, as after a permanent delete.
      releaseUnusedStorageWhenIdle(platform.library, platform.assets, platform.projectSheets)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
      setReads((n) => n + 1)
    }
  }
  const download = (row: UnreadableRow) =>
    void downloadUnreadable(platform, sources, row).catch((error: unknown) =>
      toast.error(error instanceof Error ? error.message : String(error)),
    )
  const off = disabled || busy
  return (
    <section
      className="mb-2 rounded-lg border border-amber-500/30 bg-amber-500/5"
      aria-label="Can't open"
      data-library-unreadable=""
      data-library-unreadable-count={rows.length}
    >
      <div className="flex h-7 items-center gap-1.5 pr-1 pl-2 text-xs font-medium">
        <CircleAlert className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
        <span>Can't open</span>
        <span className="text-muted-foreground tabular-nums">{rows.length}</span>
        <Button
          variant="destructive-ghost"
          size="xs"
          className="ml-auto"
          disabled={off}
          data-library-unreadable-delete-all=""
          onClick={() => void remove(rows)}
        >
          <Trash2 /> Delete all
        </Button>
      </div>
      <ul className="pb-1">
        {rows.map((row) => (
          <li
            key={`${row.source}:${row.id}`}
            className="flex h-7 items-center gap-2 pr-1 pl-7 text-xs"
            data-library-unreadable-row={row.id}
            data-library-unreadable-reason={row.reason}
          >
            <span className="min-w-0 truncate">{row.name}</span>
            <span className="shrink-0 text-muted-foreground">
              {UNREADABLE_REASON_TEXT[row.reason]}
            </span>
            {row.savedAt && (
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {modifiedText(row.savedAt)}
              </span>
            )}
            <span className="ml-auto flex shrink-0 items-center gap-0.5">
              <Button
                variant="ghost"
                size="xs"
                disabled={off}
                data-library-unreadable-download={row.id}
                onClick={() => download(row)}
              >
                <Download /> Download
              </Button>
              <Button
                variant="destructive-ghost"
                size="xs"
                disabled={off}
                data-library-unreadable-delete={row.id}
                onClick={() => void remove([row])}
              >
                <Trash2 /> Delete
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
