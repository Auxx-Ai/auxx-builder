/**
 * Sets › Export set… (PDF-5 plan): the markups (with annotations or flattened, as the PDF export),
 * the members that will be written and those that are not found, then Export with progress per
 * member and Stop. Where it saves (a folder on desktop, one `.zip` on the web) is the app's
 * `onExport` (`export-set.ts`).
 */
import { useEffect, useRef, useState } from 'react'
import { RadioTab, RadioTabItem } from '../../ui/components/radio-tab'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import { type ExportSetMember, type ExportSetMode, exportSetFileNames } from './export-set'

export interface PdfExportSetDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  setName: string
  /** The set's members in set order. */
  members: readonly ExportSetMember[]
  /** Where the files go, for the description: "a folder you choose" or "one .zip file". */
  destination: string
  /**
   * Writes and saves the members; resolves with a refusal, or null once saved (the dialog
   * closes). Rejects with an `AbortError` once `signal` aborts (Stop, or closing the dialog).
   */
  onExport(
    mode: ExportSetMode,
    run: {
      signal: AbortSignal
      onProgress: (done: number, total: number, next: string | null) => void
    },
  ): Promise<string | null>
}

export function PdfExportSetDialog(props: PdfExportSetDialogProps) {
  return (
    <PdfDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title="Export project"
      description={`Write every PDF of ${props.setName} with its markups into ${props.destination}. Links between them keep working.`}
    >
      {props.open && <ExportSetContents {...props} />}
    </PdfDialog>
  )
}

function ExportSetContents({ members, onExport, onOpenChange }: PdfExportSetDialogProps) {
  const [mode, setMode] = useState<ExportSetMode>('annotations')
  const [progress, setProgress] = useState<{ done: number; total: number; next: string | null }>()
  const [error, setError] = useState<string | null>(null)
  const controller = useRef<AbortController | null>(null)
  // Closing the dialog stops a running export.
  useEffect(() => () => controller.current?.abort(), [])
  const running = progress !== undefined
  const names = exportSetFileNames(members)
  const missing = members.filter((member) => !member.documentId)

  const run = async () => {
    const abort = new AbortController()
    controller.current = abort
    setError(null)
    setProgress({ done: 0, total: members.length, next: null })
    try {
      const refusal = await onExport(mode, {
        signal: abort.signal,
        onProgress: (done, total, next) => {
          if (!abort.signal.aborted) setProgress({ done, total, next })
        },
      })
      if (abort.signal.aborted) return
      setProgress(undefined)
      if (refusal) setError(refusal)
      else onOpenChange(false)
    } catch (caught) {
      if (abort.signal.aborted) return
      setProgress(undefined)
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      if (controller.current === abort) controller.current = null
    }
  }
  const stop = () => {
    controller.current?.abort()
    controller.current = null
    setProgress(undefined)
  }

  return (
    <>
      <PdfDialogBody>
        <RadioTab
          size="sm"
          aria-label="Markups"
          className="self-start"
          value={mode}
          onValueChange={(value) => setMode(value as ExportSetMode)}
        >
          <RadioTabItem value="annotations" data-testid="export-set-annotations" disabled={running}>
            With annotations
          </RadioTabItem>
          <RadioTabItem value="flattened" data-testid="export-set-flattened" disabled={running}>
            Flattened
          </RadioTabItem>
        </RadioTab>
        <p className="text-xs text-muted-foreground">
          {mode === 'annotations'
            ? 'Markups stay editable; links between the PDFs open the other file.'
            : 'Markups are drawn into the pages; no links are written.'}
        </p>
        <ul className="flex flex-col gap-0.5 text-sm" data-testid="export-set-files">
          {members.map((member, index) => (
            <li
              // Members are unique by document id; one not found is keyed by its place.
              key={member.documentId ?? `missing-${index}`}
              className="flex min-w-0 items-center gap-2"
            >
              <span className="min-w-0 flex-1 truncate">{member.name || member.fileName}</span>
              <span className="shrink-0 truncate text-xs text-muted-foreground">
                {member.documentId ? names.get(member.documentId) : 'Not found: left out'}
              </span>
            </li>
          ))}
        </ul>
        {missing.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Locate the PDFs not found in the Project panel to include them.
          </p>
        )}
        <p className="text-xs text-muted-foreground" data-export-set-status>
          {progress
            ? progress.next
              ? `Writing ${Math.min(progress.done + 1, progress.total)} of ${progress.total}: ${progress.next}…`
              : 'Saving…'
            : `${names.size} ${names.size === 1 ? 'PDF' : 'PDFs'}`}
        </p>
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        cancelLabel={running ? 'Stop' : 'Cancel'}
        onCancel={running ? stop : () => onOpenChange(false)}
        submitLabel={running ? 'Exporting…' : 'Export'}
        onSubmit={() => void run()}
        submitDisabled={running || names.size === 0}
      />
    </>
  )
}
