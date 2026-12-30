/**
 * The author dialog (PDF-2 brief, decision 9): asked once before the first markup is committed
 * (Cancel marks up as "Guest"). The name is the preference Author name (Settings › Preferences ›
 * PDF markup); the first-markup prompt stays a small dialog of its own: it is a question, not
 * settings. Mounted once by the PDF app.
 */
import { useState } from 'react'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { settingsDialogFieldPanel } from '../../ui/field-panel-presets'
import { MAX_AUTHOR_LENGTH, type PdfAuthorStore, pdfAuthorStore } from './author'
import { usePdfAuthor } from './use-pdf-author'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from './dialog-parts'

const FIRST_MARKUP = {
  title: 'Markup author',
  description:
    'Your name is written on each markup and comment you make in this browser, as Bluebeam and Acrobat show it. Cancel to mark up as Guest.',
} as const

/** WIRING for `P2-m`: mount once in `PdfApp` (with the other surfaces): the first-markup prompt. */
export function PdfAuthorDialogHost({ store = pdfAuthorStore() }: { store?: PdfAuthorStore }) {
  const { name, dialog } = usePdfAuthor(store)
  if (dialog !== 'first-markup') return null
  return <AuthorDialog store={store} initial={name ?? ''} />
}

/** The author's name field of the prompt. */
function AuthorNameRow({
  draft,
  error,
  onDraft,
}: {
  draft: string
  error: string | null
  onDraft: (name: string) => void
}) {
  return (
    <FieldPanelRow title="Name">
      <FieldInputAdapter
        id="pdf-author-name"
        aria-label="Name"
        autoFocus
        maxLength={MAX_AUTHOR_LENGTH}
        autoComplete="name"
        value={draft}
        aria-invalid={!!error || undefined}
        title={error ?? undefined}
        onChange={(event) => onDraft(event.target.value)}
      />
    </FieldPanelRow>
  )
}

function AuthorDialog({ store, initial }: { store: PdfAuthorStore; initial: string }) {
  const [draft, setDraft] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const submit = () => setError(store.submit(draft))
  return (
    <PdfDialog
      open
      onOpenChange={(open) => {
        if (!open) store.cancel()
      }}
      title={FIRST_MARKUP.title}
      description={FIRST_MARKUP.description}
      size="xs"
    >
      <PdfDialogBody>
        <p className="muted text-xs">{FIRST_MARKUP.description}</p>
        <FieldPanel {...settingsDialogFieldPanel} className="px-1.5 py-0.5">
          <AuthorNameRow
            draft={draft}
            error={error}
            onDraft={(name) => {
              setDraft(name)
              setError(null)
            }}
          />
        </FieldPanel>
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={() => store.cancel()}
        submitLabel="OK"
        submitDisabled={!draft.trim()}
        onSubmit={submit}
      />
    </PdfDialog>
  )
}
