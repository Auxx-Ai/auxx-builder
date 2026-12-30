/**
 * A signature's page in the Signatures dialog (the pane of the selected sidebar row): the Name
 * (G6), the Signature / Initials switch (two marks made with the same controls; initials are
 * optional), the Draw / Type / Image switch for the mark on show, the ink color, and the line that
 * says what a signature made here is not.
 *
 * The page edits a draft (`./model`). Every change is saved at once, as in the Types dialog: after
 * each change the signature the draft gives is written to the store when it differs from the
 * saved one. A new signature is in no book until it has a name and a mark. Placed signatures are
 * copies in their documents; nothing here reaches them.
 *
 * The dialog's footer Done and the sidebar's Rename reach the page through `handle`: `done` checks
 * the draft as the page's own Done did, `rename` renames the draft (a typed mark that follows the
 * name follows it).
 */
import { Trash2 } from 'lucide-react'
import { type RefObject, useEffect, useImperativeHandle, useState } from 'react'
import { Button } from '../../../ui/components/button'
import { RadioTab, RadioTabItem } from '../../../ui/components/radio-tab'
import { FieldInputAdapter } from '../../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../../ui/field-panel'
import { typeDialogFieldPanel } from '../../../ui/field-panel-presets'
import { PdfColorPopover } from '../../inspector/fields'
import { PDF_SIGNATURE_MARK_ROLES, type PdfSignatureMarkRole } from '../../model/stamp'
import { addSignature, findSignature } from '../book'
import type { PdfSignature } from '../model'
import { type SignatureStore, useSignatures } from '../store'
import { SignatureDrawField } from './draw-field'
import { SignatureImagePicker } from './image-picker'
import {
  addStroke,
  clearStrokes,
  draftFromSignature,
  draftRefusal,
  draftSignature,
  needsSignatureFonts,
  newSignatureDraft,
  removeInitials,
  renameDraft,
  SIGNATURE_INK_COLORS,
  SIGNATURE_METHOD_LABELS,
  SIGNATURE_METHODS,
  SIGNATURE_NOT_CERTIFIED_NOTE,
  SIGNATURE_ROLE_LABELS,
  type SignatureDraft,
  type SignatureMethod,
  sameSignature,
  setDraftColor,
  setImageMark,
  setPenWidth,
  setPicture,
  setThreshold,
  setTypeFont,
  setTypeText,
  settleTypedMarks,
  showMethod,
  shownMark,
  typeText,
  undoStroke,
} from './model'
import { TabOnlyNote } from './parts'
import { SignatureTypePicker, useSignatureFonts } from './type-picker'

/** What the dialog asks of the page on show. */
export interface SignaturePageHandle {
  /**
   * Done: the saved signature (null for a new one with nothing made) and the mark on show; null
   * when the draft cannot be left (work without a name), whose refusal the page then shows.
   */
  done: () => { signature: PdfSignature | null; mark: PdfSignatureMarkRole } | null
  /** Renames the signature (the sidebar's Rename). */
  rename: (name: string) => void
}

/** The longest name kept (as the PDF author's). */
const MAX_NAME_LENGTH = 100

export function SignaturePage({
  store,
  signatureId,
  authorName,
  initialMark = 'signature',
  handle,
}: {
  store: SignatureStore
  /** The signature's id; one the store does not have is a new signature. */
  signatureId: string
  /** The PDF author's name, which a new signature's name starts as. */
  authorName: string | null
  /** The mark shown first. */
  initialMark?: PdfSignatureMarkRole
  /** Done and Rename from the dialog. */
  handle: RefObject<SignaturePageHandle | null>
}) {
  const book = useSignatures(store)
  const [draft, setDraft] = useState<SignatureDraft>(() => {
    const saved = findSignature(store.get(), signatureId)
    return saved ? draftFromSignature(saved) : newSignatureDraft(signatureId, authorName)
  })
  const [role, setRole] = useState<PdfSignatureMarkRole>(initialMark)
  const [error, setError] = useState<string | null>(null)
  const fonts = useSignatureFonts(needsSignatureFonts(draft, role))

  // After each change: a typed mark is made again when its text, its font or the name it follows
  // changed (once its font is loaded), and then the signature is saved at once.
  useEffect(() => {
    const settled = settleTypedMarks(draft, (id) => fonts.fonts[id] ?? null)
    if (settled !== draft) return setDraft(settled)
    const saved = findSignature(store.get(), draft.id)
    const signature = draftSignature(draft, saved)
    if (signature && !sameSignature(signature, saved))
      store.update((book) => addSignature(book, signature))
  }, [draft, fonts.fonts, store])

  const change = (edit: (draft: SignatureDraft) => SignatureDraft) => {
    setError(null)
    setDraft(edit)
  }
  const work = draft.marks[role]
  const shown = shownMark(work)
  const saved = findSignature(book, draft.id)
  const roleLabel = SIGNATURE_ROLE_LABELS[role]
  // An empty way saves nothing: the signature keeps its mark, the initials are none.
  const emptyNote = shown
    ? null
    : role === 'initials'
      ? 'No initials yet. They are optional.'
      : saved
        ? 'Nothing made here yet: the saved signature stays until there is.'
        : null

  useImperativeHandle(handle, () => ({
    done: () => {
      const current = findSignature(store.get(), draft.id)
      const refusal = draftRefusal(draft, current)
      if (refusal) {
        setError(refusal)
        return null
      }
      return {
        signature: current,
        mark: role === 'initials' && !current?.initials ? 'signature' : role,
      }
    },
    rename: (name) => change((d) => renameDraft(d, name)),
  }))

  return (
    <div className="flex flex-col gap-3">
      <FieldPanel {...typeDialogFieldPanel}>
        <FieldPanelRow title="Name">
          <FieldInputAdapter
            kind="text"
            aria-label="Name"
            data-testid="signature-name"
            autoComplete="name"
            maxLength={MAX_NAME_LENGTH}
            // A new signature without an author name starts in the field it needs first.
            autoFocus={!draft.name}
            placeholder="The signer's name"
            value={draft.name}
            onChange={(event) => change((d) => renameDraft(d, event.target.value))}
          />
        </FieldPanelRow>
        {work.method !== 'image' && (
          <FieldPanelRow title="Color">
            <div className="flex min-h-7 items-center max-sm:flex-wrap gap-2 px-2">
              {SIGNATURE_INK_COLORS.map((ink) => (
                <button
                  key={ink.color}
                  type="button"
                  aria-label={`Color: ${ink.name}`}
                  aria-pressed={draft.color === ink.color}
                  title={ink.name}
                  data-testid={`signature-color-${ink.name.toLowerCase()}`}
                  onClick={() => change((d) => setDraftColor(d, ink.color))}
                  className="size-5 rounded-full border border-primary-300 focus:outline-hidden focus-visible:border-info aria-pressed:ring-2 aria-pressed:ring-info aria-pressed:ring-offset-1"
                  style={{ background: ink.color }}
                />
              ))}
              <PdfColorPopover
                label="Color: other"
                state={{ value: draft.color, mixed: false }}
                triggerClassName="h-6 gap-1.5 px-1.5"
                onCommit={(color) => {
                  if (color) change((d) => setDraftColor(d, color))
                  return null
                }}
                onError={setError}
              >
                {(value) => (
                  <>
                    <span
                      aria-hidden="true"
                      className="size-4 shrink-0 rounded-full border border-primary-300"
                      style={{ background: value ?? 'transparent' }}
                    />
                    <span className="text-xs">Other…</span>
                  </>
                )}
              </PdfColorPopover>
            </div>
          </FieldPanelRow>
        )}
      </FieldPanel>

      <div className="flex flex-wrap items-center gap-2">
        <RadioTab
          size="sm"
          aria-label="Mark"
          value={role}
          onValueChange={(value) => {
            setError(null)
            setRole(value as PdfSignatureMarkRole)
          }}
        >
          {PDF_SIGNATURE_MARK_ROLES.map((each) => (
            <RadioTabItem key={each} value={each} data-testid={`signature-mark-${each}`}>
              {SIGNATURE_ROLE_LABELS[each]}
            </RadioTabItem>
          ))}
        </RadioTab>
        <RadioTab
          size="sm"
          aria-label="Method"
          value={work.method}
          onValueChange={(value) => change((d) => showMethod(d, role, value as SignatureMethod))}
        >
          {SIGNATURE_METHODS.map((method) => (
            <RadioTabItem key={method} value={method} data-testid={`signature-method-${method}`}>
              {SIGNATURE_METHOD_LABELS[method]}
            </RadioTabItem>
          ))}
        </RadioTab>
        {role === 'initials' && shown && (
          <Button
            variant="ghost"
            size="sm"
            className="ms-auto"
            data-testid="signature-remove-initials"
            onClick={() => change(removeInitials)}
          >
            <Trash2 />
            Remove initials
          </Button>
        )}
      </div>

      {/* Keyed by the mark: the two marks share the controls, never their state. */}
      {work.method === 'draw' && (
        <SignatureDrawField
          key={role}
          label={`${roleLabel} drawing field`}
          strokes={work.strokes}
          penWidth={work.penWidth}
          color={draft.color}
          onStroke={(stroke) => change((d) => addStroke(d, role, stroke))}
          onUndo={() => change((d) => undoStroke(d, role))}
          onClear={() => change((d) => clearStrokes(d, role))}
          onPenWidth={(width) => change((d) => setPenWidth(d, role, width))}
        />
      )}
      {work.method === 'type' && (
        <SignatureTypePicker
          key={role}
          text={typeText(draft, role)}
          fontId={work.fontId}
          color={draft.color}
          state={fonts}
          onText={(text) => change((d) => setTypeText(d, role, text))}
          onFont={(fontId) => change((d) => setTypeFont(d, role, fontId))}
        />
      )}
      {work.method === 'image' && (
        <SignatureImagePicker
          key={role}
          picture={work.picture}
          threshold={work.threshold}
          mark={work.image}
          onPicture={(picture) => change((d) => setPicture(d, role, picture))}
          onThreshold={(threshold) => change((d) => setThreshold(d, role, threshold))}
          onMark={(mark) => setDraft((d) => setImageMark(d, role, mark))}
        />
      )}
      {emptyNote && <p className="muted">{emptyNote}</p>}

      <p className="text-xs text-primary-500" data-testid="signature-not-certified">
        {SIGNATURE_NOT_CERTIFIED_NOTE}
      </p>
      <TabOnlyNote store={store} />
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  )
}
