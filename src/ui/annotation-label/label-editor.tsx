/**
 * The label editor's popover body and the Inspector's row, shared by Auxx PDF and Auxx Builder:
 *
 * - `LabelCardHead`: "Label" with Close in the anchored card's header, then the live result.
 * - `LabelStaleNote`: the stale guard's message with Keep text and Add value, as the popover's
 *   warning band or the Inspector's note.
 * - `LabelRotationField`: a label's own turn on the shared wheel, ending in the leader menu.
 * - `LabelEditor`: head, stale band, text (`LabelField`), look (`LabelToolbar`), rotation or
 *   leader, footer. ⌘/Ctrl Enter commits and closes where the host gives `onSubmit`.
 * - `LabelRow`: the Inspector's row; its pill (`LabelPill`) opens the editor in a popover. A text
 *   typed and not committed is written when the popover closes (`useLabelDraft`: a click outside
 *   unmounts the field before its blur); Escape drops it.
 *
 * Every commit answers the refusal or null. The parts' `data-*` attributes take the environment's
 * scope (`label-environment.tsx`).
 */
import { AlertTriangle, Type, X } from 'lucide-react'
import { type KeyboardEvent, useRef, useState } from 'react'
import { isElement, isHTMLElement } from '../../app-windows/dom-guards'
import { ownerDocument } from '../../app-windows/owner'
import { AngleDial } from '../angle-dial'
import { AnchoredCardHeader, anchoredPopoverClassName } from '../components/anchored-card'
import { Button } from '../components/button'
import { IconButton } from '../components/icon-button'
import { Notice } from '../components/notice'
import { Popover, PopoverContent, PopoverTrigger } from '../components/popover'
import { FieldNote, FieldPanelRow } from '../field-panel'
import { cn } from '../lib/utils'
import { useLabelEnvironment, useLabelPart } from './label-environment'
import { LabelField } from './label-field'
import { labelFieldCommitText } from './label-field-model'
import { LabelLeaderMenu, LabelLeaderRow } from './label-leader-menu'
import { labelResultLine } from './label-model'
import { LabelPill } from './label-pill'
import { LabelToolbar } from './label-toolbar'
import type {
  LabelCardHeadProps,
  LabelEditorProps,
  LabelFieldState,
  LabelRotationFieldProps,
  LabelRowProps,
  LabelStaleNoteProps,
} from './types'

/** The `PopoverContent` class of every label popover: the anchored card's surface (LB30). */
export const LABEL_POPOVER_CLASS = cn(anchoredPopoverClassName, 'w-80')

/**
 * The label popover's `onOpenAutoFocus`: the text takes the focus itself (`autoFocus`), never the
 * header's Close, whose tooltip would take the first Escape. Without a text, the popover.
 */
export const labelPopoverOpenFocus = (hasText: boolean) => (event: Event) => {
  event.preventDefault()
  if (!hasText && isHTMLElement(event.currentTarget)) event.currentTarget.focus()
}

/** The editor's `onInteractOutside`: the text's value picker (`BadgePicker`) is not outside it. */
export function keepForPicker(event: { target: EventTarget | null; preventDefault(): void }) {
  const target = event.target
  if (isElement(target) && target.closest('[data-formula-picker]')) event.preventDefault()
}

/** Whether a key event is Escape while the field's picker is open (it closes the picker only). */
export const labelPickerOpen = (event: Event): boolean =>
  !!ownerDocument(event).querySelector('[data-formula-picker]')

/** A button that keeps the field's focus: its click decides what the draft becomes. */
const keepFocus = (event: { preventDefault(): void }) => event.preventDefault()

/**
 * The text typed and not yet committed, written when the editor closes (a click outside the
 * popover unmounts the field before it can commit on blur).
 */
export function useLabelDraft(
  text: { state: LabelFieldState<string> } | undefined,
  onCommitText: (text: string) => string | null,
) {
  const draft = useRef<string | null>(null)
  return {
    onDraft: (next: string | null) => {
      draft.current = next
    },
    flush: () => {
      const pending = draft.current
      draft.current = null
      if (pending === null || !text) return
      const next = labelFieldCommitText(text.state, pending)
      if (next !== null) onCommitText(next)
    },
  }
}

export function LabelCardHead({ resultText, onClose }: LabelCardHeadProps) {
  const close = useLabelPart('close')
  return (
    <>
      <AnchoredCardHeader className="h-7.5 gap-0.5 pr-1 pl-2.5">
        <Type aria-hidden="true" className="size-3.5 shrink-0" />
        <strong className="min-w-0 flex-1 truncate px-1 text-[13px] font-semibold">Label</strong>
        <IconButton
          size="icon-2xs"
          label="Close label"
          {...close}
          // Keeps the field's focus: the click decides what the draft becomes.
          onMouseDown={keepFocus}
          onClick={onClose}
        >
          <X />
        </IconButton>
      </AnchoredCardHeader>
      {resultText !== null && (
        <output
          data-label-field-result=""
          className="block truncate px-2.5 pb-1.5 text-[11px] text-muted-foreground tabular-nums"
        >
          {labelResultLine(resultText)}
        </output>
      )}
    </>
  )
}

/** The stale note's actions, inline in its band. */
const LINK_CLASS = 'h-auto shrink-0 p-0 text-xs underline'

export function LabelStaleNote({
  message,
  variant,
  disabled,
  onKeepText,
  onAddValue,
}: LabelStaleNoteProps) {
  if (variant === 'band')
    return (
      <Notice
        className="border-b-0"
        action={
          <span data-dimension-text-stale="" className="flex shrink-0 gap-2">
            <Button
              variant="link"
              size="xs"
              className={LINK_CLASS}
              disabled={disabled}
              onMouseDown={keepFocus}
              onClick={onKeepText}
            >
              Keep text
            </Button>
            <Button
              variant="link"
              size="xs"
              className={LINK_CLASS}
              disabled={disabled}
              onMouseDown={keepFocus}
              onClick={onAddValue}
            >
              Add value
            </Button>
          </span>
        }
      >
        {message}
      </Notice>
    )
  // `contents`: the note and its buttons stay rows of the panel; the attribute marks both.
  return (
    <div data-dimension-text-stale="" className="contents">
      <FieldNote
        role="status"
        className="flex items-center gap-1.5 text-[var(--severity-warning-fg)]"
      >
        <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
        {message}
      </FieldNote>
      <FieldPanelRow title="">
        <div className="flex w-full gap-1">
          <Button variant="ghost" size="xs" disabled={disabled} onClick={onKeepText}>
            Keep text
          </Button>
          <Button variant="ghost" size="xs" disabled={disabled} onClick={onAddValue}>
            Add value
          </Button>
        </div>
      </FieldPanelRow>
    </div>
  )
}

/**
 * The label's rotation (LB28): the shared wheel; empty or Auto follows Auto again. With `leader`,
 * the row ends in the leader's icon menu (LB32).
 */
export function LabelRotationField({ rotation, leader, disabled }: LabelRotationFieldProps) {
  const [error, setError] = useState<string | null>(null)
  const { scope } = useLabelEnvironment()
  const commit = (degrees: number | null) => {
    const refusal = rotation.onCommit(degrees)
    setError(refusal)
    return refusal
  }
  const { value, mixed } = rotation.state
  return (
    <div className="flex flex-col gap-1 px-2 pb-1.5" {...{ [`data-${scope}-rotation`]: '' }}>
      <div className="flex items-center gap-2">
        <span className="shrink-0 text-xs text-muted-foreground">Rotation</span>
        <AngleDial
          label="Label rotation"
          value={value}
          mixed={mixed}
          min={-180}
          max={180}
          disabled={disabled}
          inputClassName="w-[4.5rem]"
          emptyLabel="Auto"
          onCommit={commit}
          onClear={() => commit(null)}
        />
        {(mixed || value !== undefined) && (
          <Button
            variant="ghost"
            size="xs"
            disabled={disabled}
            {...{ [`data-${scope}-rotation-auto`]: '' }}
            onClick={() => commit(null)}
          >
            Auto
          </Button>
        )}
        {leader && (
          <LabelLeaderMenu
            leader={leader}
            disabled={disabled}
            onError={setError}
            className="ml-auto"
          />
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs text-[var(--destructive)]">
          {error}
        </p>
      )}
    </div>
  )
}

/** The popover's body: head, stale band, text, look, rotation (with the leader) or leader, footer. */
export function LabelEditor({
  text,
  look,
  rotation,
  leader,
  stale,
  disabled,
  selectAll,
  onCommitText,
  onCommitLook,
  onDraft,
  onCancel,
  onClose,
  footer,
  error,
  onSubmit,
}: LabelEditorProps) {
  // The result under the header reads what is typed, committed or not.
  const [typed, setTyped] = useState<string | null>(null)
  const part = useLabelPart('editor')
  const keys = onSubmit
    ? (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
          event.preventDefault()
          event.stopPropagation()
          onSubmit()
        }
      }
    : undefined
  return (
    <div {...part} {...(keys ? { onKeyDownCapture: keys } : {})}>
      <LabelCardHead
        resultText={text ? text.result(typed ?? text.state.value ?? '') : null}
        onClose={onClose}
      />
      {stale && <LabelStaleNote variant="band" {...stale} />}
      {text && (
        <LabelField
          hideTitle
          hideResult
          autoFocus
          className="border-t border-b-0 px-2.5 py-2"
          state={text.state}
          badges={text.badges}
          result={text.result}
          {...(text.isKnownKey ? { isKnownKey: text.isKnownKey } : {})}
          disabled={disabled}
          {...(selectAll ? { selectAll } : {})}
          onDraft={(next) => {
            setTyped(next)
            onDraft?.(next)
          }}
          onCommit={onCommitText}
          {...(onCancel ? { onCancel } : {})}
        />
      )}
      {error && (
        <p role="alert" className="px-2.5 pb-2 text-xs text-[var(--destructive)]">
          {error}
        </p>
      )}
      {look && <LabelToolbar look={look} disabled={disabled} onCommit={onCommitLook} />}
      {rotation ? (
        <LabelRotationField
          rotation={rotation}
          {...(leader ? { leader } : {})}
          disabled={disabled}
        />
      ) : (
        leader && <LabelLeaderRow leader={leader} disabled={disabled} />
      )}
      {footer}
    </div>
  )
}

/** The Label row: the pill opens the editor; the row's empty area does too. */
export function LabelRow({
  title = 'Label',
  description = 'The label’s text and look. Click to edit.',
  override,
  children,
  ...editor
}: LabelRowProps) {
  const [open, setOpen] = useState(false)
  const { scope } = useLabelEnvironment()
  const draft = useLabelDraft(editor.text, editor.onCommitText)
  return (
    <>
      <FieldPanelRow title={title} description={description} override={override}>
        <Popover
          open={open}
          onOpenChange={(next) => {
            if (!next) draft.flush()
            setOpen(next)
          }}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={title}
              aria-expanded={open}
              {...{ [`data-${scope}-trigger`]: '' }}
              disabled={editor.disabled && !editor.text}
              className="flex h-full min-h-7 w-full min-w-0 cursor-pointer items-center rounded-md ps-1 outline-hidden hover:bg-primary-200/40 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-info data-[state=open]:bg-primary-200/40"
            >
              <LabelPill
                {...(editor.text ? { text: editor.text } : {})}
                {...(editor.look ? { look: editor.look } : {})}
              />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            className={LABEL_POPOVER_CLASS}
            {...{ [`data-${scope}-popover`]: '' }}
            onOpenAutoFocus={labelPopoverOpenFocus(!!editor.text)}
            // Escape drops the edit (the field's own Escape), not commits it on close.
            onEscapeKeyDown={() => draft.onDraft(null)}
            // The text's value picker is its own popover: picking from it stays in the editor.
            onInteractOutside={keepForPicker}
          >
            <LabelEditor
              {...editor}
              onDraft={draft.onDraft}
              onClose={() => {
                draft.flush()
                setOpen(false)
              }}
            />
          </PopoverContent>
        </Popover>
      </FieldPanelRow>
      {children}
    </>
  )
}
