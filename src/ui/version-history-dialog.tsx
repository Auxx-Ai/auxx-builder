/**
 * Version history of a cloud document (cloud-backend.md's "version history UI" Later row), opened
 * from the document's row menu in the library: its kept revisions newest first, the person's and
 * the agents' (`version-history.ts`), each with Restore for members (a new revision with that body,
 * this browser's working copy reloaded; confirmed). Viewers read only. Open read only (follow-ups
 * after #661), for designs, PDFs, estimates and cost books and for viewers too: the revision as a
 * local copy linked to nothing, opened by its app view only
 * (`CloudDocuments.openRevisionReadOnly`). Delete old versions (members): every version but the
 * latest, confirmed, to free cloud storage. `VersionHistoryPage` is the same history drilled into
 * from Account settings › AI agents' Recent work instead of a dialog.
 */
import { Bot, Eye, RotateCcw, Trash2, User } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type {
  CloudDocuments,
  CloudOrganizationListing,
  CloudRevisionMeta as RevisionMeta,
  LocalDocumentRef,
} from '../platform/platform'
import { Button } from './components/button'
import { DialogNav } from './components/dialog-nav'
import { toast } from './components/sonner'
import { TreeRow } from './components/tree-row'
import { Kbd } from './components/kbd'
import { ScrollArea } from './components/scroll-area'
// The frame only: the PDF app's library opens this too (no design model).
import { DialogActions, EditorDialog } from './editor-dialog-frame'
import { useConfirm } from './hooks/use-confirm'
import { cn } from './lib/utils'
import { versionHistoryRows } from './version-history'

/** The document as the history names it (a listing's row, or Settings › AI agents' work). */
type HistoryDocument = Pick<CloudOrganizationListing['documents'][number], 'id' | 'name'> &
  Partial<Pick<CloudOrganizationListing['documents'][number], 'kind'>>

/** The kinds a revision opens read only (each app's own view-only mode). */
const READ_ONLY_KINDS: ReadonlySet<string> = new Set(['design', 'pdf', 'estimate', 'cost-book'])

interface VersionHistoryProps {
  cloud: CloudDocuments
  orgId: string
  document: HistoryDocument
  canWrite: boolean
  /** After a restore: the app reloads the document if it shows it. */
  onRestored?: (documentId: string) => void
  /** Opens the read-only copy of a revision (its app's route); absent: no Open read only. */
  onOpenReadOnly?: (copy: LocalDocumentRef) => void
}

/** The kept revisions with Open read only, Restore and Delete old versions, for the dialog and the page. */
function useVersionHistory({
  cloud,
  orgId,
  document,
  canWrite,
  onRestored,
  onOpenReadOnly,
}: VersionHistoryProps) {
  const [revisions, setRevisions] = useState<RevisionMeta[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const [confirm, ConfirmDialog] = useConfirm()
  const load = useCallback(async () => {
    try {
      setRevisions((await cloud.versionHistory?.(orgId, document.id)) ?? [])
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [cloud, orgId, document.id])
  useEffect(() => {
    void load()
  }, [load])
  const rows = revisions
    ? versionHistoryRows(revisions, {
        currentRevision: revisions[0]?.revision ?? null,
        canWrite: canWrite && !!cloud.restoreVersion,
      })
    : null
  const canOpenReadOnly =
    !!onOpenReadOnly &&
    !!cloud.openRevisionReadOnly &&
    (!document.kind || READ_ONLY_KINDS.has(document.kind))
  const openReadOnly = async (revision: number) => {
    if (!cloud.openRevisionReadOnly || !onOpenReadOnly) return
    setBusy(revision)
    setError(null)
    try {
      onOpenReadOnly(await cloud.openRevisionReadOnly(orgId, document.id, revision))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }
  const olderCount = revisions ? Math.max(0, revisions.length - 1) : 0
  const canDeleteOld = canWrite && !!cloud.deleteOldVersions && olderCount > 0
  /** Delete old versions: all but the latest, confirmed. */
  const deleteOld = async () => {
    const accepted = await confirm({
      title: 'Delete old versions?',
      description: `“${document.name}” keeps only its latest version (and the version an agent’s latest edits started from). The ${olderCount} older version${olderCount === 1 ? '' : 's'} can no longer be opened or restored. This cannot be undone.`,
      confirmText: 'Delete old versions',
      destructive: true,
    })
    if (accepted !== true || !cloud.deleteOldVersions) return
    setBusy(-1)
    setError(null)
    try {
      const freed = await cloud.deleteOldVersions(orgId, document.id)
      toast.success(
        freed.deletedRevisions
          ? `Deleted ${freed.deletedRevisions} old version${freed.deletedRevisions === 1 ? '' : 's'} of “${document.name}”.`
          : `“${document.name}” has no old versions to delete.`,
      )
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }
  const restore = async (revision: number) => {
    const accepted = await confirm({
      title: `Restore revision ${revision}?`,
      description: `“${document.name}” is saved again with revision ${revision}’s content, as a new revision. The newer revisions stay in the history.`,
      confirmText: 'Restore',
    })
    if (accepted !== true || !cloud.restoreVersion) return
    setBusy(revision)
    setError(null)
    try {
      await cloud.restoreVersion(orgId, document.id, revision)
      toast.success(`Restored revision ${revision} of “${document.name}”.`)
      onRestored?.(document.id)
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }
  return {
    rows,
    error,
    busy,
    canOpenReadOnly,
    canDeleteOld,
    openReadOnly,
    restore,
    deleteOld,
    ConfirmDialog,
  }
}

/** The revisions newest first, each with Open read only and Restore where allowed. */
function VersionHistoryRows({ history }: { history: ReturnType<typeof useVersionHistory> }) {
  const { rows, error, busy, canOpenReadOnly, openReadOnly, restore } = history
  if (rows === null) return !error && <p className="panel-empty">Reading the versions…</p>
  if (rows.length === 0) return <p className="panel-empty">No versions are kept.</p>
  return (
    <div className="flex flex-col py-1" data-testid="version-history">
      {rows.map((row) => (
        <TreeRow
          key={row.key}
          compact
          className="version-history-row"
          title={row.title}
          icon={row.agent ? <Bot aria-label="Agent" /> : <User aria-label="Person" />}
          secondary={[row.current ? 'Current' : null, row.author, row.when]
            .filter(Boolean)
            .join(' · ')}
          secondaryClassName="min-w-0 shrink"
          rowProps={{ 'data-revision': String(row.revision) }}
          actions={
            (canOpenReadOnly && !row.current) || row.canRestore ? (
              <>
                {canOpenReadOnly && !row.current && (
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={busy !== null}
                    aria-label={`Open revision ${row.revision} read only`}
                    onClick={() => void openReadOnly(row.revision)}
                  >
                    <Eye /> Open read only
                  </Button>
                )}
                {row.canRestore && (
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={busy !== null}
                    aria-label={`Restore revision ${row.revision}`}
                    onClick={() => void restore(row.revision)}
                  >
                    <RotateCcw /> Restore
                  </Button>
                )}
              </>
            ) : undefined
          }
        />
      ))}
    </div>
  )
}

/** Delete old versions… for members with older versions. */
function DeleteOldVersionsButton({
  history,
  className,
}: {
  history: ReturnType<typeof useVersionHistory>
  className?: string
}) {
  if (!history.canDeleteOld) return null
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn('text-destructive', className)}
      disabled={history.busy !== null}
      onClick={() => void history.deleteOld()}
    >
      <Trash2 /> Delete old versions…
    </Button>
  )
}

/** The error, or for viewers why there is no Restore. */
function VersionHistoryNote({
  history,
  canWrite,
  className,
}: {
  history: ReturnType<typeof useVersionHistory>
  canWrite: boolean
  className?: string
}) {
  if (history.error)
    return (
      <p role="alert" className={cn('text-xs text-destructive', className)}>
        {history.error}
      </p>
    )
  if (canWrite) return null
  return (
    <p role="status" className={cn('muted', className)}>
      You can read the history but not restore (your role is Viewer).
    </p>
  )
}

export function VersionHistoryDialog({
  onClose,
  ...props
}: VersionHistoryProps & { onClose: () => void }) {
  const history = useVersionHistory(props)
  const { document, canWrite } = props
  return (
    <EditorDialog open onOpenChange={(open) => !open && onClose()} size="md">
      <DialogNav
        title="Version history"
        description={`The saved versions of ${document.name}`}
        heading="Version history"
        crumbs={[{ label: document.name }, { label: 'Version history' }]}
      />
      <ScrollArea
        className="min-h-0 shrink"
        viewportClassName="max-h-[min(60dvh,calc(100dvh-var(--keyboard-inset,0px)-220px))]"
        noFade
      >
        <VersionHistoryRows history={history} />
      </ScrollArea>
      <DialogActions>
        <DeleteOldVersionsButton history={history} className="mr-auto" />
        <VersionHistoryNote history={history} canWrite={canWrite} className="mr-auto" />
        <Button variant="ghost" size="sm" aria-label="Close" onClick={onClose}>
          Close <Kbd shortcut="esc" variant="ghost" size="sm" />
        </Button>
      </DialogActions>
      {history.ConfirmDialog()}
    </EditorDialog>
  )
}

/**
 * The version history as a page drilled into from a settings pane (Account settings › AI agents'
 * Recent work): the same rows, with Delete old versions and the note below them.
 */
export function VersionHistoryPage(props: VersionHistoryProps) {
  const history = useVersionHistory(props)
  return (
    <div className="flex flex-col gap-2" data-testid="version-history-page">
      <VersionHistoryRows history={history} />
      <VersionHistoryNote history={history} canWrite={props.canWrite} />
      <DeleteOldVersionsButton history={history} className="self-start" />
      {history.ConfirmDialog()}
    </div>
  )
}
