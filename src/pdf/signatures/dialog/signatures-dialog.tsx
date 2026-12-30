/**
 * Markup › Signatures… and the Signature tool's "Edit signatures…", in the Design library layout:
 * the saved signatures of this browser as sidebar rows (each its name, "initials" where it has
 * initials), the selected one's page as the pane, no drill. **+ New signature**, **Import…** and
 * **Export…** (every signature, to a `.auxxsign` file) at the sidebar's foot; a row's ⋯ (on hover,
 * and at a right-click) holds Duplicate, Rename (in the pane header), Export… and Delete. A new
 * signature is a row of its own, "New signature", until it has a name and a mark; leaving it
 * unsaved drops it. The footer holds the date format the Signature tool writes and Done. Every
 * change is saved at once. The pane header starts with **Signatures**, the dialog's name (TD15): a
 * click clears the selection, and with nothing selected the pane shows an empty template (TD16,
 * `EmptySection`): "Choose a signature", or "No signatures yet" with New signature while the book
 * is empty.
 *
 * The signatures are per browser, not document data (`../store`), so the dialog needs no document
 * and its edits are no commands: Delete asks first, and Import asks before it replaces a saved
 * signature. A signature made here is a picture, never a digital signature.
 *
 * Mounted once in `PdfApp` with `open`, the `request` it was opened with and `armOnDone` (opened
 * by the Signature tool); `onClose` closes it and, with a result, arms the tool with that signature
 * and mark. Opened by `SI` with no signature saved, `request={{ kind: 'new' }}` and `armOnDone`
 * (G2).
 */
import { Copy, Download, FileUp, Plus, Signature, TextCursorInput, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { usePlatform } from '../../../platform/platform-context'
import { Button } from '../../../ui/components/button'
import { EmptySection } from '../../../ui/components/section'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../ui/components/select'
import { TooltipProvider } from '../../../ui/components/tooltip'
import {
  DialogSidebar,
  type DialogSidebarItem,
  DialogSidebarPane,
  type DialogSidebarProps,
} from '../../../ui/dialog-sidebar'
import { DialogSidebarNarrow } from '../../../ui/dialog-sidebar-phone'
import { DocumentDialog } from '../../../ui/document-dialog-parts'
import { useConfirm } from '../../../ui/hooks/use-confirm'
import { useRowRename } from '../../../ui/rename-input'
import type { RowMenuEntry } from '../../../ui/row-menu'
import type { PdfSignatureMarkRole } from '../../model/stamp'
import { pdfAuthorStore } from '../../settings/author'
import {
  duplicateSignature,
  findSignature,
  newSignatureId,
  removeSignature,
  renameSignature,
} from '../book'
import {
  importConflicts,
  mergeImportedSignatures,
  PDF_SIGNATURES_FILE_MIME,
  parseSignaturesFile,
  SIGNATURES_FILE_EXPORT_NOTE,
  SIGNATURES_FILE_EXTENSION,
  signaturesFileName,
  signaturesFileText,
} from '../file'
import type { PdfSignature } from '../model'
import {
  dateFormatOptions,
  type PdfSignatureDateFormat,
  type PdfSignaturePreferencesStore,
  pdfSignaturePreferences,
  usePdfSignaturePreferences,
} from '../preferences'
import { pdfSignatureStore, type SignatureStore, useSignatures } from '../store'
import {
  importReplaceQuestion,
  importSummary,
  NEW_SIGNATURE_LABEL,
  type SignatureSidebarRow,
  shownSignatureRow,
  signatureAfterDelete,
  signatureSidebarRows,
} from './model'
import { DialogFooterBar, TabOnlyNote } from './parts'
import { SignaturePage, type SignaturePageHandle } from './signature-page'

/** What the dialog opens on. */
export type PdfSignaturesDialogRequest =
  /** The saved signatures, the first one selected. */
  | { kind: 'list' }
  /** A new signature. */
  | { kind: 'new' }
  /** A saved signature (the first one when it is gone), on `mark` (default: the signature). */
  | { kind: 'edit'; signatureId: string; mark?: PdfSignatureMarkRole }

/** The signature Done was pressed on, and the mark that was on show. */
export interface PdfSignaturesDialogResult {
  signatureId: string
  mark: PdfSignatureMarkRole
}

export interface PdfSignaturesDialogProps {
  open: boolean
  /** Read when the dialog opens. */
  request: PdfSignaturesDialogRequest
  /**
   * Opened by the Signature tool: Done with a saved signature selected answers that signature, so
   * the app arms the tool with it. Otherwise, and for Escape and the close button, `onClose` gets
   * null.
   */
  armOnDone: boolean
  onClose: (result: PdfSignaturesDialogResult | null) => void
  /** The signatures (default: this browser's). */
  store?: SignatureStore
  /** The signature preferences holding the date format (default: this browser's). */
  preferences?: PdfSignaturePreferencesStore
}

const DESCRIPTION =
  'The signatures saved in this browser. A signature is a picture placed on a page; it does not certify the document.'

const NOT_READ = 'This file could not be read.'

export function PdfSignaturesDialog(props: PdfSignaturesDialogProps) {
  return (
    <DocumentDialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onClose(null)
      }}
      title="Signatures"
      description={DESCRIPTION}
      size="3xl"
    >
      {props.open && <SignaturesBody {...props} />}
    </DocumentDialog>
  )
}

/** The row checked and the mark its page opens on. */
interface Checked {
  id: string | null
  mark: PdfSignatureMarkRole
}

function SignaturesBody({
  request,
  armOnDone,
  onClose,
  store = pdfSignatureStore(),
  preferences = pdfSignaturePreferences(),
}: PdfSignaturesDialogProps) {
  const book = useSignatures(store)
  const { dateFormat } = usePdfSignaturePreferences(preferences)
  const { files } = usePlatform()
  const [confirm, ConfirmDialog] = useConfirm()
  // The new signature being made: a row of its own until the book has it.
  const [pendingId, setPendingId] = useState<string | null>(() =>
    request.kind === 'new' ? newSignatureId() : null,
  )
  const [checked, setChecked] = useState<Checked>(() => {
    if (request.kind === 'new') return { id: pendingId, mark: 'signature' }
    if (request.kind === 'edit' && findSignature(store.get(), request.signatureId))
      return { id: request.signatureId, mark: request.mark ?? 'signature' }
    return { id: store.get().signatures[0]?.id ?? null, mark: 'signature' }
  })
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const say = (message: { error?: string; status?: string }) => {
    setError(message.error ?? null)
    setStatus(message.status ?? null)
  }
  const page = useRef<SignaturePageHandle | null>(null)

  const rows = signatureSidebarRows(book, pendingId)
  const shown = shownSignatureRow(rows, checked.id)
  const saved = shown ? findSignature(book, shown.id) : null

  const choose = (id: string | null) => {
    // Leaving the new signature before it is saved drops its row.
    if (pendingId && id !== pendingId && !findSignature(store.get(), pendingId)) setPendingId(null)
    setChecked({ id, mark: 'signature' })
  }
  const startNew = () => {
    const id = newSignatureId()
    say({})
    setPendingId(id)
    setChecked({ id, mark: 'signature' })
  }

  // The checked signature is renamed through its page's draft, so a typed mark that follows the
  // name follows it.
  const rename = useRowRename((id, name) => {
    if (id === shown?.id && page.current) page.current.rename(name)
    else store.update((current) => renameSignature(current, id, name))
    return null
  })

  const remove = async (signature: PdfSignature) => {
    const accepted = await confirm({
      title: `Delete ${signature.name}?`,
      description:
        'This removes the saved signature from this browser and cannot be undone. Signatures already placed on pages stay.',
      confirmText: 'Delete',
      destructive: true,
    })
    if (accepted !== true) return
    say({})
    if (signature.id === shown?.id) choose(signatureAfterDelete(rows, signature.id))
    store.update((current) => removeSignature(current, signature.id))
  }

  const exportFile = async (signatures: readonly PdfSignature[]) => {
    if (!signatures.length) return
    const accepted = await confirm({
      title: signatures.length === 1 ? `Export ${signatures[0].name}` : 'Export signatures',
      description: SIGNATURES_FILE_EXPORT_NOTE,
      confirmText: 'Export',
    })
    if (accepted !== true) return
    say({})
    await files.saveFile(
      new TextEncoder().encode(signaturesFileText(signatures)),
      signaturesFileName(signatures),
      PDF_SIGNATURES_FILE_MIME,
    )
  }

  const importFile = async () => {
    const [file] = await files.pickFiles(`${SIGNATURES_FILE_EXTENSION},${PDF_SIGNATURES_FILE_MIME}`)
    if (!file) return
    let text: string
    try {
      text = await file.text()
    } catch {
      return say({ error: NOT_READ })
    }
    const read = parseSignaturesFile(text)
    if ('refusal' in read) return say({ error: read.refusal })
    // A signature the book has is replaced only after the question, which lists them.
    const conflicts = importConflicts(store.get(), read.signatures)
    let replaceIds: string[] = []
    if (conflicts.length) {
      const question = importReplaceQuestion(conflicts)
      const answer = await confirm({
        title: question.title,
        description: question.description,
        confirmText: question.confirmText,
        alternateText: question.alternateText,
      })
      if (answer === false) return
      if (answer === true) replaceIds = question.replaceIds
    }
    const before = new Set(store.get().signatures.map((signature) => signature.id))
    const added = read.signatures.filter((signature) => !before.has(signature.id))
    store.update((current) => mergeImportedSignatures(current, read.signatures, replaceIds))
    // With nothing on show, the first signature that came in.
    if (!shown && added[0]) choose(added[0].id)
    say({
      status: importSummary(added.length, replaceIds.length, conflicts.length - replaceIds.length),
    })
  }

  const done = () => {
    if (!shown) return onClose(null)
    const result = page.current?.done()
    if (!result) return
    onClose(
      armOnDone && result.signature
        ? { signatureId: result.signature.id, mark: result.mark }
        : null,
    )
  }

  const rowMenu = (row: SignatureSidebarRow): RowMenuEntry[] => {
    const signature = findSignature(book, row.id)
    if (!signature)
      return [
        {
          label: 'Discard',
          icon: <Trash2 />,
          destructive: true,
          onSelect: () => {
            setPendingId(null)
            if (row.id === shown?.id)
              setChecked({ id: signatureAfterDelete(rows, row.id), mark: 'signature' })
          },
        },
      ]
    return [
      {
        label: 'Duplicate',
        icon: <Copy />,
        onSelect: () => {
          say({})
          let copy = null as string | null
          store.update((current) =>
            duplicateSignature(current, row.id, { onAdded: (id) => (copy = id) }),
          )
          if (copy) choose(copy)
        },
      },
      {
        label: 'Rename',
        icon: <TextCursorInput />,
        takesFocus: true,
        onSelect: () => {
          if (row.id !== shown?.id) choose(row.id)
          rename.start(row.id, signature.name)
        },
      },
      {
        label: 'Export…',
        icon: <Download />,
        onSelect: () => void exportFile([signature]),
      },
      {
        label: 'Delete',
        icon: <Trash2 />,
        destructive: true,
        onSelect: () => void remove(signature),
      },
    ]
  }

  const items: DialogSidebarItem<string>[] = rows.map((row) => ({
    value: row.id,
    label: row.name,
    icon: <Signature aria-hidden="true" />,
    secondary: row.unsaved ? 'unsaved' : row.initials ? 'initials' : undefined,
    data: { 'data-signature-row': row.unsaved ? 'new' : 'saved' },
    menu: { label: `Signature actions ${row.name}`, entries: rowMenu(row) },
  }))

  const renaming = shown ? rename.row(shown.id, `Rename ${shown.name}`) : null
  // `Signatures › Ann Lee` (TD15): the name, or its rename field, after the dialog's name.
  const header = shown
    ? (renaming?.titleContent ?? (
        <span className="truncate font-medium" data-testid="signature-heading">
          {saved?.name ?? NEW_SIGNATURE_LABEL}
        </span>
      ))
    : undefined

  const addAction: DialogSidebarProps<string>['addAction'] = [
    {
      label: 'New signature',
      onClick: startNew,
      data: { 'data-testid': 'signature-new' },
    },
    {
      label: 'Import…',
      icon: <FileUp />,
      onClick: () => void importFile(),
      data: { 'data-testid': 'signatures-import' },
    },
    {
      label: 'Export…',
      icon: <Download />,
      disabled: !book.signatures.length,
      onClick: () => void exportFile(store.get().signatures),
      data: { 'data-testid': 'signatures-export' },
    },
  ]
  return (
    <TooltipProvider>
      <DialogSidebarPane
        resizeId="pdf-signatures"
        className="h-[min(70vh,34rem)]"
        sidebar={
          <DialogSidebar
            aria-label="Signatures"
            items={items}
            value={shown?.id ?? ''}
            onValueChange={choose}
            addAction={addAction}
          />
        }
        narrowSidebar={
          // With nothing selected too (the root crumb), so a signature can still be chosen.
          <DialogSidebarNarrow
            aria-label="Signature"
            items={items}
            value={shown?.id ?? ''}
            onValueChange={choose}
            addAction={addAction}
          />
        }
        header={header}
        rootCrumb={{ label: 'Signatures', onClick: () => choose(null) }}
        actions={renaming?.actions}
        contentClassName="px-4 py-3"
      >
        {shown ? (
          <SignaturePage
            key={shown.id}
            store={store}
            signatureId={shown.id}
            authorName={pdfAuthorStore().getSnapshot().name}
            initialMark={shown.id === checked.id ? checked.mark : 'signature'}
            handle={page}
          />
        ) : (
          // TD16: the empty template; with no signature saved, the way to make one.
          <div className="flex flex-col items-center gap-3">
            {rows.length ? (
              <EmptySection
                className="w-full"
                icon={<Signature />}
                title="Choose a signature"
                description="Pick one on the left to edit it, or make a new one."
              />
            ) : (
              <EmptySection
                className="w-full"
                icon={<Signature />}
                title={<span data-testid="signatures-empty">No signatures yet</span>}
                description="Make one to place it on a page."
              />
            )}
            <Button
              variant="outline"
              size="sm"
              data-testid="signatures-empty-new"
              onClick={startNew}
            >
              <Plus />
              New signature
            </Button>
            <TabOnlyNote store={store} />
          </div>
        )}
      </DialogSidebarPane>
      <DialogFooterBar>
        <span className="shrink-0 text-xs text-muted-foreground">Date</span>
        <Select
          value={dateFormat}
          onValueChange={(next) =>
            preferences.update({ dateFormat: next as PdfSignatureDateFormat })
          }
        >
          <SelectTrigger
            size="sm"
            aria-label="Date format"
            title="How the Signature tool writes the date under a placed signature, in this browser."
            className="w-40"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {dateFormatOptions().map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="min-w-0 flex-1 text-left text-xs">
          {error ? (
            <p role="alert" className="error m-0 truncate">
              {error}
            </p>
          ) : (
            status && (
              <p role="status" className="muted m-0 truncate">
                {status}
              </p>
            )
          )}
        </div>
        <Button variant="ghost" size="sm" data-testid="signatures-done" onClick={done}>
          Done
        </Button>
      </DialogFooterBar>
      {ConfirmDialog()}
    </TooltipProvider>
  )
}
